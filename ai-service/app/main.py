from .providers import Manager
from .pdf_worker import MAX_BYTES, read_document, assist_review
import asyncio
import hmac
import logging
from contextlib import asynccontextmanager
from uuid import UUID, uuid4

from fastapi import FastAPI, Request as HttpRequest, Security
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.datastructures import Headers, MutableHeaders
from starlette.exceptions import HTTPException as StarletteException

from .config import Settings
from .llm import Provider, ServiceError, progress
from .schemas import Operation, Request, Result, VerifyRequest
from .workflow import Workflows

LOG = logging.getLogger("uvicorn.error")
AUTH = HTTPBearer(auto_error=False)


def error_response(request_id: str, status: int, code: str, message: str, retryable: bool = False) -> JSONResponse:
    return JSONResponse(status_code=status, content={
        "requestId": request_id, "code": code, "message": message, "retryable": retryable,
    }, headers={"X-Request-ID": request_id})


class RequestBoundary:
    """Bound the actual streamed body before handing it to the JSON parser."""

    def __init__(self, app, limit: int):
        self.app = app
        self.limit = limit

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        try:
            request_id = str(UUID(headers.get("x-request-id", "")))
        except ValueError:
            request_id = str(uuid4())
        state = scope.setdefault("state", {})
        state["request_id"] = request_id
        response_started = False

        async def send_identified(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
                output = MutableHeaders(scope=message)
                output["X-Request-ID"] = state["request_id"]
                output["Cache-Control"] = "no-store"
                output["X-Content-Type-Options"] = "nosniff"
            await send(message)

        async def forward(body_receiver):
            try:
                await self.app(scope, body_receiver, send_identified)
            except Exception as failure:
                LOG.error("unexpected_failure request_id=%s type=%s", state["request_id"], type(failure).__name__)
                if not response_started:
                    await error_response(state["request_id"], 500, "unexpected_failure",
                                         "The planning service encountered an unexpected error.")(scope, body_receiver, send_identified)
                else:
                    await send({"type": "http.response.body", "body": b"", "more_body": False})

        if scope["method"] != "POST":
            await forward(receive)
            return
        try:
            declared = int(headers.get("content-length", "0"))
            if declared < 0:
                raise ValueError
        except ValueError:
            await error_response(request_id, 400, "invalid_length", "Invalid request length.")(scope, receive, send_identified)
            return
        if headers.get("content-encoding", "identity").lower() != "identity":
            await error_response(request_id, 415, "unsupported_encoding", "Send an uncompressed JSON request.")(scope, receive, send_identified)
            return
        limit = MAX_BYTES if scope["path"].startswith("/internal/v1/syllabus/") else self.limit
        buffer = bytearray()
        try:
            async with asyncio.timeout(10):
                while declared <= limit:
                    part = await receive()
                    if part["type"] == "http.disconnect":
                        return
                    chunk = part.get("body", b"")
                    if len(buffer) + len(chunk) > limit:
                        declared = limit + 1
                        break
                    buffer.extend(chunk)
                    if not part.get("more_body", False):
                        break
        except TimeoutError:
            await error_response(request_id, 408, "body_timeout", "Request body did not arrive in time.")(scope, receive, send_identified)
            return
        if max(declared, len(buffer)) > limit:
            await error_response(request_id, 413, "body_too_large", "The planning request exceeds the configured size limit.")(scope, receive, send_identified)
            return
        first = True

        async def replay():
            nonlocal first
            if first:
                first = False
                return {"type": "http.request", "body": bytes(buffer), "more_body": False}
            return await receive()

        await forward(replay)


def create_app(settings: Settings | None = None, provider: Provider | None = None) -> FastAPI:
    settings = settings or Settings.load(runtime=True)

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        application.state.capacity = asyncio.Semaphore(settings.max_concurrent_requests)
        if provider is None and settings.provider in {"gemini","groq"}:
            async with Manager(settings) as manager:
                application.state.manager = manager
                application.state.workflows = Workflows(manager, settings)
                yield
        else:
            application.state.workflows = Workflows(provider, settings)
            yield

    application = FastAPI(title="AgyAdvisor Internal Planning", version="1.0.0", lifespan=lifespan,
                          docs_url="/docs" if settings.docs else None, redoc_url=None,
                          openapi_url="/openapi.json" if settings.docs else None)
    application.add_middleware(RequestBoundary, limit=settings.max_body_bytes)

    @application.exception_handler(ServiceError)
    async def service_error(request: HttpRequest, failure: ServiceError):
        LOG.warning("planning_error request_id=%s code=%s", request.state.request_id, failure.code)
        return error_response(request.state.request_id, failure.status, failure.code, str(failure), failure.retryable)

    @application.exception_handler(RequestValidationError)
    async def invalid_request(request: HttpRequest, failure: RequestValidationError):
        # Validation errors may include complete input values. Never serialize or log them.
        return error_response(request.state.request_id, 422, "invalid_request", "The request does not match the version 1 contract.")

    @application.exception_handler(StarletteException)
    async def http_error(request: HttpRequest, failure: StarletteException):
        return error_response(request.state.request_id, failure.status_code, "http_error", "The requested operation is unavailable.")

    def authorize(credentials: HTTPAuthorizationCredentials | None = Security(AUTH)):
        if not settings.token_ready:
            raise ServiceError(503, "service_token_not_configured", "Configure a service token before using planning endpoints.")
        provided = credentials.credentials if credentials else ""
        if not hmac.compare_digest(provided.encode(), settings.service_token.get_secret_value().encode()):
            raise ServiceError(401, "unauthorized", "Valid service authentication is required.")

    @application.get("/health")
    async def health():
        return {"status": "ok"}

    @application.get("/ready")
    async def ready():
        return JSONResponse(status_code=200 if settings.token_ready else 503, content={
            "status": "ready" if settings.token_ready else "not_ready",
            "deterministicVerification": settings.token_ready,
            "llmOperations": settings.token_ready and (provider is not None or bool(getattr(getattr(application.state,"manager",None),"clients",{}))),
            "provider": settings.provider,
            "providerConfigured": settings.provider_ready,
            "localIntelligence": settings.token_ready,
        })

    jobs = {}
    protected = [Security(authorize)]

    @application.get("/internal/v1/jobs/{key}", dependencies=protected)
    @application.delete("/internal/v1/jobs/{key}", dependencies=protected)
    async def inspect_job(key: UUID, request: HttpRequest):
        job = jobs.get(key)
        if job and request.method == "DELETE":
            job["task"].cancel()
        return {"stage": job["stage"] if job else None}

    pdf_slots=asyncio.Semaphore(2)

    @application.post("/internal/v1/syllabus/{key}",dependencies=protected)
    async def syllabus(key: UUID, request: HttpRequest, assist: bool = False):
        if request.headers.get("content-type")!="application/pdf":
            raise ServiceError(415,"pdf_type","Choose a PDF.")
        data=await request.body()
        if not data.startswith(b"%PDF-"):
            raise ServiceError(422,"pdf_invalid","The file signature is not PDF.")
        if key in jobs or pdf_slots.locked():
            raise ServiceError(503,"service_busy","The PDF reader is busy. Try again shortly.")
        async with pdf_slots:
            jobs[key]={"task":asyncio.current_task(),"stage":"Validating document"}
            try:
                result=await read_document(data,jobs[key])
                if assist and not result["subjects"] and result["unassigned"]:
                    jobs[key]["stage"]="Reviewing ambiguous headings"
                    await assist_review(result,getattr(application.state,"manager",None))
                return result
            except asyncio.CancelledError:
                return error_response(str(key),409,"cancelled","Import cancelled.")
            finally:
                jobs.pop(key,None)

    @application.get("/internal/v1/providers", dependencies=protected)
    async def provider_health():
        from time import monotonic
        manager = getattr(application.state,"manager",None)
        return {name:{"active":b.active, "cooldownSeconds":max(0,int(b.until-monotonic())),
                      "lastFailure":b.error.code if b.error and b.failures else None}
                for name,b in getattr(manager,"budgets",{}).items()}

    async def execute(http: HttpRequest, payload: Request, operation: Operation) -> Result:
        http.state.request_id = str(payload.request_id)
        capacity = http.app.state.capacity
        if capacity.locked():
            raise ServiceError(503, "service_busy", "The planning service is busy. Try again shortly.", retryable=True)
        async with capacity:
            if payload.request_id in jobs:
                raise ServiceError(409, "service_busy", "This request is already active.")
            job = {"task":asyncio.current_task(), "stage":"analyze"}
            jobs[payload.request_id] = job
            token = progress.set(job)
            try:
                result = await http.app.state.workflows.run(operation, payload)
            except asyncio.CancelledError:
                return error_response(str(payload.request_id),409,"cancelled","Planning stopped.")
            finally:
                jobs.pop(payload.request_id, None)
                progress.reset(token)
        trace = result.execution
        LOG.info("planning_result request_id=%s workflow=%s outcome=%s duration_ms=%s llm_calls=%s corrections=%s",
                 payload.request_id, trace.workflow, result.outcome, trace.duration_ms, trace.llm_calls, trace.correction_attempts)
        return result

    @application.post("/internal/v1/journeys/generate", dependencies=protected)
    async def journey(request: HttpRequest, payload: Request) -> Result:
        return await execute(request, payload, "journey")

    @application.post("/internal/v1/constraints/interpret", dependencies=protected)
    async def interpret(request: HttpRequest, payload: Request) -> Result:
        return await execute(request, payload, "interpret")

    @application.post("/internal/v1/roadmaps/generate", dependencies=protected)
    async def roadmap(request: HttpRequest, payload: Request) -> Result:
        return await execute(request, payload, "roadmap")

    @application.post("/internal/v1/study-plans/generate", dependencies=protected)
    async def study_plan(request: HttpRequest, payload: Request) -> Result:
        return await execute(request, payload, "study_plan")

    @application.post("/internal/v1/replans/generate", dependencies=protected)
    async def replan(request: HttpRequest, payload: Request) -> Result:
        return await execute(request, payload, "replan")

    @application.post("/internal/v1/advisor/recommendations", dependencies=protected)
    async def advisor(request: HttpRequest, payload: Request) -> Result:
        return await execute(request, payload, "advisor")

    @application.post("/internal/v1/proposals/verify", dependencies=protected)
    async def verify_proposal(request: HttpRequest, payload: VerifyRequest) -> Result:
        return await execute(request, payload, "verify")

    return application


app = create_app()

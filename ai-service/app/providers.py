"""One process-wide manager per FastAPI lifespan, shared by all planning jobs."""
import asyncio
from collections import deque
from contextlib import AsyncExitStack
from hashlib import sha256
import json
import logging
from time import monotonic

import httpx
from pydantic import ValidationError

from .curriculum import Course, PROMPT, expand, brief, requirements, supplement, validate
from .gemini import Gemini, generation_schema, log_validation, redact, unwrap
from .llm import ServiceError, SYSTEM, Usage, stage

LOG = logging.getLogger("uvicorn.error")


class Groq:
    def __init__(self, settings, client):
        self.settings, self.client = settings, client

    async def generate(self, instruction, payload, output, usage):
        s = self.settings
        system = SYSTEM + " " + instruction
        if output != Course:
            system += " Return JSON conforming to " + json.dumps(generation_schema(output))
        body = dict(model=s.groq_model, messages=[{"role":"system","content":system},
                    {"role":"user","content":json.dumps(redact(payload), default=str)}],
                    response_format={"type":"json_object"}, max_completion_tokens=s.groq_limits.output)
        if s.groq_model.startswith("openai/gpt-oss"):
            body["reasoning_effort"] = "low"
            if output == Course:
                # Groq can reject the entire request during server-side JSON validation.
                # Validate the compact course independently before accepting any content.
                body.pop("response_format")
        try:
            r = await self.client.post(s.groq_base_url + "/chat/completions", json=body,
                headers={"Authorization":"Bearer " + s.groq_api_key.get_secret_value()}, timeout=s.timeout_seconds)
        except httpx.TimeoutException:
            raise ServiceError(504,"provider_timeout","Groq timed out.",retryable=True) from None
        except httpx.TransportError:
            raise ServiceError(503,"provider_unreachable","Groq was unreachable.",retryable=True) from None
        LOG.info("groq http=%d daily_requests=%s minute_tokens=%s", r.status_code,
                 r.headers.get("x-ratelimit-limit-requests"), r.headers.get("x-ratelimit-limit-tokens"))
        if not r.is_success:
            status = r.status_code
            detail = r.text.casefold()
            code = {401:"authentication_failed",403:"access_denied",404:"model_unavailable",
                    408:"timeout",429:"rate_limited",503:"overloaded",504:"timeout"}.get(status,
                    "server_error" if status >= 500 else "request_rejected")
            if status == 429 and ("per day" in detail or "daily" in detail):
                code = "quota"
            if status in (400,422):
                if "json_validate_failed" in detail:
                    code = "invalid"
                elif "schema" in detail or "response_format" in detail:
                    code = "schema_rejected"
                elif "model_not_found" in detail:
                    code = "model_unavailable"
            failure = ServiceError(429 if status == 429 else 502,
                "invalid_provider_response" if code=="invalid" else "provider_"+code, "Groq generation failed.",
                retryable=status in (500,502,504))
            failure.http = status
            delay = r.headers.get("retry-after", "")
            failure.delay = float(delay) if delay.replace(".","",1).isdigit() else 0
            raise failure
        try:
            data = r.json()
            usage.record(data.get("usage") or {})
            choice = data["choices"][0]
            if choice.get("finish_reason") == "length":
                raise ServiceError(502,"provider_output_limit","Groq output was truncated.")
            return output.model_validate_json(unwrap(choice["message"]["content"] or ""))
        except (ValueError, TypeError, KeyError, IndexError, AttributeError) as exc:
            if isinstance(exc, ValidationError):
                log_validation(exc)
            raise ServiceError(502,"invalid_provider_response","Invalid Groq response.") from None


class Budget:
    def __init__(self, limits):
        self.limits = limits
        self.calls = deque()
        self.until = self.active = self.failures = 0
        self.error = None

    def reserve(self, tokens):
        now = monotonic()
        if self.until > now:
            raise ServiceError(self.error.status, self.error.code, str(self.error))
        while self.calls and now-self.calls[0][0] >= 86400:
            self.calls.popleft()
        minute = [row for row in self.calls if now-row[0] < 60]
        l = self.limits
        if len(self.calls)>=l.rpd or sum(row[1] for row in self.calls)+tokens>l.tpd:
            raise ServiceError(429,"provider_quota","Daily planning budget reached.")
        if self.active>=l.concurrency or len(minute)>=l.rpm or sum(row[1] for row in minute)+tokens>l.tpm:
            raise ServiceError(429,"provider_rate_limited","Planning capacity in use. Try again shortly.")
        self.active += 1
        row = [now,tokens]
        self.calls.append(row)
        return row

    def failed(self, exc):
        self.failures += 1
        wait = getattr(exc,"delay",0)
        if exc.code in {"provider_authentication_failed","provider_model_unavailable","provider_access_denied","provider_key_missing"}:
            wait = 3600
        elif exc.code in {"provider_overloaded","provider_rate_limited","provider_quota"} or self.failures>=2:
            wait = max(wait,60)
        self.until = monotonic()+wait
        self.error = ServiceError(exc.status,exc.code,str(exc))


class Manager(AsyncExitStack):
    enrich_journey = True
    validates_course = True

    def __init__(self, settings):
        super().__init__()
        self.settings = settings
        self.clients, self.budgets, self.cache, self.pending = {}, {}, {}, {}

    async def __aenter__(self):
        s = self.settings
        for name in dict.fromkeys([s.provider]+([s.secondary_provider] if s.provider_fallback_enabled else [])):
            cfg = s.model_copy(update={"provider":name,"max_retries":0})
            if not cfg.provider_ready:
                continue
            self.budgets[name] = Budget(getattr(s,name+"_limits"))
            self.clients[name] = (await self.enter_async_context(Gemini(cfg)) if name=="gemini"
                                  else Groq(cfg,await self.enter_async_context(httpx.AsyncClient())))
        return self

    async def generate(self, instruction, payload, output, usage):
        if output.__name__ != "RoadmapDraft":
            return await self.attempt(instruction,redact(payload),output,usage)
        data = {k:v for k,v in redact(payload).items() if k in
                ("direction","skills","academic","learning","career","existingMilestones","weeklyMinutes","academicLoad","targetDate")}
        # Carry forward useful progress without sending unrelated saved plans or internal IDs.
        data["existingMilestones"] = [{"title":m["title"],"skills":m["skills"]} for m in
                                      data.get("existingMilestones",[]) if m["status"]=="Completed"]
        data.pop("career",None)
        # Changes to the calendar only require a new local allocation. Keep validated
        # content scoped to the same student, path, skills and completed work.
        identity = {k:v for k,v in data.items() if k not in {"weeklyMinutes","academicLoad","targetDate"}}
        key = sha256(json.dumps([payload["owner"],identity],sort_keys=True,default=str).encode()).digest()
        if key in self.pending:
            course = await asyncio.shield(self.pending[key])
        elif key in self.cache and self.cache[key][0]>monotonic():
            course = self.cache[key][1]
        else:
            prompt = PROMPT + " Minimum 21 topics in total. Every phase MUST have at least three separate topic objects."
            prompt += brief(data["direction"])
            rules, curated = requirements(data["direction"])
            if curated:
                data["requiredCompetencies"] = [group.split("|")[0].replace("\\b","").replace("\\","") for group in rules]
            task = asyncio.create_task(self.attempt(prompt,data,Course,usage,payload,output))
            self.pending[key] = task
            try:
                course = await task
                if len(self.cache)>=64:
                    self.cache.pop(next(iter(self.cache)))
                self.cache[key] = monotonic()+1800,course
            finally:
                self.pending.pop(key,None)
        return expand(course,payload,output)

    async def attempt(self,instruction,data,model,usage,payload=None,output=None):
        last = ServiceError(503,"provider_key_missing","Configure a provider key.")
        stage("roadmap" if model==Course else "interpret")
        for name,client in self.clients.items():
            budget = self.budgets[name]
            schema = generation_schema(model) if name=="gemini" or model!=Course else {}
            tokens = (len(json.dumps([data,schema],default=str))+len(instruction)+len(SYSTEM))//3+budget.limits.output+100
            for retry in range(min(self.settings.max_retries,1)+1):
                try:
                    row = budget.reserve(tokens)
                except ServiceError as exc:
                    last = exc
                    break
                single, started = Usage(), monotonic()
                result, status = "interrupted", None
                try:
                    async with asyncio.timeout(self.settings.timeout_seconds):
                        value = await client.generate(instruction,data,model,single)
                    if model == Course:
                        stage("validate")
                        validation_start = monotonic()
                        # Cache the validated inventory even if the first target is infeasible.
                        # Activity expansion and capacity checks run once per caller below.
                        value = supplement(value,payload["direction"])
                        validate(value,payload["direction"],payload.get("skills",[]))
                        LOG.info("request=%s course_validation_ms=%.2f phases=%s",usage.request_id,
                                 (monotonic()-validation_start)*1000,len(value.phases))
                    result, status = "ok", 200
                    budget.failures = 0
                    return value
                except (ServiceError,TimeoutError) as exc:
                    last = exc if isinstance(exc,ServiceError) else ServiceError(504,"provider_timeout","Generation timeout.")
                    if not (last.code.startswith("provider_") or last.code=="invalid_provider_response"):
                        result = last.code
                        raise
                    result,status = last.code,getattr(last,"http",200 if last.code in {"provider_output_limit","invalid_provider_response"} else None)
                    budget.failed(last)
                finally:
                    budget.active -= 1
                    if single.input_tokens is not None and single.output_tokens is not None:
                        row[1] = single.input_tokens+single.output_tokens
                    usage.calls += single.calls
                    usage.record({"prompt_tokens":single.input_tokens,"completion_tokens":single.output_tokens})
                    LOG.info("request=%s provider=%s model=%s http=%s validation=%s duration=%.2f input=%s output=%s retry=%s",
                             usage.request_id,name,getattr(self.settings,name+"_model"),status,result,
                             monotonic()-started,single.input_tokens,single.output_tokens,retry)
                if not last.retryable or budget.until>monotonic() or model==Course:
                    break
                await asyncio.sleep(.5)
            if name!=list(self.clients)[-1]:
                stage("fallback")
                LOG.warning("request=%s fallback=%s",usage.request_id,last.code)
        raise last

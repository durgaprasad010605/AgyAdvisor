"""Gemini structured generation through the official Google Gen AI SDK."""

import asyncio
import json
import logging
import random
import re

import httpx
from pydantic import ValidationError

from .llm import SYSTEM, ServiceError


LOG = logging.getLogger("agyadvisor.ai")


def provider_failure(error):
    message = (error.message or "").casefold()
    status = error.code
    raw = error.details or {}
    data = raw.get("error", raw) if isinstance(raw, dict) else {}
    items = data.get("details", []) if isinstance(data, dict) else []
    entries = [e for e in items or [] if isinstance(e, dict)]
    reasons = {e.get("reason") for e in entries}
    delay = getattr(error.response, "headers", {}).get("retry-after") or next(
        (e["retryDelay"] for e in entries if "retryDelay" in e), None)
    if status == 429:
        limits = " ".join(str(v.get("quotaId", "")) for e in entries
                          for v in e.get("violations") or [] if isinstance(v, dict)).casefold()
        if any(key in limits + message for key in ("perday", "per_day", "daily", "limit: 0")):
            failure = ServiceError(429, "provider_quota", "Gemini project quota exhausted.")
        else:
            failure = ServiceError(429, "provider_rate_limited", "Gemini rate limit reached.")
    elif status == 401 or reasons & {"API_KEY_INVALID", "API_KEY_EXPIRED"} or "api key not valid" in message:
        failure = ServiceError(502, "provider_authentication_failed", "Gemini rejected the configured credentials.")
    elif status == 400 and "schema" in message:
        failure = ServiceError(502, "provider_schema_rejected", "Gemini rejected the structured output schema.")
    elif status == 403:
        failure = ServiceError(502, "provider_access_denied", "Gemini denied access to this project or model.")
    elif status == 404:
        failure = ServiceError(502, "provider_model_unavailable", "The configured Gemini model is unavailable.")
    elif status in (408, 504):
        failure = ServiceError(504, "provider_timeout", "Gemini exceeded the request deadline.", retryable=True)
    elif status == 503 and ("high demand" in message or "overloaded" in message):
        failure = ServiceError(503, "provider_overloaded", "Gemini model capacity is full. Try again later.")
    elif status == 503:
        failure = ServiceError(503, "provider_unavailable", "Gemini service unavailable.", retryable=True)
    elif status in (500, 502):
        failure = ServiceError(502, "provider_server_error", "Gemini returned a server error.", retryable=True)
    else:
        failure = ServiceError(502, "provider_request_rejected", "Gemini rejected the request format or settings.")
    if delay:
        failure.retryable = False
    # Never log raw provider messages or headers.
    safe_delay = delay if re.fullmatch(r"[0-9]+(?:[.][0-9]+)?s?", str(delay)) else None
    LOG.warning("gemini_error http=%s category=%s retry_after=%s", status, failure.code, safe_delay)
    failure.http = status
    failure.delay = float(str(safe_delay).rstrip("s")) if safe_delay else 0
    return failure


def generation_schema(output):
    """Send structural constraints only. Pydantic enforces all bounds on receipt."""
    def compact(schema):
        if isinstance(schema, list):
            return [compact(item) for item in schema]
        if not isinstance(schema, dict):
            return schema
        result = {}
        for key, value in schema.items():
            if key in ("properties", "$defs"):
                result[key] = {name: compact(child) for name, child in value.items()}
            elif key in ("type", "enum", "required", "items", "$ref", "anyOf", "additionalProperties", "format"):
                result[key] = compact(value)
        return result

    schema = compact(output.model_json_schema(by_alias=True))
    milestone = schema.get("$defs", {}).get("ProposedMilestone")
    if milestone:
        # The activity title list is derived locally from the ordered lessons.
        milestone["properties"].pop("activities", None)
        milestone["required"] = list(milestone["properties"])
    return schema


def unwrap(text):
    return re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.I).strip()


def log_validation(exc):
    for err in exc.errors(include_input=False, include_context=False)[:5]:
        LOG.warning("validation field=%s type=%s", ".".join(map(str, err["loc"])), err["type"])


def redact(value):
    if isinstance(value, dict):
        return {key: redact(item) for key, item in value.items()
                if str(key).casefold() not in {"history", "goals", "password", "passwordhash", "otp", "email", "phone", "token", "authorization", "apikey", "secret", "owner"}}
    if isinstance(value, list):
        return [redact(item) for item in value]
    if isinstance(value, str):
        value = re.sub(r"(?i)(?:gsk_|AIza|AQ\.|sk-|Bearer +)[a-z0-9._-]{12,}", "[redacted]", value)
        value = re.sub(r"(?i)\b(?:otp|password|token|api[_ ]?key)\s*[:=]\s*\S+", "[redacted]", value)
        value = re.sub(r"[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}", "[redacted email]", value)
        return re.sub(r"(?<!\w)\+?\d(?:[ ().-]*\d){9,14}(?!\w)", "[redacted number]", value)
    return value


class Gemini:
    enrich_journey = True

    def __init__(self, settings):
        self.settings = settings

    async def __aenter__(self):
        import httpx2
        from google import genai
        from google.genai import errors, types

        self.api_error = errors.APIError
        self.timeout_errors = (TimeoutError, httpx.TimeoutException, httpx2.TimeoutException)
        self.transport_errors = (httpx.TransportError, httpx2.TransportError)
        client = genai.Client(vertexai=False, api_key=self.settings.gemini_api_key.get_secret_value(),
                              http_options=types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=1)))
        self.client = client.aio
        return self

    async def __aexit__(self, *_):
        await self.client.aclose()

    async def generate(self, instruction, payload, output, usage):
        # The provider supplies content and route choices only. No executable tools are attached.
        content = json.dumps(redact(payload), default=str)
        attempts = self.settings.max_retries + 1
        # One call for a long roadmap; reserve time for local scheduling and verification.
        if output.__name__ == "RoadmapDraft":
            attempts = 1
        budget = self.settings.workflow_timeout_seconds
        request_timeout = min(self.settings.timeout_seconds, (budget - min(5, budget / 4)) / attempts)
        for attempt in range(attempts):
            usage.calls += 1
            try:
                async with asyncio.timeout(request_timeout):
                    response = await self.client.models.generate_content(
                        model=self.settings.gemini_model.strip(), contents=content,
                        config={"system_instruction": SYSTEM + " " + instruction,
                                "response_mime_type": "application/json",
                                "response_json_schema": generation_schema(output),
                                "max_output_tokens": self.settings.gemini_limits.output},
                    )
            except self.timeout_errors:
                failure = ServiceError(504, "provider_timeout", "Gemini did not respond in time.", retryable=True)
            except self.transport_errors:
                failure = ServiceError(503, "provider_unreachable", "Gemini could not be reached.", retryable=True)
            except self.api_error as error:
                failure = provider_failure(error)
            else:
                if response.candidates and response.candidates[0].finish_reason == "MAX_TOKENS":
                    raise ServiceError(502, "provider_output_limit", "Gemini reached its output token limit.")
                metadata = response.usage_metadata
                if metadata:
                    usage.record({"prompt_tokens": metadata.prompt_token_count,
                                  "completion_tokens": metadata.candidates_token_count})
                try:
                    return output.model_validate_json(unwrap(response.text or ""))
                except ValidationError as exc:
                    log_validation(exc)
                    raise ServiceError(502, "invalid_provider_response", "Gemini returned invalid structured output.") from None
            if not failure.retryable or attempt + 1 == attempts:
                raise failure
            await asyncio.sleep(0.25 * 2 ** attempt + random.uniform(0, 0.25))

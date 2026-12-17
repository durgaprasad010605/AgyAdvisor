import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.config import Settings
from app.gemini import Gemini
from app.llm import ServiceError, Usage
from app.schemas import ConstraintDraft


def test_gemini_structured_output_and_usage():
    async def run():
        async with Gemini(Settings(provider="gemini", gemini_api_key="test-key")) as provider:
            content = AsyncMock(return_value=SimpleNamespace(
                candidates=[], text='{"kind":"replan","title":null,"date":null,"start":null,"end":null,"clarification":""}',
                usage_metadata=SimpleNamespace(prompt_token_count=15, candidates_token_count=7)))
            real = provider.client
            provider.client = SimpleNamespace(models=SimpleNamespace(generate_content=content), aclose=real.aclose)
            usage = Usage()
            draft = await provider.generate("Record a draft", {"question": "Contact a@example.org"}, ConstraintDraft, usage)
            assert draft.kind == "replan"
            assert (usage.calls, usage.input_tokens, usage.output_tokens) == (1, 15, 7)
            assert "a@example.org" not in content.call_args.kwargs["contents"]
            content.return_value.text = "{}"
            with pytest.raises(ServiceError, match="invalid structured output"):
                await provider.generate("Record a draft", {}, ConstraintDraft, usage)

    asyncio.run(run())


def test_gemini_quota_failure_is_not_retried():
    from google.genai.errors import ClientError

    async def run():
        async with Gemini(Settings(provider="gemini", gemini_api_key="test-key")) as provider:
            content = AsyncMock(side_effect=ClientError(429, {"error": {"message": "sensitive detail"}}))
            real = provider.client
            provider.client = SimpleNamespace(models=SimpleNamespace(generate_content=content), aclose=real.aclose)
            usage = Usage()
            with pytest.raises(ServiceError) as error:
                await provider.generate("Record a draft", {}, ConstraintDraft, usage)
            assert error.value.code == "provider_rate_limited"
            assert "sensitive detail" not in str(error.value)
            assert usage.calls == 1

    asyncio.run(run())



def test_unreachable_gemini_reports_failure_without_substitution():
    from .scenarios import request_data
    from .test_service import open_client, post

    class Unreachable:
        enrich_journey = True

        async def generate(self, instruction, payload, output, usage):
            usage.calls += 1
            raise ServiceError(503, "provider_unreachable", "Gemini could not be reached.")

    with open_client(Unreachable()) as client:
        for path in ("/roadmaps/generate", "/journeys/generate"):
            response = post(client, path, request_data())
            assert response.status_code == 503
            assert response.json()["code"] == "provider_unreachable"
            assert "proposal" not in response.json()


def test_missing_key_does_not_enable_offline_generation():
    from .scenarios import request_data
    from .test_service import post

    from app.main import create_app
    from .test_service import TOKEN
    from fastapi.testclient import TestClient
    with TestClient(create_app(Settings(service_token=TOKEN, provider="gemini"))) as client:
        res = post(client, "/journeys/generate", request_data())
        assert res.status_code == 503 and res.json()["code"] == "provider_key_missing"


def test_lesson_contract_rejects_inconsistent_effort():
    from app.schemas import ProposedMilestone
    from pydantic import ValidationError

    lesson = dict(phase="Foundations", module="Classes", topic="OOP", subtopic="Encapsulation",
                  title="Validate a private field", concepts=["Access modifiers"], objective="Hide state",
                  minutes=30, exercise="Implement setters", outcome="A class", criteria="Invalid values fail")
    draft = dict(id="m1", title="Classes", description="Use classes", skills=["Java"],
                 prerequisites=[], estimatedMinutes=30, earliestDate="2026-12-14", latestDate="2026-12-20",
                 priority="Normal", criteria=["Tests pass"], explanation="Practice", lessons=[lesson])
    assert ProposedMilestone.model_validate(draft).activities == [lesson["title"]]
    with pytest.raises(ValidationError):
        ProposedMilestone.model_validate({**draft,"estimatedMinutes":60})

@pytest.mark.parametrize("status,message,expected", [
    (503, "This model is currently experiencing high demand.", "provider_overloaded"),
    (503, "Unavailable", "provider_unavailable"),
    (500, "Internal", "provider_server_error"),
    (504, "Deadline exceeded", "provider_timeout"),
    (400, "The specified schema produces too many states", "provider_schema_rejected"),
    (400, "invalid argument", "provider_request_rejected"),
    (401, "Invalid", "provider_authentication_failed"),
    (403, "Forbidden", "provider_access_denied"),
    (404, "Unknown model", "provider_model_unavailable"),
    (429, "perDay", "provider_quota"),
    (429, "perMinute", "provider_rate_limited"),
])
def test_provider_diagnostics(status, message, expected, caplog):
    from google.genai.errors import APIError
    from app.gemini import provider_failure

    error = APIError(status, {"error": {"message": message + " private-data",
                     "details": [{"retryDelay": "15s"}]}})
    failure = provider_failure(error)
    assert failure.code == expected and not failure.retryable
    assert "private-data" not in caplog.text
    assert "retry_after=15s" in caplog.text


def test_provider_schema_preserves_fields_without_nested_bounds():
    import json
    from app.workflow import RoadmapDraft
    from app.gemini import generation_schema
    schema = generation_schema(RoadmapDraft)
    assert "lessons" in schema["$defs"]["ProposedMilestone"]["required"]
    assert "maxItems" not in json.dumps(schema)
    assert "maxItems" in json.dumps(RoadmapDraft.model_json_schema())

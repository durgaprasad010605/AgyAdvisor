import asyncio
from unittest.mock import AsyncMock

import httpx
import pytest

from app.config import Settings, Limits
from app.curriculum import Course, validate
from app.llm import ServiceError, Usage
from app.providers import Manager, Budget, Groq
from app.workflow import RoadmapDraft


def course():
    return Course(phases=[dict(name=f"Data science {i}", topics=[
        dict(module=f"Module {i}", name=f"Topic {i}-{j}", concepts=["distributions","probability"],
             exercise=f"Build a probability model {i}-{j}", check="Predictions sum to one")
        for j in range(3)]) for i in range(7)])


def manager():
    m = Manager(Settings(max_retries=0))
    for name in ("groq","gemini"):
        m.clients[name] = AsyncMock()
        m.clients[name].generate.return_value = course()
        m.budgets[name] = Budget(Limits(tpm=20000))
    return m


def generate(m, owner="1"):
    return m.generate("", dict(direction="Data science",owner=owner,capacity=[60]*90,
        earliestDate="2030-01-01", targetDate="2030-03-31"),RoadmapDraft,Usage())


def test_infeasible_target_retains_validated_inventory_for_rescheduling():
    async def run():
        m = manager()
        with pytest.raises(ServiceError) as failure:
            await m.generate("",dict(direction="Data science",owner="1",capacity=[15],
                weeklyMinutes=15,earliestDate="2030-01-01",targetDate="2030-01-01"),RoadmapDraft,Usage())
        assert failure.value.code == "roadmap_capacity"
        assert len((await generate(m)).milestones)==7
        m.clients["groq"].generate.assert_awaited_once()
        m.clients["gemini"].generate.assert_not_awaited()
    asyncio.run(run())


@pytest.mark.parametrize("code",["provider_overloaded","provider_authentication_failed",
                                  "invalid_provider_response","provider_schema_rejected"])
def test_one_fallback_and_cached_content(code):
    async def run():
        m = manager()
        m.clients["groq"].generate.side_effect = ServiceError(503,code,"blocked")
        one,two = await asyncio.gather(generate(m),generate(m))
        assert one==two==await generate(m)
        assert len(one.milestones)==7 and len(one.milestones[0].lessons)==6
        for adapter in m.clients.values():
            adapter.generate.assert_awaited_once()
        await generate(m,"2")
        assert m.clients["gemini"].generate.await_count==2
    asyncio.run(run())


def test_inappropriate_course_rejected_and_failures_preserved():
    with pytest.raises(ServiceError):
        validate(course(),"Java Full Stack Developer")
    async def run():
        m = manager()
        m.clients["groq"].generate.side_effect = ServiceError(503,"provider_overloaded","busy")
        m.clients["gemini"].generate.side_effect = ServiceError(429,"provider_quota","quota")
        for _ in range(2):
            with pytest.raises(ServiceError) as exc:
                await generate(m)
            assert exc.value.code=="provider_quota"
        assert not m.cache
        for client in m.clients.values():
            client.generate.assert_awaited_once()
    asyncio.run(run())


def test_cancel_or_internal_bug_never_triggers_fallback():
    async def run():
        m = manager()
        for failure in (asyncio.CancelledError(),RuntimeError()):
            m.clients["groq"].generate.side_effect=failure
            with pytest.raises(type(failure)):
                await generate(m)
            assert not m.pending and not m.cache and not m.budgets["groq"].active
            m.clients["gemini"].generate.assert_not_called()
    asyncio.run(run())


def test_rate_and_token_budget():
    for limits in (Limits(rpm=1), Limits(rpd=1), Limits(tpm=150), Limits(tpd=150)):
        budget=Budget(limits)
        budget.reserve(100)
        budget.active=0
        with pytest.raises(ServiceError) as exc:
            budget.reserve(100)
        assert exc.value.status==429


def test_groq_markdown_and_malformed_response():
    async def run():
        client = AsyncMock()
        adapter=Groq(Settings(provider="groq",groq_api_key="fake"),client)
        for value in ("bad","~~~",chr(96)*3+"json\n"+course().model_dump_json()+"\n"+chr(96)*3):
            client.post.return_value=httpx.Response(200,json={"choices":[{"message":{"content":value}}]})
            if value.startswith(chr(96)):
                assert await adapter.generate("",{},Course,Usage())==course()
            else:
                with pytest.raises(ServiceError) as exc:
                    await adapter.generate("",{},Course,Usage())
                assert exc.value.code=="invalid_provider_response"
    asyncio.run(run())


def test_background_status_auth_and_cancellation():
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    from .scenarios import request_data
    from .test_service import open_client, post, AUTH, BASE

    started = Event()

    class Slow:
        enrich_journey = True

        async def generate(self, *args):
            started.set()
            await asyncio.sleep(15)
            raise AssertionError("Expected cancellation")

    body = request_data()
    path = BASE+"/jobs/"+body["requestId"]
    with open_client(Slow()) as client, ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(post, client, "/journeys/generate", body)
        assert started.wait(5)
        assert client.delete(path).status_code == 401
        assert client.get(path,headers=AUTH).json()["stage"]
        assert client.delete(path,headers=AUTH).status_code == 200
        assert pending.result(timeout=3).json()["code"]=="cancelled"
        assert client.get(path,headers=AUTH).json()["stage"] is None


def test_no_personal_data_or_credentials_in_model_payload():
    from app.gemini import redact
    data = redact({"email":"private","owner":"internal","password":"hidden",
                   "question":"token=private me@example.com +919876543210"})
    assert set(data)=={"question"}
    assert not any(x in data["question"] for x in ["private","example","9876"])

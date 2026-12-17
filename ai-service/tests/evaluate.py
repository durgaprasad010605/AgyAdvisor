"""Console-only evaluation. Model comparisons require explicit --live."""

import argparse
import asyncio
import json
from collections import Counter
from datetime import timedelta
from zoneinfo import ZoneInfo
from time import perf_counter

import httpx
from pydantic import Field

from app.config import Settings
from app.llm import OpenAICompatible, ServiceError, Usage
from app.schemas import Change, Model, Proposal, Request, Title
from app.scheduling import allocate, commitments, local_instant, work_catalog
from app.verification import verify
from app.workflow import Workflows, analyze, outcome, study_payload
from .scenarios import DAY, NEXT, event, existing_session, request_data, scenario


class SinglePass(Model):
    changes: list[Change] = Field(max_length=20)
    explanation: Title


def metrics(request, proposal: Proposal | None, verification, clock, **extra):
    findings = Counter(item.rule for item in verification.violations) if verification else Counter()
    changes = proposal.changes if proposal else []
    sessions = [change.session for change in changes if change.session]
    changed = {change.source_session_id for change in changes if change.source_session_id}
    ids = {item.id for item in request.context.sessions}
    deadlines = findings["task_deadline"] + findings["source_deadline"] + findings["milestone_deadline"]
    availability = findings["unavailable_day"] + findings["unavailable_window"] + findings["daily_limit"]
    return {
        "feasible": bool(proposal and verification and verification.valid), "hardViolations": sum(findings.values()),
        "violationRules": dict(findings), "sessions": len(sessions),
        "plannedMinutes": sum(item.planned_minutes for item in sessions),
        "deadlineViolations": deadlines, "availabilityViolations": availability,
        "existingSessionsModified": len(changed), "existingSessionsPreserved": len(ids - changed),
        "durationMs": round((perf_counter() - clock) * 1000), **extra,
    }


def deterministic(names: list[str]):
    for name in names:
        request = scenario(name)
        clock = perf_counter()
        changes, unscheduled, warnings = allocate(request.context, request.parameters, work_catalog(request.context), [],
                                                  commitments(request.context))
        generated = outcome("study_plan", request, explanation="Deterministic synthetic baseline.", changes=changes) if changes else None
        yield {"scenario": name, "arm": "deterministic_only", **metrics(
            request, generated, verify(request, generated) if generated else None, clock,
            llmCalls=0, correctionAttempts=0, remainingMinutes=sum(item.remaining_minutes for item in unscheduled), warnings=warnings)}


async def adaptive_comparison():
    data = request_data(endDate=NEXT, strictWindows=True, eventIds=["commitment"])
    context = data["context"]
    context["tasks"] = []
    context["subjects"][0]["requirement"] = {"days":2,"minutes":30,"target":NEXT}
    context["events"] = [{"id":"appointment","title":"Synthetic appointment","date":DAY,
                          "start":540,"end":570,"category":"Other"}]
    context["sessions"] = [existing_session("affected",subjectId="7"),existing_session("preserved",day=NEXT,subjectId="7")]
    issue = event("commitment",kind="COMMITMENT_ADDED")
    issue["details"]["after"] = "appointment"
    context["openIssues"] = [issue]
    request = Request.model_validate(data)
    zone = ZoneInfo(request.context.student.timezone)
    event_start = local_instant(request.context.events[0].date,540,zone)
    collision_count = sum(slot.study and slot.start < event_start+timedelta(minutes=30) and slot.end>event_start
                          for slot in commitments(request.context))
    yield {"scenario":"commitment", "arm":"static", "feasible":collision_count == 0, "hardViolations":collision_count,
           "existingSessionsModified":0, "unaffectedSessionsPreserved":1, "llmCalls":0}

    reset = request.model_copy(update={"context": request.context.model_copy(update={"sessions": []})})
    clock = perf_counter()
    changes, unscheduled, _ = allocate(reset.context,reset.parameters,work_catalog(reset.context),[],commitments(reset.context))
    proposal = outcome("study_plan",reset,explanation="Replace all open sessions after a disruption.",changes=changes)
    verify_start = perf_counter()
    checked = verify(reset,proposal)
    yield {"scenario":"commitment", "arm":"full_regeneration", **metrics(
        request,proposal,checked,clock, llmCalls=0, verificationMs=round((perf_counter()-verify_start)*1000,3),
        remainingMinutes=sum(item.remaining_minutes for item in unscheduled), unaffectedSessionsPreserved=0,
        existingSessionsModified=len(request.context.sessions), existingSessionsPreserved=0,
        replacementSessionCount=len(request.context.sessions),
        subjectDaysAllocated=len({item.session.date for item in changes if item.session.subject_id == "7"}))}

    class DisabledProvider:
        async def generate(self,*args):
            raise AssertionError("Deterministic evaluation must not call the provider")

    clock = perf_counter()
    result = await Workflows(DisabledProvider(),Settings()).run("replan",request)
    changed = {change.source_session_id for change in result.proposal.changes} if result.proposal else set()
    yield {"scenario":"commitment", "arm":"adaptive_replan", **metrics(
        request,result.proposal,result.verification,clock, llmCalls=result.execution.llm_calls,
        verificationMs=sum(node.duration_ms for node in result.execution.nodes if node.node=="verify"),
        remainingMinutes=sum(item.remaining_minutes for item in result.unscheduled),
        unaffectedSessionsPreserved=int("preserved" not in changed),
        subjectDaysAllocated=len({item.date for item in request.context.sessions if item.id not in changed} |
                                 {item.session.date for item in result.proposal.changes if item.session and item.session.subject_id=="7"})
                              if result.proposal else 0)}


async def live_results(names: list[str], settings: Settings):
    if not settings.provider_ready:
        raise SystemExit("Live evaluation requires AI_PROVIDER, AI_MODEL and AI_API_KEY.")
    async with httpx.AsyncClient(follow_redirects=False, trust_env=False) as client:
        provider = OpenAICompatible(settings, client)
        workflows = Workflows(provider, settings)
        for name in names:
            request = scenario(name)
            # Supply identical scoped planning context to all comparison arms.
            event_ids = [issue.id for issue in request.context.open_issues]
            request.parameters.event_ids = event_ids
            clock, usage = perf_counter(), Usage()
            try:
                async with asyncio.timeout(settings.workflow_timeout_seconds):
                    payload = study_payload(request, analyze(request))
                    payload.update(parameters=request.parameters.model_dump(mode="json", by_alias=True),
                                   work=[{"id": item.key, "title": item.title, "minutes": item.minutes,
                                          "deadline": item.deadline.isoformat() if item.deadline else None}
                                         for item in work_catalog(request.context)],
                                   existingSessions=[item.model_dump(mode="json", by_alias=True, exclude={"notes"}) for item in request.context.sessions],
                                   eventTypes=[issue.kind for issue in request.context.open_issues])
                    draft = await provider.generate("In one pass, propose session additions using the same availability, deadlines and references. "
                                                    "Preserve every existing session. An empty change list is allowed if infeasible.",
                                                    payload, SinglePass, usage)
                baseline = outcome("study_plan", request, changes=draft.changes, explanation=draft.explanation) if draft.changes else None
                yield {"scenario": name, "arm": "single_pass_llm", **metrics(
                    request, baseline, verify(request, baseline) if baseline else None, clock,
                    llmCalls=usage.calls, inputTokens=usage.input_tokens, outputTokens=usage.output_tokens, correctionAttempts=0)}
            except (ServiceError, TimeoutError) as failure:
                yield {"scenario": name, "arm": "single_pass_llm", "error": getattr(failure, "code", "workflow_timeout")}
            for operation in ["study_plan", "replan"] if event_ids else ["study_plan"]:
                clock = perf_counter()
                try:
                    result = await workflows.run(operation, request)
                except ServiceError as failure:
                    yield {"scenario": name, "arm": operation, "error": failure.code}
                    continue
                trace = result.execution
                yield {"scenario": name, "arm": operation, "outcome": result.outcome, **metrics(
                    request, result.proposal, result.verification, clock, llmCalls=trace.llm_calls, inputTokens=trace.input_tokens,
                    outputTokens=trace.output_tokens, correctionAttempts=trace.correction_attempts,
                    remainingMinutes=sum(item.remaining_minutes for item in result.unscheduled))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adaptive", action="store_true", help="Compare static, full regeneration and adaptive schedules on one identical disruption.")
    parser.add_argument("--live", action="store_true", help="Explicitly allow provider requests with controlled synthetic student data.")
    parser.add_argument("--case", action="append", choices=["urgent", "missed", "no-capacity", "overlap"])
    args = parser.parse_args()
    names = args.case or (["urgent"] if args.live else ["urgent", "missed", "no-capacity", "overlap"])
    for row in deterministic(names):
        print(json.dumps(row))
    if args.adaptive:
        async def comparison():
            async for row in adaptive_comparison(): print(json.dumps(row))
        asyncio.run(comparison())
    if args.live:
        async def report():
            async for row in live_results(names, Settings.load()):
                print(json.dumps(row))
        asyncio.run(report())


if __name__ == "__main__":
    main()

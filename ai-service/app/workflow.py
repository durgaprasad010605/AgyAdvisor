import asyncio
import logging
from datetime import UTC, datetime, timedelta
from time import perf_counter
from typing import Any, TypedDict
from uuid import uuid4
from zoneinfo import ZoneInfo

from langgraph.graph import END, START, StateGraph
from langsmith import tracing_context
from pydantic import Field

from .config import Settings
from .dependencies import Dependencies, released_context
from .llm import Provider, ServiceError, Usage, stage
from .replanning import minimal_moves, missed_work, trigger_issues
from .schemas import (
    AdvisorAnswer, Analysis, Change, ConstraintDraft, Execution, ID, Model, Operation, PlanningGoal, Proposal, ProposedMilestone, Reference,
    Request, Result, Title, Trace, Unscheduled, VerifyRequest,
)
from .scheduling import ACTIVE_TASKS, INACTIVE_SESSIONS, WEEKDAYS, allocate, commitments, dates, effective_horizon, local_instant, spent, subject_workload, work_catalog
from .verification import career_target, verify
from .language import answer as local_answer, interpret as local_interpret, normalize
from .journey import (career_direction, curated_roadmap, custom_curriculum, journey_context, match_role, related_roles, retirement_candidates,
                      transition_cancellations, transition_trigger)


class RoadmapDraft(Model):
    milestones: list[ProposedMilestone] = Field(min_length=1, max_length=15)
    explanation: Title
    assumptions: list[Title] = Field(max_length=8)
    warnings: list[Title] = Field(max_length=8)


class Ranking(Model):
    ordered_work_ids: list[ID] = Field(max_length=60)
    explanation: Title
    warnings: list[Title] = Field(max_length=8)
    retain_milestones: list[ID] = Field(max_length=20)
    review_milestones: list[ID] = Field(max_length=20)


class State(TypedDict, total=False):
    request: Request
    operation: Operation
    selected: Operation
    analysis: Analysis
    requirements: dict
    proposal: Proposal | None
    advisor: AdvisorAnswer
    impact: dict
    interpretation: ConstraintDraft
    interpretations: list[ConstraintDraft]
    suggested_roles: list[str]
    verification: Any
    warnings: list[str]
    clarifications: list[str]
    unscheduled: list[Unscheduled]
    outcome: str
    attempts: int
    correction: list[str]
    trace: list[Trace]
    usage: Usage


def analyze(request: Request) -> Analysis:
    context = request.context
    student = context.student
    zone = ZoneInfo(student.timezone)
    today = context.generated_at.astimezone(zone).date()
    catalog = work_catalog(context)
    pending = [task for task in context.tasks if task.status in ACTIVE_TASKS]
    urgent = [task.id for task in pending if task.priority == "High" or (
        task.date and task.date <= today + timedelta(days=2))]
    recorded = {skill.name.casefold() for skill in (student.skills.items if student.skills else [])}
    gaps = sorted({name for milestone in context.milestones if milestone.status != "Completed" for name in milestone.skills
                   if name.casefold() not in recorded})
    missing = [name for name, data in (("academic", student.academic), ("career", student.career),
                                       ("skills", student.skills), ("availability", student.availability)) if data is None]
    blocks = sorted(commitments(context), key=lambda block: block.start)
    future = [block for block in blocks if block.end >= context.generated_at]
    conflicts = []
    latest = context.generated_at
    for block in future:
        if block.start < latest:
            conflicts.append("Existing commitments overlap. They will be preserved as occupied time.")
            break
        latest = max(latest, block.end)
    first, last = effective_horizon(context, request.parameters)
    availability = student.availability
    horizon_minutes = sum(max(0, availability.days.get(WEEKDAYS[day.weekday()], 0) - spent(blocks, day, zone))
                          for day in dates(first, last)) if availability else 0
    dated = [item for item in catalog if item.deadline and item.deadline.astimezone(zone).date() <= last]
    if sum(item.minutes for item in dated) > horizon_minutes:
        conflicts.append("Dated work exceeds the unoccupied study time in the requested horizon.")
    goals = student.goals
    priorities = goals.priorities if goals and goals.priorities else []
    assumptions = []
    if any(not task.effort for task in pending):
        assumptions.append("Tasks without an estimate use the preferred session length as a starting estimate.")
    if any(item.reference.kind in {"topic", "event"} for item in catalog):
        assumptions.append("Topic review and exam preparation begin with one preferred-length session each.")
    _, workloads = subject_workload(context)
    objectives = [PlanningGoal(category="constraint",requirement="Keep study within recorded capacity and commitments.",mandatory=True),
                  PlanningGoal(category="constraint",requirement="Preserve completed and protected work.",mandatory=True),
                  PlanningGoal(category="preference",requirement="Prefer the selected study windows and minimize schedule changes.",mandatory=False)]
    for row in workloads[:30]:
        remaining=row["totalMinutes"]-row["completedMinutes"]
        objectives.append(PlanningGoal(category="academic",source=Reference(kind="subject",id=row["subjectId"]),
            requirement=f"{row['requiredDays']} distinct study days of {row['minutesPerDay']} minutes before {row['target']}.",
            mandatory=True,state="active" if remaining else "completed",remaining_minutes=remaining))
    for item in (work for work in catalog if work.task_id or work.milestone_id):
        if len(objectives)>=80:
            break
        objectives.append(PlanningGoal(category="career" if item.category=="Career" else "academic",
            source=item.reference, requirement=item.title,mandatory=item.deadline is not None,remaining_minutes=item.minutes))
    completed={item.id for item in context.milestones if item.status=="Completed"}
    for item in context.milestones[:20]:
        if item.id in completed or item.status=="Blocked" or not set(item.prerequisites)<=completed:
            objectives.append(PlanningGoal(category="career",source=Reference(kind="milestone",id=item.id),
                requirement=item.title,mandatory=True,state="completed" if item.id in completed else "blocked"))
    return Analysis(goals=objectives,subject_workloads=workloads, academic_priorities=[item for item in priorities if item in {"ACADEMIC_PERFORMANCE", "COMPETITIVE_EXAMS", "HIGHER_EDUCATION", "BALANCED"}],
                    career_priorities=[item for item in priorities if item in {"PLACEMENT", "SKILL_DEVELOPMENT", "PROJECTS", "BALANCED"}],
                    skill_gaps=gaps[:40], urgent_tasks=urgent, deadlines=[item.reference for item in dated],
                    completed_tasks=sum(task.status == "Completed" for task in context.tasks),
                    pending_tasks=len(pending), commitments=len(future),
                    weekly_minutes=sum(availability.days.values()) if availability else 0,
                    missing_information=missing, assumptions=assumptions, workload_conflicts=conflicts)


def study_payload(request: Request, analysis: Analysis) -> dict:
    student = request.context.student
    academic = student.academic
    return {
        "academic": {key: getattr(academic, key) for key in ("degree", "branch", "year", "semester")} if academic else None,
        "career": student.career.model_dump(mode="json", by_alias=True, exclude_none=True) if student.career else None,
        "skills": [{"name": skill.name, "proficiency": skill.proficiency, "status": skill.status}
                   for skill in (student.skills.items if student.skills else [])],
        "availability": student.availability.model_dump(mode="json", by_alias=True) if student.availability else None,
        "goals": student.goals.model_dump(mode="json", by_alias=True) if student.goals else None,
        "existingMilestones": [{"id": item.id, "title": item.title, "status": item.status, "skills": item.skills}
                               for item in request.context.milestones[:40]],
        "analysis": analysis.model_dump(mode="json", by_alias=True),
    }


def known_references(request: Request) -> set[tuple[str, str]]:
    context = request.context
    references = {(kind, item.id) for kind, records in (
        ("subject", context.subjects), ("task", context.tasks), ("session", context.sessions),
        ("milestone", context.milestones), ("event", context.events), ("issue", context.open_issues))
        for item in records}
    references.update(("topic", topic.id) for subject in context.subjects for unit in subject.units for topic in unit.topics)
    return references


def outcome(kind: str, request: Request, **payload):
    return Proposal(proposal_id=uuid4(), type=kind, contract_version=1,
                    context_revision=request.context.revision, created_at=datetime.now(UTC), **payload)


class Workflows:
    def __init__(self, provider: Provider | None, settings: Settings):
        self.provider = provider
        self.settings = settings
        builder = StateGraph(State)
        self.tools = {"analyze":self.context_analysis, "roadmap":self.roadmap, "study_plan":self.plan,
                      "replan":self.adapt, "advisor":self.advise, "verify":self.verify_node,
                      "journey":self.journey, "interpret":self.interpret, "impact":self.impact,
                      "repair_schedule":self.repair_schedule}
        for name,node in self.tools.items():
            builder.add_node(name, self.traced(name, node))
        builder.add_edge(START, "analyze")
        builder.add_conditional_edges("analyze", lambda state: "impact" if state["selected"] == "replan" else state["selected"],
                                      {key: key for key in ("roadmap", "study_plan", "impact", "advisor", "verify", "journey", "interpret")})
        builder.add_edge("impact", "replan")
        builder.add_edge("interpret", END)
        builder.add_conditional_edges("advisor", self.after_advisor, {"roadmap": "roadmap", "study_plan": "study_plan", "done": END})
        for name in ("roadmap", "study_plan", "replan", "journey"):
            builder.add_conditional_edges(name, self.after_generation, {"verify": "verify", "repair": "roadmap", "done": END})
        builder.add_conditional_edges("verify", self.after_verify, {"repair": "roadmap", "repair_schedule":"repair_schedule", "done": END})
        builder.add_conditional_edges("repair_schedule",lambda state:"verify" if state.get("proposal") else "done",{"verify":"verify","done":END})
        self.graph = builder.compile()

    @staticmethod
    def traced(name, node):
        async def run(state: State):
            started = datetime.now(UTC)
            clock = perf_counter()
            stage(name)
            result = await node(state)
            return {**result, "trace": [*state["trace"], Trace(node=name, started_at=started, finished_at=datetime.now(UTC),
                                                              duration_ms=int((perf_counter() - clock) * 1000))]}
        return run

    async def run(self, operation: Operation, request: Request, *, single_pass: bool = False) -> Result:
        started = datetime.now(UTC)
        clock = perf_counter()
        usage = Usage(request_id=str(request.request_id))
        self.validate_parameters(operation, request)
        selected = request.parameters.requested_plan if operation == "advisor" and request.parameters.requested_plan else operation
        initial = State(request=request, operation=operation, selected=selected, attempts=0, trace=[], usage=usage,
                        warnings=[], correction=[], outcome="valid", proposal=request.proposal if isinstance(request, VerifyRequest) else None,
                        requirements={"correction_limit": 0 if single_pass else self.settings.max_corrections})
        try:
            with tracing_context(enabled=False):
                async with asyncio.timeout(self.settings.workflow_timeout_seconds):
                    state = await self.graph.ainvoke(initial, config={"recursion_limit": 24})
        except TimeoutError:
            raise ServiceError(504, "workflow_timeout", "Planning did not finish within the execution limit.", retryable=True) from None
        final = state["outcome"]
        return Result(request_id=request.request_id, outcome=final, analysis=state["analysis"],
                      impact=state.get("impact"), interpretation=state.get("interpretation"),
                      interpretations=state.get("interpretations", []), suggested_roles=state.get("suggested_roles", []),
                      proposal=state.get("proposal") if final in {"valid", "partial"} and operation != "verify" else None,
                      advisor=state.get("advisor"), verification=state.get("verification"),
                      warnings=state.get("warnings", []), clarifications=state.get("clarifications", []),
                      unscheduled=state.get("unscheduled", []),
                      execution=Execution(workflow=state["selected"], started_at=started, finished_at=datetime.now(UTC),
                                          duration_ms=int((perf_counter() - clock) * 1000), llm_calls=usage.calls,
                                          input_tokens=usage.input_tokens, output_tokens=usage.output_tokens,
                                          correction_attempts=state["attempts"], nodes=state["trace"]))

    @staticmethod
    def validate_parameters(operation: Operation, request: Request):
        parameters, context = request.parameters, request.context
        if parameters.requested_plan and operation != "advisor":
            raise ServiceError(400, "invalid_operation_parameters", "Requested plan routing is only supported by the advisor.")
        if operation == "replan" and (not parameters.event_ids or len(set(parameters.event_ids)) != len(parameters.event_ids)
                                      or {issue.id for issue in trigger_issues(request)} != set(parameters.event_ids)):
            raise ServiceError(400, "invalid_replan_events", "Provide distinct unresolved event IDs from this context.")
        if operation == "advisor" and not (parameters.question or parameters.requested_plan):
            raise ServiceError(400, "missing_question", "Provide an advisor question or request a planning workflow.")
        if set(parameters.locked_session_ids) - {item.id for item in context.sessions}:
            raise ServiceError(400, "unknown_locked_session", "A locked session identifier is absent from the context.")
        if operation == "verify" and request.proposal.context_revision != context.revision:
            raise ServiceError(409, "stale_context", "The proposal was generated from another context revision.")

    @staticmethod
    async def context_analysis(state: State):
        return {"analysis": analyze(state["request"])}

    @staticmethod
    async def impact(state: State):
        from .replanning import move_targets, cancellation_targets
        request = state["request"]
        graph = Dependencies(request.context)
        impacted = sorted(move_targets(request) | cancellation_targets(request) | graph.release(request))
        return {"impact": {"triggerIds": request.parameters.event_ids, "affectedSessions": impacted,
                           "blockedActivities": sorted(graph.labels[n] for n in graph.disrupted(request)),
                           "contextRevision": request.context.revision,
                           "triggerTitles": [event.details.title for event in trigger_issues(request)]}}

    async def interpret(self, state: State):
        request = state["request"]
        zone = ZoneInfo(request.context.student.timezone)
        local_drafts = local_interpret(request)
        if self.provider is None or any(draft and not draft.actionable for draft in local_drafts):
            drafts = local_drafts
            supported = [draft for draft in drafts if draft is not None]
            clarifications = [draft.clarification for draft in supported if draft.clarification]
            if not drafts or len(supported) != len(drafts):
                clarifications.append("Some text could not be interpreted. Use the planning form to confirm any remaining changes.")
            if not supported:
                return {"outcome":"clarification_required", "clarifications":clarifications}
            return {"interpretation":supported[0], "interpretations":supported,
                    "outcome":"clarification_required" if clarifications else "valid", "clarifications":clarifications}
        draft = await self.provider.generate(
            "Extract one planning change using the supplied student date and timezone. For a full-day block use 0 to 1440. "
            "Date ranges are inclusive. Use only supplied IDs for an existing task, exam, session or subject. "
            "For progress set the outcome and actual minutes, only if known. For subject workload set the new total study days "
            "and minutes per day only when explicitly given. For career preferences use the explicit daily duration. "
            "Leave ambiguous details null and request clarification. Never add facts or convert a temporary weekly career preference to a recurring setting.",
            {"today": request.context.generated_at.astimezone(zone).date().isoformat(),
             "timezone": zone.key, "request": request.parameters.question,
             "subjects": [{"id": s.id, "title": s.title} for s in request.context.subjects[:50]],
             "tasks": [{"id": t.id,"title": t.title,"date": str(t.date) if t.date else None} for t in request.context.tasks[:30]],
             "exams": [{"id": e.id,"title": e.title,"date": e.date.isoformat()} for e in request.context.events if e.category == "Exam"][:20],
             "sessions": [{"id": s.id,"title": s.title,"date": s.date.isoformat(),"minutes":s.planned_minutes}
                          for s in request.context.sessions if s.status in {"Scheduled", "In progress"}][-30:]},
            ConstraintDraft, state["usage"])
        if draft.subject_id and draft.subject_id not in {subject.id for subject in request.context.subjects}:
            draft = draft.model_copy(update={"subject_id": None, "clarification": "Choose the subject from your workspace."})
        if draft.kind in {"deadline","progress","move_session"}:
            valid_ids = ({item.id for item in request.context.tasks} |
                         {item.id for item in request.context.events if item.category == "Exam"}
                         if draft.kind == "deadline" else
                         {item.id for item in request.context.sessions if item.status in {"Scheduled","In progress"}})
            if draft.record_id not in valid_ids:
                draft = draft.model_copy(update={"record_id": None,"clarification":"Choose the matching item from your workspace."})
        requirements = {
            "commitment": draft.title and draft.date and draft.start is not None and draft.end is not None and draft.end > draft.start
                          and (not draft.end_date or draft.date <= draft.end_date <= draft.date+timedelta(days=13)),
            "assignment": draft.title and draft.date, "exam": draft.title and draft.date,
            "deadline": draft.record_id and draft.date, "career_goal": draft.title,
            "career_preference": draft.duration,
            "progress": draft.record_id and draft.outcome and (draft.outcome != "partial" or draft.duration),
            "subject_workload": draft.subject_id and draft.required_days and draft.duration,
        }
        requirements.update(recurring_availability=draft.weekday and draft.duration,
                            move_session=draft.record_id and draft.date, replan=True)
        complete = requirements[draft.kind] and not draft.clarification
        return {"interpretation": draft, "outcome": "valid" if complete else "clarification_required"}

    async def journey(self, state: State):
        request = state["request"]
        milestones = []
        warnings = []
        route = {}
        if not any(item.matches_career(request.context.student.career) and item.origin == "advisor"
                   for item in request.context.milestones):
            route = await self.roadmap(state)
            roadmap = route.get("proposal")
            if roadmap:
                checked = verify(request, roadmap)
                if checked.valid:
                    milestones = roadmap.milestones
                else:
                    if self.settings.provider in {"gemini","groq"}:
                        raise ServiceError(502, "invalid_provider_response", "Roadmap verification failed.")
                    warnings.extend(item.explanation for item in checked.violations)
            warnings.extend(route.get("warnings", []) + route.get("clarifications", []))
            if milestones:
                warnings.extend(roadmap.assumptions)
        stage("activities")
        planning_request = journey_context(request, milestones)
        schedule = await self.plan({**state, "request": planning_request, "selected": "study_plan"})
        warnings.extend(schedule.get("warnings", []))
        pending = [item.title for item in planning_request.context.milestones if item.status != "Completed" and item.prerequisites]
        if pending:
            warnings.append("Complete the current prerequisites to unlock the next phase.")
        changes = schedule["proposal"].changes if schedule.get("proposal") else []
        if milestones and not changes and getattr(self.provider, "validates_course", False):
            return {**schedule,"outcome":"infeasible","proposal":None,
                    "warnings":warnings+["No sessions fit your current study windows. Add availability or extend your deadlines."]}
        if not milestones and not changes:
            if not route and not schedule.get("unscheduled") and not schedule.get("warnings"):
                return {**schedule,"outcome":"unchanged",
                        "warnings":["Eligible activities are already scheduled or complete.",*warnings]}
            return {**schedule, "warnings": warnings, "suggested_roles": route.get("suggested_roles", []) if route else []}
        return {**schedule, "warnings": warnings, "suggested_roles": route.get("suggested_roles", []) if route else [],
                "proposal": outcome("journey", request, milestones=milestones, changes=changes,
                explanation="Combined academic and career journey, with dependent learning unlocked after prerequisite confirmation."),
                "outcome": "partial" if warnings or pending or schedule.get("unscheduled") else "valid"}

    async def roadmap(self, state: State):
        request = state["request"]
        student = request.context.student
        options = request.parameters
        today = request.context.generated_at.astimezone(ZoneInfo(student.timezone)).date()
        direction = next((candidate for candidate in (
            options.career_focus, career_direction(student.career))
            if candidate and candidate.casefold() not in {"not decided yet", "undecided"}), None)
        if not direction:
            return {"outcome": "clarification_required", "clarifications": ["Choose a career direction or preferred role."]}
        if not student.availability:
            return {"outcome": "clarification_required", "clarifications": ["Record study availability to estimate a feasible timeline."]}
        if not sum(student.availability.days.values()) or student.availability.academic_share == 100:
            return {"outcome": "infeasible", "warnings": ["No time is allocated to career learning. Adjust your study priorities to plan a roadmap."]}
        interpreted = career_target(request, today)
        target = interpreted or today + timedelta(days=365)
        if not today <= target <= today + timedelta(days=365):
            return {"outcome": "infeasible", "warnings": ["Choose a future roadmap target within the next year."]}
        payload = study_payload(request, state["analysis"])
        payload.update(direction=direction, earliestDate=today.isoformat(), targetDate=target.isoformat(), verificationFeedback=state["correction"])
        instruction = ("Create a feasible incremental career roadmap with prerequisite order, concrete criteria and no resource links. For each milestone include concrete topic-level activities, practical exercises and observable outputs. Cover the supplied foundational curriculum and adapt exercises to recorded proficiency without assuming mastery. "
                       "Reference existing prerequisite IDs only when completed. Put proposed prerequisites before dependent milestones. "
                       "Budget effort within the career share of weekdays and the given horizon. Avoid repeating advanced skills unless the explanation justifies practice.")
        if self.settings.provider in {"gemini","groq"} and self.provider is None:
            code = "provider_model_unavailable" if not self.settings.gemini_model.strip() else "provider_key_missing"
            raise ServiceError(503, code, "AI provider configuration is incomplete.")
        zone = ZoneInfo(student.timezone)
        occupied = commitments(request.context)
        availability = student.availability
        capacity = []
        for day in dates(today,target):
            available = availability.days.get(WEEKDAYS[day.weekday()],0)
            capacity.append(min(max(0,available-spent(occupied,day,zone)),
                                available*(100-availability.academic_share)//100))
        payload.update(owner=request.context.student_id,capacity=capacity,weeklyMinutes=sum(capacity[:7]),
                       learning=student.goals.learning if student.goals else None,
                       academicLoad={"subjects":len(request.context.subjects),"tasks":len(request.context.tasks)})
        curriculum = None
        if options.custom_skills:
            curriculum, unknown = custom_curriculum(options.custom_skills)
            if unknown:
                return {"outcome":"clarification_required", "clarifications":["Review skills outside the local knowledge base: " + ", ".join(unknown)]}
        curated = curated_roadmap(direction, request, today, target, curriculum=curriculum)
        if curated and (self.provider is None or state["selected"] == "journey" and not getattr(self.provider, "enrich_journey", False)):
            if not curated[0]:
                return {"outcome":"unchanged", "warnings":["The curated requirements are already represented in your completed roadmap."]}
            return {"proposal": outcome("roadmap", request, explanation="Curated career learning path, adapted to recorded skills.",
                                        milestones=curated[0], assumptions=["Career path source: curated curriculum."]), "outcome": "valid"}
        if curated and getattr(self.provider, "enrich_journey", False):
            payload["curriculum"] = [{"title": row.title, "skills": row.skills, "activities": row.activities} for row in curated[0]]
        if self.provider is None:
            return {"outcome":"clarification_required", "suggested_roles":related_roles(direction),
                    "clarifications":["This goal has no exact local match. Confirm a related role or add your own career milestones."]}
        if state["correction"]:
            state["attempts"] += 1
        try:
            draft = await self.provider.generate(instruction, payload, RoadmapDraft, state["usage"])
        except ServiceError as failure:
            if failure.code == "roadmap_capacity":
                return {"outcome":"infeasible","warnings":[str(failure)]}
            if self.settings.provider in {"gemini","groq"} or failure.code != "invalid_provider_response" or state["attempts"] >= state["requirements"]["correction_limit"]:
                raise
            return {"correction": ["Return the required structured milestone payload."], "outcome": "verification_failed",
                    "proposal": None, "attempts": state["attempts"]}
        if self.settings.provider in {"gemini","groq"} and any(not m.lessons for m in draft.milestones):
            raise ServiceError(502, "invalid_provider_response", "Missing learning activities.")
        # Recognized tracks have core foundations. A model can personalize the path but must cover them.
        required = {
            "machine learning engineer": ("python", "machine learning", "statistics"),
            "java full stack developer": ("java", "spring boot", "sql"),
        }.get(match_role(direction))
        if curated and required and getattr(self.provider, "enrich_journey", False) and not getattr(self.provider, "validates_course", False):
            skills = {skill.casefold().strip() for item in draft.milestones for skill in item.skills}
            skills.update(skill.casefold().strip() for item in request.context.milestones
                          if item.status == "Completed" for skill in item.skills)
            missing = [keyword for keyword in required if not any(keyword in skill for skill in skills)]
            if missing:
                raise ServiceError(502, "invalid_provider_response", "Required career foundations are missing.")
        assumptions = draft.assumptions
        if not interpreted:
            assumptions = [*assumptions, "No specific target date was supplied or inferred. The maximum roadmap horizon is one year."]
        return {"proposal": outcome("roadmap", request, explanation=draft.explanation, assumptions=assumptions,
                                    milestones=draft.milestones),
                "warnings": draft.warnings, "outcome": "valid", "attempts": state["attempts"]}

    async def adapt(self, state: State):
        request = state["request"]
        if not transition_trigger(request) or not request.context.student.availability:
            return await self.plan(state)
        context = request.context
        day = context.generated_at.astimezone(ZoneInfo(context.student.timezone)).date()
        target = career_target(request, day) or day + timedelta(days=365)
        if not day <= target <= day + timedelta(days=365):
            return {"outcome": "clarification_required", "clarifications": ["Select a career target within the next year."]}
        direction = career_direction(context.student.career)
        curated = curated_roadmap(direction, request, day, target, transition=True)
        if curated is None or self.settings.provider in {"gemini","groq"}:
            if self.provider is None and self.settings.provider not in {"gemini","groq"}:
                result = await self.plan(state)
                return {**result, "suggested_roles":related_roles(direction), "warnings":[*result.get("warnings", []),
                        "The new goal needs a related role or manual milestones before the roadmap can change."]}
            response = await self.roadmap(state)
            if not response.get("proposal"):
                return {**(await self.plan(state)), "warnings": response.get("warnings", []) + response.get("clarifications", [])}
            milestones, retained = response["proposal"].milestones, set()
        else:
            milestones, retained = curated
        retained.update(key for milestone in milestones for key in milestone.prerequisites)
        retired = retirement_candidates(request, retained)
        cancelled = transition_cancellations(request, retired)
        if len(cancelled) > 95:
            return {"outcome": "clarification_required", "clarifications": ["Review the older career sessions before transitioning this roadmap."]}
        if not milestones and not retired:
            return await self.plan(state)
        projected = journey_context(request, milestones, retired)
        projected_context = projected.context.model_copy(update={"sessions": [
            session for session in projected.context.sessions if session.id not in cancelled]})
        scheduled = await self.plan({**state, "request": projected.model_copy(update={"context": projected_context}),
                                     "selected": "study_plan"})
        additions = scheduled["proposal"].changes if scheduled.get("proposal") else []
        cancellations = [Change(operation="CANCEL", source_session_id=identifier,
                                explanation="Future session for a career requirement replaced by this transition.")
                         for identifier in sorted(cancelled)]
        warnings = scheduled.get("warnings", [])
        if len(additions) + len(cancellations) > 100:
            warnings = [*warnings, "Some new study sessions will be considered by the next planning window."]
        proposed_skills = {skill.casefold() for item in milestones for skill in item.skills}
        proposed_skills.update(skill.casefold() for item in context.milestones if item.id in retained for skill in item.skills)
        transferable = sorted(skill.name for skill in (context.student.skills.items if context.student.skills else [])
                              if skill.name.casefold() in proposed_skills)
        return {**scheduled, "proposal": outcome("replan", request, milestones=milestones,
                    changes=cancellations + additions[:100-len(cancellations)], retired_milestone_ids=sorted(retired),
                    event_ids=request.parameters.event_ids, explanation="Transition to the new career goal and preserve completed work."),
                "impact": {**state["impact"], "action": "career_transition",
                    "affectedSessions": sorted(cancelled),
                    "retainedMilestones": [item.title for item in context.milestones if item.id in retained or item.status == "Completed"],
                    "retiredMilestones": [item.title for item in context.milestones if item.id in retired],
                    "transferableSkills": transferable, "additionalCareerMinutes": sum(item.estimated_minutes for item in milestones),
                    "target": target.isoformat()},
                "warnings": warnings, "outcome": "partial" if scheduled.get("unscheduled") or warnings else "valid"}

    async def plan(self, state: State):
        request, selected = state["request"], state["selected"]
        context, options = request.context, request.parameters
        student = context.student
        if not student.availability:
            return {"outcome": "clarification_required", "clarifications": ["Record available study days and durations."]}
        first, last = effective_horizon(context, options)
        zone = ZoneInfo(student.timezone)
        if first < context.generated_at.astimezone(zone).date():
            return {"outcome": "infeasible", "warnings": ["Choose a future study date."]}
        graph = Dependencies(context)
        if graph.invalid:
            return {"outcome":"clarification_required","clarifications":["Repair missing, circular or out-of-order prerequisites for "+", ".join(graph.invalid[:3])]}
        released = graph.release(request) if selected=="replan" else set()
        if len(released)>80:
            return {"outcome":"clarification_required","clarifications":["More than 80 dependent bookings need review. Shorten the active plan before replanning."]}
        context = released_context(context,released)
        request = request.model_copy(update={"context":context})
        work = work_catalog(context)
        issues = trigger_issues(request) if selected == "replan" else []
        if selected == "replan":
            affected_tasks = {issue.task_id for issue in issues if issue.task_id}
            sessions = {session.id: session for session in context.sessions}
            linked = [sessions[issue.session_id] for issue in issues if issue.session_id in sessions]
            affected_tasks.update(session.task_id for session in linked if session.task_id)
            affected_milestones = {session.milestone_id for session in linked if session.milestone_id}
            broad = any(issue.kind in {"AVAILABILITY_CHANGED", "ACADEMIC_PRIORITIES_CHANGED"} for issue in issues)
            if not broad:
                subjects = {session.subject_id for session in linked}
                subjects.update(issue.details.after for issue in issues if issue.kind == "SUBJECT_REQUIREMENTS"
                                and isinstance(issue.details.after, str))
                changed_events = {issue.details.after for issue in issues if issue.kind == "COMMITMENT_ADDED"
                                  and isinstance(issue.details.after, str)}
                subjects.update(event.subject_id for event in context.events if event.id in changed_events and event.subject_id)
                completed = {issue.details.after for issue in issues if issue.kind == "MILESTONE_COMPLETED"
                             and isinstance(issue.details.after, str)}
                affected_milestones.update(item.id for item in context.milestones if completed.intersection(item.prerequisites))
                work = [item for item in work if item.task_id in affected_tasks or item.milestone_id in affected_milestones
                        or item.subject_id and item.subject_id in subjects]
            work.extend(missed_work(request))
        horizon_start = local_instant(first, 0, zone) or context.generated_at
        cutoff = max(context.generated_at, horizon_start)
        elapsed = [item for item in work if item.deadline and item.deadline <= cutoff]
        work = [item for item in work if not item.deadline or item.deadline > cutoff]
        occupied = commitments(context)
        can_add = any(student.availability.days.get(WEEKDAYS[day.weekday()], 0) > spent(occupied, day, zone)
                      for day in dates(first, last))
        moves, adjusted, warnings = await asyncio.to_thread(minimal_moves, request, occupied) if selected == "replan" else ([], occupied, [])
        if moves:
            can_add = any(student.availability.days.get(WEEKDAYS[day.weekday()], 0) > spent(adjusted, day, zone)
                          for day in dates(first, last))
        stage("schedule")
        schedule_clock = perf_counter()
        changes, unscheduled, solver_warnings = (
            await asyncio.to_thread(allocate, context, options, work, [], adjusted)
            if work and can_add else ([], [Unscheduled(source=item.reference, remaining_minutes=item.minutes) for item in work], [])
        )
        logging.getLogger("uvicorn.error").info(
            "request=%s schedule_ms=%d additions=%d moved=%d unallocated=%d capacity=%s",
            request.request_id, (perf_counter()-schedule_clock)*1000, len(changes),len(moves),len(unscheduled),can_add)
        if unscheduled:
            from .scheduling import extension_hint
            hint = extension_hint(context, options, work, unscheduled, adjusted, changes)
            if hint:
                warnings.append(hint)
        if elapsed:
            unscheduled.extend(Unscheduled(source=item.reference, remaining_minutes=item.minutes) for item in elapsed)
            warnings.append("Some deadlines have already passed or fall before the requested horizon. Review those tasks separately.")
        if released:
            names=", ".join(sorted({row.title for row in state["request"].context.sessions if row.id in released})[:5])
            trigger=", ".join(dict.fromkeys(i.details.title for i in issues if i.session_id))
            reason=f"{trigger} remains unfinished." if trigger else "The syllabus changed."
            warnings.append(f"{reason} Recalculating {len(released)} affected bookings including {names}. Confirm prerequisites before starting them.")
            moves = [Change(operation="CANCEL",source_session_id=sid,
                            explanation="Remove this affected booking and retain confirmed progress.")
                     for sid in sorted(released)] + moves
        if len(moves)+len(changes)>100:
            return {"outcome":"infeasible","warnings":["The repair exceeds the safe proposal size. Review a shorter horizon. No sessions were changed."]}
        for change in changes:
            if change.session:
                change.session.explanation=graph.advice(change.session)
                change.explanation=change.session.explanation
        for s in linked if selected=="replan" else []:
            if s.status in {"Missed", "Cancelled", "Deferred"} or s.partial:
                replacement = next((c for c in changes if c.session and (
                    c.session.source.kind == "session" and c.session.source.id == s.id
                    or s.task_id and c.session.task_id == s.task_id
                    or s.milestone_id and c.session.milestone_id == s.milestone_id
                    or s.subject_id and not s.task_id and not s.milestone_id and c.session.subject_id == s.subject_id
                    and not c.session.task_id and not c.session.milestone_id)), None)
                if replacement:
                    slot = replacement.session
                    reason = (f"Work from {s.date:%d %b} was unfinished. Resume on "
                              f"{slot.date:%a %d %b} at {slot.starts_at:%H:%M} for {slot.planned_minutes} min.")
                    replacement.explanation = reason
            if s.status=="Needs revision":
                warnings.append(f"Review {s.title} before moving on. Check prerequisite examples, then retry with a simpler exercise.")
        history=[s for s in context.sessions if s.category!="Break" and (s.complete or s.status in {"Missed","Needs revision"})]
        recent=sorted(history,key=lambda s:(s.date,s.start))[-10:]
        if len(recent)>=4 and sum(s.partial or s.status in {"Missed","Needs revision"} for s in recent)>=3:
            planned=sum(s.planned_minutes or s.end-s.start for s in recent)
            spent_minutes=sum(s.actual_minutes or (s.feedback or {}).get("spent",0) for s in recent)
            warnings.append(f"Across {len(recent)} recent sessions you recorded {spent_minutes} of {planned} planned minutes. Try shorter blocks and a catch-up window before increasing study time.")
        remaining = {(item.source.kind, item.source.id): item.remaining_minutes for item in unscheduled}
        for item in work + elapsed:
            minutes = remaining.get((item.reference.kind, item.reference.id), 0)
            if not minutes or not item.lesson_minutes:
                continue
            # Allocation consumes lessons in order. Walk backwards from the unfinished end.
            pending = []
            for title, length in reversed(list(zip(item.activities, item.lesson_minutes))):
                if minutes <= 0:
                    break
                if length:
                    pending.append(f"{title} ({min(minutes,length)} min)")
                    minutes -= length
            if pending:
                names = ", ".join(reversed(pending[-3:]))
                more = f" and {len(pending)-3} more" if len(pending)>3 else ""
                warnings.append(f"{item.title} still needs time for {names}{more}. Review available study windows.")
        for row in subject_workload(context)[1]:
            gap=row["shortfallMinutes"]
            if gap:
                extra=(gap+row["minutesPerDay"]-1)//row["minutesPerDay"]
                days = "day" if extra == 1 else "days"
                warnings.append(f"{row['title']} needs {gap} more minutes. Add {extra} study {days} at "
                                f"{row['minutesPerDay']} minutes per day. Extend the target if needed. "
                                "Remaining topics include " + ", ".join(row["uncoveredTopics"][:3]))
        result = {"warnings": warnings + solver_warnings, "unscheduled": unscheduled, "attempts": state["attempts"]}
        if any(issue.kind == "CAREER_CHANGED" for issue in issues):
            result["warnings"].append("Review the existing roadmap against your new goal in Career Journey.")
        if selected == "replan":
            result["impact"] = {
                **state["impact"],
                "remainingMinutes": sum(item.minutes for item in work + elapsed),
                "availableMinutes": sum(max(0, student.availability.days.get(WEEKDAYS[day.weekday()], 0) - spent(adjusted, day, zone))
                                        for day in dates(first, last)),
                "atRisk": list(dict.fromkeys(item.title for item in elapsed))[:20],
                "action": "replan_sessions" if moves or changes else "review_capacity" if work or elapsed or warnings else "continue_plan",
            }
        if not (moves or changes):
            return {**result, "outcome": "unchanged" if (selected == "replan" or options.rolling) and not work and not elapsed and not warnings else "infeasible"}
        return {**result, "proposal": outcome(selected, request,
                                              explanation="Extend the detailed planning window using remaining work." if options.rolling else "Preserve unaffected commitments and propose only feasible changes.",
                                              changes=moves + changes, event_ids=options.event_ids if selected == "replan" else [],
                                              assumptions=state["analysis"].assumptions),
                "outcome": "partial" if unscheduled or warnings else "valid"}

    @staticmethod
    def factual_answer(request, analysis):
        question = " ".join((request.parameters.question or "").lower().replace("’", "'").strip(" ?.").split())
        context = request.context
        today = context.generated_at.astimezone(ZoneInfo(context.student.timezone)).date()
        if question in {"today's schedule", "what is my schedule today", "show today's schedule", "what should i study today"}:
            sessions = sorted((item for item in context.sessions if item.date == today and item.status not in INACTIVE_SESSIONS),
                              key=lambda item: item.start)[:10]
            parts = [f"{item.start // 60:02d}:{item.start % 60:02d} {item.title} ({item.status})" for item in sessions]
            refs = [Reference(kind="session",id=item.id) for item in sessions]
            text = "\n".join(parts) or "You have no assigned sessions today."
        elif question in {"upcoming deadlines", "show upcoming deadlines", "what deadlines are coming up"}:
            tasks = sorted((item for item in context.tasks if item.status in ACTIVE_TASKS and item.date and item.date >= today),
                           key=lambda item: item.date)[:8]
            exams = sorted((item for item in context.events if item.category == "Exam" and item.date >= today),
                           key=lambda item: item.date)[:8]
            deadlines = sorted([(item.date, item.title, "task", item.id) for item in tasks] +
                               [(item.date, item.title, "event", item.id) for item in exams])[:10]
            text = "\n".join(f"{day}: {title}" for day,title,_,_ in deadlines) or "You have no recorded upcoming deadlines."
            refs = [Reference(kind=kind,id=identifier) for _,_,kind,identifier in deadlines]
        elif question in {"remaining workload", "show remaining workload", "what study work remains"}:
            rows = analysis.subject_workloads[:10]
            text = "\n".join(f"{row['title']}: {row['remainingUnallocatedMinutes']} minutes to allocate"
                             for row in rows) or "Add subject study requirements to track remaining preparation."
            refs = [Reference(kind="subject",id=row["subjectId"]) for row in rows]
        else:
            return None
        return AdvisorAnswer(answer=text[:2400], references=refs, next_actions=[], clarifications=[], warnings=[], route="answer")

    async def advise(self, state: State):
        request = state["request"]
        context = request.context
        if self.settings.provider in {"gemini","groq"} and self.provider is None:
            raise ServiceError(503, "provider_key_missing" if self.settings.gemini_model.strip()
                               else "provider_model_unavailable", "Incomplete AI provider configuration.")
        if self.provider is None:
            question=normalize(request.parameters.question or "")
            if any(term in question for term in ("generate", "create", "build", "draft", "make")):
                if "roadmap" in question:
                    return {"selected":"roadmap", "advisor":AdvisorAnswer(answer="Review the roadmap proposal before applying it.",
                            references=[],next_actions=[],clarifications=[],warnings=[],route="roadmap")}
                if "study plan" in question or "study schedule" in question:
                    return {"selected":"study_plan", "advisor":AdvisorAnswer(answer="Review the schedule proposal before applying it.",
                            references=[],next_actions=[],clarifications=[],warnings=[],route="study_plan")}
            drafts = local_interpret(request)
            if any(draft for draft in drafts) and not question.startswith(("what", "why", "how", "which", "do i", "show")):
                return await self.interpret(state)
            answer = local_answer(request,state["analysis"])
            if answer:
                return {"advisor":answer,"outcome":"valid"}
            return {"outcome":"clarification_required","clarifications":[
                    "Ask about your schedule, deadlines, workload or career progress, or describe a planning change."]}
        question = normalize(request.parameters.question or "")
        if getattr(self.provider, "enrich_journey", False) and not question.startswith(
                ("what", "why", "how", "which", "can i", "do i", "show")):
            if any(local_interpret(request)):
                return await self.interpret(state)
        answer = self.factual_answer(request, state["analysis"])
        if answer is None and getattr(self.provider,"validates_course",False) and question.startswith(("what","why","which","show")):
            answer = local_answer(request,state["analysis"])
        if answer:
            return {"advisor": answer, "outcome": "valid"}
        payload = study_payload(request, state["analysis"])
        payload.update(question=request.parameters.question, history=[turn.model_dump() for turn in request.parameters.history],
                       subjects=[{"id": item.id, "title": item.title} for item in context.subjects[:30]],
                       tasks=[{"id": item.id, "title": item.title, "status": item.status,
                               "date": str(item.date) if item.date else None, "time": str(item.time) if item.time else None}
                              for item in context.tasks[:30]],
                       sessions=[{"id": item.id, "title": item.title, "date": item.date.isoformat(), "start": item.start, "end": item.end}
                                 for item in context.sessions[:30]],
                       events=[{"id": item.id, "title": item.title, "date": item.date.isoformat(), "category": item.category}
                               for item in context.events[:30]])
        references = {(kind, item["id"]) for field, kind in (("subjects", "subject"), ("tasks", "task"), ("sessions", "session"),
                                                             ("events", "event"), ("existingMilestones", "milestone"))
                      for item in payload[field]}
        for _ in range(state["requirements"]["correction_limit"] + 1):
            try:
                answer = await self.provider.generate(
                    "Separate recorded student facts from general advice. For a requested new study plan or roadmap, set route "
                    "and leave the actual plan to the dedicated workflow. Never claim execution or provide external citations.",
                    payload, AdvisorAnswer, state["usage"])
                if any((item.kind, item.id) not in references for item in answer.references):
                    raise ServiceError(502, "invalid_provider_response", "The provider returned unsupported student references.")
                break
            except ServiceError as failure:
                if self.settings.provider in {"gemini","groq"} or failure.code != "invalid_provider_response" or state["attempts"] >= state["requirements"]["correction_limit"]:
                    raise
                payload["verificationFeedback"] = "Use only references from the supplied records."
                state["attempts"] += 1
        return {"advisor": answer, "selected": state["selected"] if answer.route == "answer" else answer.route,
                "outcome": "clarification_required" if answer.route == "answer" and answer.clarifications else "valid",
                "clarifications": answer.clarifications, "attempts": state["attempts"]}

    @staticmethod
    async def verify_node(state: State):
        verification = await asyncio.to_thread(verify, state["request"], state["proposal"])
        correction = [f"{item.rule}: {item.correction or item.explanation}" for item in verification.violations]
        return {"verification": verification, "correction": correction,
                "outcome": state["outcome"] if verification.valid else "verification_failed"}

    @staticmethod
    async def repair_schedule(state: State):
        original=state["proposal"]
        failed={identifier for finding in state["verification"].violations for identifier in finding.records}
        keep=[change for change in original.changes if change.operation=="ADD" and change.session.id not in failed]
        omitted=[change.session for change in original.changes if change.operation=="ADD" and change not in keep]
        if not keep or len(keep)==len(original.changes):
            return {"proposal":None,"attempts":state["attempts"]+1}
        return {"proposal":original.model_copy(update={"changes":keep}),"attempts":state["attempts"]+1,"outcome":"partial",
                "unscheduled":[*state.get("unscheduled",[]),*(Unscheduled(source=item.source,remaining_minutes=item.planned_minutes) for item in omitted)],
                "warnings":[*state["warnings"],"The correction retained only candidate additions. Review any unresolved work."]}

    @staticmethod
    def after_advisor(state: State):
        return state["selected"] if state["selected"] in {"roadmap", "study_plan"} else "done"

    @staticmethod
    def after_generation(state: State):
        if state.get("proposal"):
            return "verify"
        return Workflows.after_verify(state)

    @staticmethod
    def after_verify(state: State):
        if (state["operation"] != "verify" and state["selected"] == "roadmap" and state["outcome"] == "verification_failed"
                and state["attempts"] < state["requirements"]["correction_limit"]):
            return "repair"
        proposal=state.get("proposal")
        if (state["operation"] != "verify" and state["outcome"] == "verification_failed" and state["attempts"] == 0
                and proposal and proposal.changes and not proposal.milestones and not proposal.retired_milestone_ids
                and state["requirements"]["correction_limit"]>0):
            return "repair_schedule"
        return "done"

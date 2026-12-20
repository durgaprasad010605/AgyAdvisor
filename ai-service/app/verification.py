"""Independent checks for proposed work. No LLM or solver calls."""

from collections import defaultdict
from calendar import monthrange
from datetime import date, timedelta
import re
from zoneinfo import ZoneInfo

from .journey import journey_context, retirement_candidates, transition_cancellations, transition_trigger
from .replanning import cancellation_targets, missed_work, move_targets, trigger_issues
from .dependencies import Dependencies, released_context
from .schemas import Context, Finding, Proposal, Request, Verification
from .scheduling import (
    ACTIVE_TASKS, DAY, MINUTE, WEEKDAYS, Commitment, commitments, dates, effective_horizon,
    hard_window_ok, local_instant, local_minute, preferred_window_ok, spent, subject_blocked, subject_restrictions, task_deadline, work_catalog,
)


def verify(request: Request, proposal: Proposal) -> Verification:
    violations: list[Finding] = []
    warnings: list[Finding] = []

    def issue(rule, explanation, records=(), correction=None):
        violations.append(Finding(rule=rule, explanation=explanation, records=list(records), correction=correction))

    if proposal.context_revision != request.context.revision:
        issue("stale_context", "The proposal was generated from another context revision.", correction="Generate from the latest context.")
    if proposal.type != "replan" and proposal.retired_milestone_ids:
        issue("career_retirement", "Only a career transition can retire future requirements.")
    if proposal.type == "roadmap":
        if proposal.changes or proposal.event_ids or not proposal.milestones:
            issue("roadmap_shape", "A roadmap requires milestones and cannot change existing sessions.")
        roadmap(request, proposal, issue, warnings)
    elif proposal.type == "replan" and (proposal.milestones or proposal.retired_milestone_ids):
        retired = set(proposal.retired_milestone_ids)
        required = {key for item in proposal.milestones for key in item.prerequisites}
        if (not transition_trigger(request) or len(retired) != len(proposal.retired_milestone_ids)
                or not retired <= retirement_candidates(request, required)):
            issue("career_transition", "A transition can retire only replaceable future requirements for the confirmed goal change.")
        cancelled = transition_cancellations(request, retired)
        cancellations = {change.source_session_id for change in proposal.changes if change.operation == "CANCEL"}
        if cancelled != cancellations or any(change.operation == "MOVE" for change in proposal.changes):
            issue("career_transition_sessions", "Cancel exactly the replaceable sessions attached to retired requirements.")
        projected = journey_context(request, [], retired)
        if proposal.milestones:
            roadmap(projected, proposal, issue, warnings, allow_retained=True)
        schedule(journey_context(request, proposal.milestones, retired), proposal, issue, warnings, transition=cancelled)
    elif proposal.type == "journey":
        if proposal.event_ids or not (proposal.milestones or proposal.changes):
            issue("journey_shape", "A journey requires milestones or study sessions.")
        if proposal.milestones:
            roadmap(request, proposal, issue, warnings)
        if proposal.changes:
            schedule(journey_context(request, proposal.milestones), proposal, issue, warnings)
    else:
        if proposal.milestones or not proposal.changes:
            issue("schedule_shape", "A schedule proposal requires session changes and cannot add milestones.")
        schedule(request, proposal, issue, warnings)
    return Verification(valid=not violations, violations=violations[:100], warnings=warnings[:100])


def career_target(request: Request, today: date) -> date | None:
    if request.parameters.target_date:
        return request.parameters.target_date
    career = request.context.student.career
    timeline = (career.timeline or "").strip().lower() if career else ""
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", timeline):
        try:
            return date.fromisoformat(timeline)
        except ValueError:
            return None
    match = re.fullmatch(r"(?:in |within )?(\d{1,3})\s+(days?|weeks?|months?|years?)", timeline)
    if not match:
        return None
    count, unit = int(match[1]), match[2].rstrip("s")
    if unit in {"day", "week"}:
        return today + timedelta(days=count if unit == "day" else count * 7)
    years, offset = divmod(today.month - 1 + count * (12 if unit == "year" else 1), 12)
    year, month = today.year + years, offset + 1
    return today.replace(year=year, month=month, day=min(today.day, monthrange(year, month)[1]))


def roadmap(request: Request, proposal: Proposal, issue, warnings: list[Finding], allow_retained=False):
    context = request.context
    zone = ZoneInfo(context.student.timezone)
    today = context.generated_at.astimezone(zone).date()
    latest = career_target(request, today) or today + timedelta(days=365)
    existing = {item.id: item for item in context.milestones}
    proposed = {item.id: item for item in proposal.milestones}
    position = {item.id: i for i, item in enumerate(proposal.milestones)}
    learned = {skill.name.casefold() for skill in (context.student.skills.items if context.student.skills else [])
               if skill.proficiency == "ADVANCED"}
    if len(proposed) != len(proposal.milestones) or proposed.keys() & existing.keys():
        issue("duplicate_milestone_id", "Use distinct proposal-local IDs.")
    titles = {item.title.casefold() for item in context.milestones}
    for item in proposal.milestones:
        label = item.title.casefold()
        if label in titles:
            issue("duplicate_milestone", "A milestone duplicates an existing or proposed title.", [item.id])
        titles.add(label)
        if not today <= item.earliest_date <= item.latest_date <= latest or (item.latest_date - today).days > 365:
            issue("roadmap_dates", "Milestone dates fall outside the roadmap horizon.", [item.id])
        if len(item.prerequisites) != len(set(item.prerequisites)):
            issue("duplicate_prerequisite", "A prerequisite is repeated.", [item.id])
        for required in item.prerequisites:
            if required in proposed:
                dependency = proposed[required]
                if position[required] >= position[item.id] or dependency.latest_date > item.earliest_date:
                    issue("prerequisite_order", "Complete prerequisites before starting the milestone.", [item.id, required])
            elif required not in existing or not (existing[required].status == "Completed"
                    or allow_retained and existing[required].origin == "advisor"):
                issue("invalid_prerequisite", "A prerequisite must be proposed or already completed.", [item.id, required])
        if any(skill.casefold() in learned for skill in item.skills):
            warnings.append(Finding(rule="advanced_skill", explanation="Review the justification for revisiting an advanced skill.",
                                    records=[item.id]))

    def has_cycle(node, visiting: set[str], visited: set[str]) -> bool:
        if node in visiting:
            return True
        if node in visited:
            return False
        visiting.add(node)
        cyclic = any(has_cycle(child, visiting, visited) for child in proposed[node].prerequisites if child in proposed)
        visiting.remove(node)
        visited.add(node)
        return cyclic

    visited: set[str] = set()
    if any(has_cycle(node, set(), visited) for node in proposed):
        issue("prerequisite_cycle", "Milestone prerequisites form a cycle.", correction="Remove the circular dependency.")
    availability = context.student.availability
    if not availability or not sum(availability.days.values()):
        issue("roadmap_availability", "No study capacity is available to support a dated roadmap.")
        return
    # Check cumulative capacity in every window bounded by release dates and deadlines.
    occupied = commitments(context)
    valid_items = [item for item in proposal.milestones if today <= item.earliest_date <= item.latest_date <= today + 365 * DAY]
    daily = {day: min(max(0, availability.days.get(WEEKDAYS[day.weekday()], 0) - spent(occupied, day, zone)),
                      availability.days.get(WEEKDAYS[day.weekday()], 0) * (100 - availability.academic_share) // 100)
             for day in dates(today, max((item.latest_date for item in valid_items), default=today))}
    for begin in {item.earliest_date for item in valid_items}:
        for end in {item.latest_date for item in valid_items if item.latest_date >= begin}:
            inside = [item for item in valid_items if begin <= item.earliest_date and item.latest_date <= end]
            if sum(item.estimated_minutes for item in inside) > sum(daily.get(day, 0) for day in dates(begin, end)):
                issue("roadmap_capacity", "Estimated milestone effort exceeds the career time available in the proposed windows.",
                      [item.id for item in inside], "Reduce scope or extend the target timeline.")
                return


def schedule(request: Request, proposal: Proposal, issue, warnings: list[Finding], transition=frozenset()):
    context, parameters = request.context, request.parameters
    zone = ZoneInfo(context.student.timezone)
    first, last = effective_horizon(context, parameters)
    student = context.student
    availability = student.availability
    original = {session.id: session for session in context.sessions}
    task_map = {task.id: task for task in context.tasks}
    subjects = {subject.id for subject in context.subjects}
    milestone_map = {milestone.id: milestone for milestone in context.milestones}
    graph=Dependencies(context)
    if graph.invalid:
        issue("dependency_graph","Resolve invalid prerequisite references and cycles before scheduling.")
    released=graph.release(request) if proposal.type=="replan" and not (proposal.milestones or proposal.retired_milestone_ids) else set()
    actual={c.source_session_id for c in proposal.changes if c.operation=="CANCEL"}
    if not released <= actual:
        issue("stale_dependency","Recalculate all downstream bookings affected by missed learning.")
    graph.verify_order(context,proposal,issue)
    work = {item.key: item for item in work_catalog(released_context(context,released))}
    targeted = set()
    cancellable = set()
    if proposal.type == "replan":
        known_events = {event.id for event in trigger_issues(request)}
        if not proposal.event_ids or set(proposal.event_ids) != set(parameters.event_ids) or not set(proposal.event_ids) <= known_events:
            issue("replan_events", "Replanning requires valid unresolved triggering events.")
        targeted = move_targets(request)
        cancellable = transition if proposal.milestones or proposal.retired_milestone_ids else cancellation_targets(request) | released
        work.update({item.key: item for item in missed_work(request)})
    elif proposal.event_ids:
        issue("unexpected_events", "A daily study plan cannot declare replanning events.")
    locked = set(parameters.locked_session_ids)
    if locked - original.keys():
        issue("unknown_locked_session", "A locked session identifier is absent from the context.")
    affected: set[str] = set()
    schedule_ids: set[str] = set()
    replacements: set[str] = set()
    initial = {item.id: item for item in commitments(context)}
    new_minutes: dict[str, int] = defaultdict(int)
    subject_days: set[tuple[str, date]] = set()
    blocks = defaultdict(list)
    slices = defaultdict(list)
    subject_requirements = {subject.id: subject.requirement for subject in context.subjects if subject.requirement}
    new_by_day: dict[object, int] = defaultdict(int)
    new_intervals: list[Commitment] = []
    restrictions = subject_restrictions(context)
    for change in proposal.changes:
        session = change.session
        if change.operation != "ADD":
            key = change.source_session_id
            previous = original.get(key)
            permitted = cancellable if change.operation == "CANCEL" else targeted
            if (proposal.type != "replan" or key not in permitted or not previous or key in locked or key in affected
                    or previous.complete or previous.status != "Scheduled"):
                issue("protected_session", "Only an affected, unlocked future session can change.", [key])
                continue
            if change.operation == "CANCEL":
                affected.add(key)
                replacements.add(key)
                continue
            if (session.source.kind, session.source.id, session.subject_id, session.task_id, session.milestone_id,
                    session.planned_minutes, session.category) != (
                    "session", key, previous.subject_id or None, previous.task_id or None, previous.milestone_id or None,
                    int((initial[key].end - initial[key].start) / MINUTE), previous.category):
                issue("changed_session_work", "A move must preserve linked work, category and duration.", [key])
                continue
            if session.starts_at == initial[key].start and session.ends_at == initial[key].end:
                issue("unnecessary_change", "The move leaves the session unchanged.", [key])
                continue
            requirement = subject_requirements.get(session.subject_id)
            if requirement and not session.task_id and not session.milestone_id:
                exams = [event.date - DAY for event in context.events if event.category == "Exam"
                         and event.subject_id == session.subject_id and event.date >= first]
                deadline = min([requirement.target, *exams])
                day_key = (session.subject_id, session.date)
                competing = any(item.id != key and item.date == session.date and item.subject_id == session.subject_id
                                and not item.task_id and not item.milestone_id and item.status not in {"Missed","Cancelled","Deferred","Needs revision"}
                                for item in context.sessions)
                if (session.date > deadline or (requirement.earliest and session.date < requirement.earliest)
                        or day_key in subject_days or competing):
                    issue("subject_day", "Move the subject session to a distinct day within its study dates.", [session.id])
                subject_days.add(day_key)
            affected.add(key)
            replacements.add(key)
        else:
            key = f"{session.source.kind}:{session.source.id}"
            item = work.get(key)
            if item is None or (session.subject_id, session.task_id, session.milestone_id, session.category) != (
                    item.subject_id, item.task_id, item.milestone_id, item.category):
                issue("invalid_work_source", "Link the session to eligible work from this context.", [session.id, session.source.id])
            else:
                if item.earliest and session.date < item.earliest:
                    issue("source_earliest", "Work starts before its earliest study date.", [session.id])
                if item.block_minutes:
                    day = (item.subject_id, session.date)
                    if day in subject_days or session.date in item.occupied_days:
                        issue("subject_day", "Use a distinct study day.", [session.id])
                    blocks[day].append((item,session))
                if item.activity_ids:
                    slices[key].append(session)
                elif session.activity_id:
                    issue("unknown_activity","Review the activity reference.",[session.id])
                new_minutes[key] += session.planned_minutes
                if new_minutes[key] > item.minutes:
                    issue("work_effort_exceeded", "The plan exceeds the remaining effort for the source item.", [session.id, item.reference.id])
                if item.deadline and session.ends_at > item.deadline:
                    issue("source_deadline", "The session ends after the source deadline.", [session.id, item.reference.id])
        if session.id in schedule_ids:
            issue("duplicate_session_id", "Proposed session IDs must be unique.", [session.id])
        schedule_ids.add(session.id)
        if session.subject_id and session.subject_id not in subjects:
            issue("unknown_subject", "The linked subject is absent from the context.", [session.id])
        if session.task_id:
            task = task_map.get(session.task_id)
            if not task or task.status not in ACTIVE_TASKS:
                issue("inactive_task", "The task is missing, completed or cancelled.", [session.id, session.task_id])
            elif task.date:
                deadline = task_deadline(task.date, task.time, zone)
                if deadline is None or session.ends_at > deadline:
                    issue("task_deadline", "The session cannot exceed or use an ambiguous task deadline.", [session.id, session.task_id])
        if session.milestone_id:
            milestone = milestone_map.get(session.milestone_id)
            if milestone and any(not milestone_map.get(key) or milestone_map[key].status != "Completed" for key in milestone.prerequisites):
                issue("career_prerequisites", "Confirm completion of prerequisite milestones before scheduling this activity.", [milestone.id])
            if milestone and milestone.earliest and session.date < milestone.earliest:
                issue("career_earliest", "The learning activity starts before its milestone window.", [milestone.id])
            if not milestone or milestone.status in {"Completed", "Blocked"}:
                issue("inactive_milestone", "The milestone is missing, completed or blocked.", [session.id, session.milestone_id])
            elif milestone.date:
                deadline = task_deadline(milestone.date, None, zone)
                if deadline is None or session.ends_at > deadline:
                    issue("milestone_deadline", "The milestone session exceeds its deadline.", [session.id, milestone.id])
        start, end = session.starts_at, session.ends_at
        local_start, local_end = start.astimezone(zone), end.astimezone(zone)
        if not first <= session.date <= last or start < context.generated_at:
            issue("outside_horizon", "Schedule in the requested future horizon.", [session.id])
        minutes = local_minute(start, zone)
        overnight = local_end.date() == local_start.date() + DAY and local_end.hour == local_end.minute == 0
        end_minutes = 1440 if overnight else local_minute(end, zone)
        if (local_start.date() != session.date or (local_end.date() != session.date and not overnight)
                or start.second or start.microsecond or end.second or end.microsecond
                or start.utcoffset() != local_start.utcoffset() or end.utcoffset() != local_end.utcoffset()
                or local_instant(session.date, minutes, zone) != start
                or local_instant(session.date, end_minutes, zone) != end
                or end - start != session.planned_minutes * MINUTE or end_minutes - minutes != session.planned_minutes):
            issue("invalid_interval", "Use an unambiguous local interval with correct timezone offsets and duration.", [session.id])
        if not availability or not availability.days.get(WEEKDAYS[session.date.weekday()]):
            issue("unavailable_day", "No study availability is recorded for this day.", [session.id])
        if (not hard_window_ok(parameters, context, session.date, minutes, end_minutes)
                or subject_blocked(restrictions,session.subject_id,session.date,minutes,end_minutes)):
            issue("unavailable_window", "The session crosses an unavailable period.", [session.id])
        elif not preferred_window_ok(context, session.date, minutes, end_minutes):
            warnings.append(Finding(rule="preferred_window", explanation="Some work is outside a preferred study window.",
                                    records=[session.id]))
        new_intervals.append(Commitment(session.id, start, end, True))
        new_by_day[session.date] += session.planned_minutes
    for day,parts in blocks.items():
        item=parts[0][0]
        if (day in subject_days or any(other.key!=item.key for other,_ in parts)
                or sum(part.planned_minutes for _,part in parts)!=item.block_minutes):
            issue("subject_day","Keep the required topic minutes together on a distinct day.",[item.subject_id])
    for key,parts in slices.items():
        item=work[key]
        position=0
        for part in sorted(parts,key=lambda p:p.starts_at):
            offset=0
            for activity,title,length in zip(item.activity_ids,item.activities,item.lesson_minutes):
                offset+=length
                if position<offset:
                    if part.activity_id!=activity or part.title!=title or position+part.planned_minutes>offset:
                        issue("activity_order","Review topic order, remaining effort and references.",[part.id])
                    break
            position+=part.planned_minutes
    occupied = [row for key, row in initial.items() if key not in replacements]
    for index, row in enumerate(new_intervals):
        for other in occupied + new_intervals[:index]:
            if row.start < other.end and row.end > other.start:
                issue("overlap", "The proposed session overlaps a commitment.", [row.id, other.id])
            elif availability and availability.break_minutes and other.study:
                gap = max(row.start - other.end, other.start - row.end)
                if timedelta(0) <= gap < availability.break_minutes * MINUTE:
                    warnings.append(Finding(rule="preferred_break", explanation="The gap is shorter than the preferred break.",
                                            records=[row.id, other.id]))
    for day, proposed_minutes in new_by_day.items():
        limit = availability.days.get(WEEKDAYS[day.weekday()], 0) if availability else 0
        if proposed_minutes + spent(occupied, day, zone) > limit:
            issue("daily_limit", f"Study time on {day.isoformat()} exceeds the configured daily limit.", correction="Shorten or move the session.")

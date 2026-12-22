"""Resolve only records linked to a supplied planning event."""

from zoneinfo import ZoneInfo

from .schemas import Change, ProposedSession, Reference, Request
from .scheduling import (
    ACTIVE_TASKS, DAY, MINUTE, WEEKDAYS, Commitment, Work, commitments, dates, effective_horizon,
    hard_window_ok, local_instant, preferred_window_ok, spent, subject_blocked, subject_restrictions, task_deadline,
)


def trigger_issues(request: Request):
    ids = set(request.parameters.event_ids)
    return [issue for issue in request.context.open_issues if issue.id in ids and not issue.resolved_at]


def missed_work(request: Request) -> list[Work]:
    context = request.context
    sessions = {session.id: session for session in context.sessions}
    result = {}
    for issue in trigger_issues(request):
        if issue.kind not in {"MISSED_SESSION", "SESSION_CANCELLED", "PARTIAL_SESSION"}:
            continue
        session = sessions.get(issue.session_id)
        if (not session or (session.status not in {"Missed", "Cancelled", "Needs revision", "Deferred"} and issue.kind != "PARTIAL_SESSION") or session.task_id
                or session.milestone_id or session.category == "Break"):
            # Linked work is already accounted for by its task or milestone.
            continue
        if any(subject.id == session.subject_id and subject.requirement for subject in context.subjects):
            continue
        remaining = (session.planned_minutes or session.end - session.start) - (session.actual_minutes or 0)
        if remaining <= 0:
            continue
        result[session.id] = Work(Reference(kind="session", id=session.id), session.title,
                                  remaining, session.priority,
                                  session.category if session.category in {"Academic", "Assignment", "Examination", "Career", "Revision", "Project", "Other"} else "Other",
                                  subject_id=session.subject_id if any(s.id == session.subject_id for s in context.subjects) else None)
    return list(result.values())


def move_targets(request: Request) -> set[str]:
    context, options = request.context, request.parameters
    zone = ZoneInfo(context.student.timezone)
    availability = context.student.availability
    first, last = effective_horizon(context, options)
    occupied = {item.id: item for item in commitments(context)}
    tasks = {task.id: task for task in context.tasks}
    results = set()
    restrictions = subject_restrictions(context)
    for issue in trigger_issues(request):
        for session in context.sessions:
            slot = occupied.get(session.id)
            if (not slot or slot.start < context.generated_at or not first <= session.date <= last
                    or session.status != "Scheduled" or session.complete or session.id in options.locked_session_ids):
                continue
            if session.category == "Career" and any(e.category == "Exam" and e.date == session.date for e in context.events):
                results.add(session.id)
            if issue.kind == "DEADLINE_CHANGED" and issue.task_id and session.task_id == issue.task_id:
                task = tasks.get(issue.task_id)
                if task and task.status in ACTIVE_TASKS and task.date:
                    deadline = task_deadline(task.date, task.time, zone)
                    if deadline and slot.end > deadline:
                        results.add(session.id)
            if issue.kind == "AVAILABILITY_CHANGED" and availability:
                limit = availability.days.get(WEEKDAYS[session.date.weekday()], 0)
                if (not limit or not hard_window_ok(options, context, session.date, session.start, session.end)
                        or spent(list(occupied.values()), session.date, zone) > limit):
                    results.add(session.id)
            if issue.kind in {"COMMITMENT_ADDED","SUBJECT_REQUIREMENTS"} and session.subject_id and not session.task_id and not session.milestone_id:
                changed_exam = next((item for item in context.events if item.id == issue.details.after and item.category == "Exam"), None)
                subject = next((item for item in context.subjects if item.id == session.subject_id and item.requirement), None)
                if subject and ((changed_exam and changed_exam.subject_id == subject.id and session.date >= changed_exam.date)
                                or issue.kind == "SUBJECT_REQUIREMENTS" and issue.details.after == subject.id and
                                (session.date > subject.requirement.target
                                 or subject.requirement.earliest and session.date < subject.requirement.earliest)):
                    results.add(session.id)
            if issue.kind == "COMMITMENT_ADDED":
                if subject_blocked(restrictions,session.subject_id,session.date,session.start,session.end):
                    results.add(session.id)
                if any(not other.study and other.id == issue.details.after and slot.start < other.end and slot.end > other.start
                       for other in occupied.values()):
                    results.add(session.id)
            if issue.kind == "SESSION_RESCHEDULED" and issue.session_id == session.id:
                if any(other.id != slot.id and slot.start < other.end and slot.end > other.start
                       for other in occupied.values()):
                    results.add(session.id)
    return results


def cancellation_targets(request: Request) -> set[str]:
    context, options = request.context, request.parameters
    first, last = effective_horizon(context, options)
    closed = {task.id for task in context.tasks if task.status not in ACTIVE_TASKS}
    linked = {event.task_id for event in trigger_issues(request)
              if event.kind in {"DEADLINE_CHANGED", "URGENT_TASK", "OVERDUE_TASK"}}
    eligible = closed & linked
    if not eligible:
        return set()
    active = {slot.id for slot in commitments(context) if slot.start >= context.generated_at}
    return {item.id for item in context.sessions
            if item.task_id in eligible and item.id in active and first <= item.date <= last
            and item.status == "Scheduled" and not item.complete and item.id not in options.locked_session_ids}


def minimal_moves(request: Request, occupied: list[Commitment]) -> tuple[list[Change], list[Commitment], list[str]]:
    context, options = request.context, request.parameters
    availability = context.student.availability
    if not availability:
        return [], occupied, []
    zone = ZoneInfo(context.student.timezone)
    first, last = effective_horizon(context, options)
    targets = move_targets(request)
    exams = {e.date for e in context.events if e.category == "Exam"}
    restrictions = subject_restrictions(context)
    # A future block linked to closed work can be released. This remains a proposal.
    cancellations = sorted(cancellation_targets(request))[:5]
    explanation = "This future session is linked to a task that is already completed or cancelled."
    changes = [Change(operation="CANCEL", source_session_id=identifier, explanation=explanation) for identifier in cancellations]
    occupied = [slot for slot in occupied if slot.id not in cancellations]
    warnings = []
    tasks = {task.id: task for task in context.tasks}
    milestones = {item.id: item for item in context.milestones}
    for session in sorted(context.sessions, key=lambda item: (item.date, item.start, item.id)):
        if session.id not in targets:
            continue
        if len(changes) >= 5:
            warnings.append("This run limits changes to five existing sessions. Review the remaining disruptions.")
            break
        original = next(item for item in occupied if item.id == session.id)
        other = [item for item in occupied if item.id != session.id]
        duration = int((original.end - original.start) / MINUTE)
        task = tasks.get(session.task_id)
        milestone = milestones.get(session.milestone_id)
        deadline = task_deadline(task.date, task.time, zone) if task and task.date else (
            task_deadline(milestone.date, None, zone) if milestone and milestone.date else None)
        subject = next((s for s in context.subjects if s.id == session.subject_id and s.requirement), None)
        if subject and not session.task_id and not session.milestone_id:
            exam = min((e.date - DAY for e in context.events if e.category == "Exam" and e.subject_id == subject.id),
                       default=subject.requirement.target)
            deadline = task_deadline(min(exam, subject.requirement.target), None, zone)
        candidates = []
        for day in dates(first, last):
            if subject and not session.task_id and not session.milestone_id:
                if subject.requirement.earliest and day < subject.requirement.earliest:
                    continue
                if any(other.id != session.id and other.subject_id == subject.id and not other.task_id
                       and not other.milestone_id and other.date == day and other.status not in {"Missed","Cancelled"}
                       for other in context.sessions):
                    continue
            if availability.days.get(WEEKDAYS[day.weekday()], 0) - spent(other, day, zone) < duration:
                continue
            if session.category == "Career" and (day in exams or session.date in exams and day <= session.date):
                continue
            starts = set(range(0, 1441 - duration, 15))
            for window in (availability.windows or {}).get(WEEKDAYS[day.weekday()], []):
                starts.update((window.start, window.end - duration))
            for minute in sorted(starts):
                end_minute = minute + duration
                if (not hard_window_ok(options, context, day, minute, end_minute)
                        or subject_blocked(restrictions,session.subject_id,day,minute,end_minute)):
                    continue
                start, end = local_instant(day, minute, zone), local_instant(day, end_minute, zone)
                if (start is None or end is None or start == original.start or start < context.generated_at
                        or end - start != duration * MINUTE or (deadline and end > deadline)
                        or any(start < item.end and end > item.start for item in other)):
                    continue
                distance = abs((start - original.start).total_seconds())
                candidates.append((not preferred_window_ok(context, day, minute, end_minute), distance, day, start, end))
        if not candidates:
            warnings.append(f"Session {session.id} has no feasible replacement in the requested horizon.")
            continue
        _, _, day, start, end = min(candidates)
        reason = "Keep exam day free for academics" if session.category == "Career" and session.date in exams else "Fit your updated availability and deadlines"
        explanation = f"{reason}. Move {duration} min from {session.date} to {day}."
        if session.category not in {"Academic", "Assignment", "Examination", "Career", "Revision", "Project", "Other"}:
            warnings.append(f"Session {session.id} requires manual review.")
            continue
        proposed = ProposedSession(id=f"move-{len(changes) + 1}", title=session.title, date=day,
                                   starts_at=start.astimezone(zone), ends_at=end.astimezone(zone), planned_minutes=duration,
                                   category=session.category, priority=session.priority, task_id=session.task_id or None,
                                   subject_id=session.subject_id or None, milestone_id=session.milestone_id or None,
                                   source=Reference(kind="session", id=session.id), objective=session.title,
                                   explanation=explanation)
        changes.append(Change(operation="MOVE", session=proposed, source_session_id=session.id, explanation=explanation))
        occupied = other + [Commitment(session.id, start, end, True)]
    return changes, occupied, warnings

"""Student-local time handling, sourced work and bounded CP-SAT allocation."""

import logging
from time import monotonic
from .llm import ServiceError
from collections import defaultdict
from itertools import accumulate
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from ortools.sat.python import cp_model

from .schemas import Change, Context, Parameters, ProposedSession, Reference, Unscheduled

DAY = timedelta(days=1)
MINUTE = timedelta(minutes=1)
ACTIVE_TASKS = {"To do", "In progress"}
INACTIVE_SESSIONS = {"Missed", "Cancelled", "Deferred", "Needs revision"}
PRIORITIES = {"Low": 1, "Normal": 2, "High": 3}
WEEKDAYS = ("MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY")


def local_instant(day: date, minute: int, zone: ZoneInfo) -> datetime | None:
    """Return UTC for an unambiguous local minute, including the following midnight."""
    naive = datetime.combine(day, time.min) + minute * MINUTE
    candidates = {naive.replace(tzinfo=zone, fold=fold).astimezone(UTC) for fold in (0, 1)}
    valid = {value for value in candidates if value.astimezone(zone).replace(tzinfo=None) == naive}
    return next(iter(valid)) if len(valid) == 1 else None


def local_minute(value: datetime, zone: ZoneInfo) -> int:
    time_value = value.astimezone(zone)
    return time_value.hour * 60 + time_value.minute


def effective_horizon(context: Context, parameters: Parameters) -> tuple[date, date]:
    today = context.generated_at.astimezone(ZoneInfo(context.student.timezone)).date()
    start = parameters.start_date or today
    return start, parameters.end_date or start


def dates(first: date, last: date):
    for index in range((last - first).days + 1):
        yield first + index * DAY


def task_deadline(day: date, local_time: time | None, zone: ZoneInfo) -> datetime | None:
    if not local_time:
        return local_instant(day, 1440, zone)
    return local_instant(day, local_time.hour * 60 + local_time.minute, zone)


@dataclass(frozen=True)
class Work:
    reference: Reference
    title: str
    minutes: int
    priority: str
    category: str
    deadline: datetime | None = None
    subject_id: str | None = None
    task_id: str | None = None
    milestone_id: str | None = None
    block_minutes: int | None = None
    day_count: int = 0
    earliest: date | None = None
    preferred_days: tuple[str, ...] = ()
    occupied_days: frozenset[date] = frozenset()
    activities: tuple[str, ...] = ()
    progress_minutes: int = 0
    lesson_minutes: tuple[int, ...] = ()
    activity_ids: tuple[str | None, ...] = ()

    @property
    def key(self) -> str:
        return f"{self.reference.kind}:{self.reference.id}"


@dataclass(frozen=True)
class Commitment:
    id: str
    start: datetime
    end: datetime
    study: bool


def is_subject_restriction(event):
    return event.category == "Other" and event.description == "Subject study restriction" and bool(event.subject_id)


def subject_restrictions(context):
    windows = defaultdict(list)
    for event in context.events:
        if not is_subject_restriction(event) or event.start is None:
            continue
        windows[event.subject_id,event.date].append((event.start,1440 if event.ends_next_day or event.end is None else event.end))
        if event.ends_next_day and event.end:
            windows[event.subject_id,event.date + DAY].append((0,event.end))
    return windows


def subject_blocked(windows, subject_id, day, start, end):
    return any(start < limit and end > begin for begin,limit in windows.get((subject_id,day),()))


def commitments(context: Context, exclude: set[str] = frozenset()) -> list[Commitment]:
    zone = ZoneInfo(context.student.timezone)
    occupied = []
    for session in context.sessions:
        if session.id in exclude or (session.status in INACTIVE_SESSIONS and not session.complete):
            continue
        start = local_instant(session.date, session.start, zone)
        end = start + session.planned_minutes * MINUTE if start and session.planned_minutes else local_instant(session.date, session.end, zone)
        if start is None or end is None or end <= start:
            start = datetime.combine(session.date, time.min, zone).astimezone(UTC)
            end = datetime.combine(session.date + DAY, time.min, zone).astimezone(UTC)
        occupied.append(Commitment(session.id, start, end, session.category != "Break"))
    for event in context.events:
        if event.category == "Deadline" or is_subject_restriction(event):
            continue
        if event.start is None and event.category not in {"Exam", "Unavailable"}:
            continue
        start = local_instant(event.date, event.start or 0, zone)
        if event.end is not None:
            end = local_instant(event.date + DAY if event.ends_next_day else event.date, event.end, zone)
        else:
            # A start-only calendar event has no reliable end. Reserve the remaining day.
            end = local_instant(event.date, 1440, zone)
        if start is None or end is None or end <= start:
            start = datetime.combine(event.date, time.min, zone).astimezone(UTC)
            end = datetime.combine(event.date + (2 * DAY if event.ends_next_day else DAY), time.min, zone).astimezone(UTC)
        occupied.append(Commitment(event.id, start, end, False))
    return occupied


def spent(occupied: list[Commitment], day: date, zone: ZoneInfo) -> int:
    start = datetime.combine(day, time.min, zone).astimezone(UTC)
    end = datetime.combine(day + DAY, time.min, zone).astimezone(UTC)
    return sum(max(0, int((min(end, item.end) - max(start, item.start)) / MINUTE))
               for item in occupied if item.study)


def work_catalog(context: Context) -> list[Work]:
    zone = ZoneInfo(context.student.timezone)
    preference = context.student.availability
    standard = preference.session_minutes if preference else 30
    subjects = {subject.id for subject in context.subjects}
    milestones = {item.id for item in context.milestones}
    assigned: dict[tuple[str, str], int] = {}
    attributed: dict[str, int] = defaultdict(int)
    credits = defaultdict(int)
    for session in context.sessions:
        if session.status in INACTIVE_SESSIONS:
            continue
        # Completed work only reduces effort by recorded actual time.
        length = (session.actual_minutes or 0) if session.complete or session.status == "Completed" else (
            session.planned_minutes or session.end - session.start)
        if session.planning_source:
            attributed[session.planning_source] += length
        if session.task_id:
            key = ("task", session.task_id)
        elif session.milestone_id:
            key = ("milestone", session.milestone_id)
            activity = (session.planning_source or "").partition("#")[2]
            credits[session.milestone_id, activity or session.notes or session.title] += length
        else:
            continue
        assigned[key] = assigned.get(key, 0) + length
    work = [
        Work(Reference(kind="task", id=task.id), task.title,
             max(0, (task.effort or standard) - assigned.get(("task", task.id), 0)), task.priority,
             {"Career": "Career", "Assignment": "Assignment", "Examination": "Examination",
              "Revision": "Revision", "Project": "Project"}.get(task.category, "Academic"),
             task_deadline(task.date, task.time, zone) if task.date else None,
             task.subject_id if task.subject_id in subjects else None, task.id,
             task.milestone_id if task.milestone_id in milestones else None)
        for task in context.tasks if task.status in ACTIVE_TASKS
    ]
    done = {item.id for item in context.milestones if item.status == "Completed"}
    # Follow explicit retained dependencies after a change of career direction.
    by_id = {m.id: m for m in context.milestones}
    active = {m.id for m in context.milestones if m.matches_career(context.student.career)}
    pending = list(active)
    while pending:
        for key in by_id[pending.pop()].prerequisites:
            if key in by_id and key not in active:
                active.add(key)
                pending.append(key)
    def remaining_lessons(item):
        if not item.practice:
            return ()
        # Legacy practice lists have no estimates. Divide their recorded milestone budget.
        durations = [x.minutes for x in item.lessons]
        if not durations:
            n = len(item.practice)
            durations = [(i+1)*item.effort//n - i*item.effort//n for i in range(n)]
        remaining = []
        for i,(minutes,title) in enumerate(zip(durations,item.practice)):
            identifier = item.lessons[i].activity_id if item.lessons else None
            prior = credits[item.id,title]
            if identifier and identifier!=title:
                prior += credits[item.id,identifier]
            remaining.append(max(0,minutes-prior))
        return tuple(remaining)

    work.extend(
        Work(Reference(kind="milestone", id=item.id), item.title,
             sum(remaining_lessons(item)) if item.lessons else max(0, (item.effort or standard) - assigned.get(("milestone", item.id), 0)), "Normal", "Career",
             task_deadline(item.date, None, zone) if item.date else None, milestone_id=item.id, earliest=item.earliest,
             activities=tuple(item.practice), lesson_minutes=remaining_lessons(item),
             activity_ids=tuple(l.activity_id for l in item.lessons),
             progress_minutes=assigned.get(("milestone", item.id), 0))
        for item in context.milestones
        if item.status not in {"Completed", "Blocked"} and item.id in active
        and set(item.prerequisites) <= done
    )
    work.extend(subject_workload(context)[0])
    work.extend(
        Work(Reference(kind="topic", id=topic.id), topic.title, max(0, (topic.details.minutes if topic.details else 30)-attributed[f"topic:{topic.id}"]), subject.priority, "Revision", subject_id=subject.id)
        for subject in context.subjects if not subject.requirement for unit in subject.units for topic in unit.topics if not topic.complete
    )
    work.extend(
        Work(Reference(kind="event", id=event.id), "Prepare for " + event.title[:145], max(0, standard-attributed[f"event:{event.id}"]), "High", "Examination",
             local_instant(event.date, event.start or 0, zone),
             event.subject_id if event.subject_id in subjects else None)
        for event in context.events if event.category == "Exam" and not any(s.id == event.subject_id and s.requirement and s.requirement.includes_exams for s in context.subjects) and event.date >= context.generated_at.astimezone(zone).date()
    )
    return [item for item in work if item.minutes]


def subject_workload(context: Context):
    zone = ZoneInfo(context.student.timezone)
    work = []
    reports = []
    for subject in context.subjects:
        requirement = subject.requirement
        if not requirement:
            continue
        today = context.generated_at.astimezone(zone).date()
        exam_dates = [event.date for event in context.events
                      if event.category == "Exam" and event.subject_id == subject.id and event.date >= today]
        deadline = task_deadline(requirement.target, None, zone)
        for exam in exam_dates:
            deadline = min(deadline, local_instant(exam, 0, zone) or deadline)
        start_index = len(work)
        topic_credit = defaultdict(int)
        counts = {}
        future = {}
        pending_recovery = defaultdict(int)
        occupied_days = set()
        for session in context.sessions:
            if (session.subject_id != subject.id or session.task_id or session.milestone_id
                    or session.category not in {"Academic", "Revision"} or session.status in INACTIVE_SESSIONS
                    or (requirement.earliest and session.date < requirement.earliest)):
                continue
            if session.status != "Completed" and session.date < context.generated_at.astimezone(zone).date():
                continue
            length = session.actual_minutes if session.status == "Completed" else session.planned_minutes or session.end - session.start
            if session.status != "Completed":
                end = local_instant(session.date, session.end, zone)
                if end and end > deadline:
                    continue
            if session.planning_source and "#" in session.planning_source:
                topic_credit[session.planning_source.split("#",1)[1]] += length or 0
            occupied_days.add(session.date)
            prefix = f"subject:{subject.id}:makeup:"
            credit_day = session.date
            if session.planning_source and session.planning_source.startswith(prefix):
                try:
                    credit_day = date.fromisoformat(session.planning_source[len(prefix):].split("#",1)[0])
                except ValueError:
                    pass
                if session.status != "Completed":
                    pending_recovery[credit_day] += length or 0
                    continue
            bucket = counts if session.status == "Completed" else future
            bucket[credit_day] = bucket.get(credit_day, 0) + (length or 0)
        inventory = [[t.id, t.title, max(0,(t.details.minutes if t.details else 30)-topic_credit[t.id])]
                     for u in subject.units for t in u.topics if not t.complete]
        def assign_topics(budget):
            names, times, keys = [], [], []
            for entry in inventory:
                amount=min(budget,entry[2])
                if amount:
                    names.append(entry[1])
                    times.append(amount)
                    keys.append(entry[0])
                    budget-=amount
                    entry[2]-=amount
            if budget and subject.units:
                focus=next((t.title for u in subject.units for t in u.topics if not t.complete),subject.title)
                names.append(("Revision: "+focus)[:160])
                times.append(budget)
                keys.append(None)
            return dict(activities=tuple(names),lesson_minutes=tuple(times),activity_ids=tuple(keys))
        full_days = sum(minutes >= requirement.minutes for minutes in counts.values())
        missing_days = max(0, requirement.days - requirement.prepared_days - full_days)
        partial_days = sorted(((day, minutes) for day, minutes in counts.items() if 0 < minutes < requirement.minutes),
                              key=lambda entry: (-entry[1], entry[0]))[:missing_days]
        for credit_day, minutes in partial_days:
            duration = requirement.minutes - minutes - pending_recovery[credit_day] - future.get(credit_day,0)
            if duration <= 0:
                continue
            work.append(Work(Reference(kind="subject", id=f"{subject.id}:makeup:{credit_day.isoformat()}"), subject.title, duration,
                             subject.priority, "Academic", deadline, subject_id=subject.id, block_minutes=duration,
                             day_count=1, **assign_topics(duration), earliest=requirement.earliest, preferred_days=tuple(requirement.preferred_days),
                             occupied_days=frozenset(occupied_days)))
        regular_days = max(0, missing_days - len(partial_days) - sum(m >= requirement.minutes and not counts.get(day) for day,m in future.items()))
        if regular_days:
            work.append(Work(Reference(kind="subject", id=subject.id), subject.title, regular_days * requirement.minutes,
                             subject.priority, "Academic", deadline, subject_id=subject.id, block_minutes=requirement.minutes,
                             day_count=regular_days, **assign_topics(regular_days * requirement.minutes), earliest=requirement.earliest, preferred_days=tuple(requirement.preferred_days),
                             occupied_days=frozenset(occupied_days)))
        total = requirement.days * requirement.minutes
        completed = min(total, (requirement.prepared_days + full_days) * requirement.minutes + sum(m for _, m in partial_days))
        unallocated = sum(item.minutes for item in work[start_index:])
        reports.append({"subjectId": subject.id, "title": subject.title, "requiredDays": requirement.days,
                        "completedDays": min(requirement.days, requirement.prepared_days + full_days),
                        "scheduledMinutes": max(0, total - completed - unallocated),
                        "minutesPerDay": requirement.minutes, "totalMinutes": requirement.days * requirement.minutes,
                        "completedMinutes": completed,
                        "remainingUnallocatedMinutes": unallocated,
                        "uncoveredTopics": [name for _,name,minutes in inventory if minutes],
                        "shortfallMinutes": sum(minutes for _,_,minutes in inventory),
                        "remainingUnallocatedDays": sum(item.day_count for item in work[start_index:]),
                        "target": requirement.target.isoformat(), "nextExam": min(exam_dates).isoformat() if exam_dates else None,
                        "priority": subject.priority})
    return work, reports


def hard_window_ok(parameters: Parameters, context: Context, day: date, start: int, end: int) -> bool:
    if any(start < window.end and end > window.start for window in parameters.unavailable.get(day, [])):
        return False
    availability = context.student.availability
    preferred = (availability.windows or {}).get(WEEKDAYS[day.weekday()], []) if availability else []
    if preferred:
        return any(start >= w.start and end <= w.end for w in preferred)
    return start >= 360


def preferred_window_ok(context: Context, day: date, start: int, end: int) -> bool:
    availability = context.student.availability
    preferred = (availability.windows or {}).get(WEEKDAYS[day.weekday()], []) if availability else []
    if preferred:
        return any(start >= w.start and end <= w.end for w in preferred)
    bands = {"MORNING": (360, 720), "AFTERNOON": (720, 1080), "EVENING": (1080, 1440)}
    begin, finish = bands.get(availability.preferred_time if availability else "", (1080, 1260))
    return start >= begin and end <= finish


@dataclass
class Option:
    item: Work
    day: date
    start: datetime
    end: datetime
    duration: int
    selected: cp_model.IntVar


def allocate(context: Context, parameters: Parameters, work: list[Work], ranking: list[str],
             occupied: list[Commitment]) -> tuple[list[Change], list[Unscheduled], list[str]]:
    availability = context.student.availability
    first, last = effective_horizon(context, parameters)
    zone = ZoneInfo(context.student.timezone)
    model = cp_model.CpModel()
    options: list[Option] = []
    restrictions = subject_restrictions(context)
    costs = []
    by_work: dict[str, list[Option]] = {}
    by_day: dict[date, list[Option]] = {}
    subject_days: dict[tuple[str, date], list[Option]] = {}
    positions = {key: index for index, key in enumerate(ranking)}
    candidates = sorted(work, key=lambda item: (
        item.category == "Career", item.deadline or datetime.max.replace(tzinfo=UTC), -PRIORITIES[item.priority],
        positions.get(item.key, 100), item.key))
    exams = {event.date for event in context.events if event.category == "Exam"}
    eligible = candidates[:18]
    desired = availability.session_minutes if availability else 30
    for day in dates(first, last):
        limit = (availability.days.get(WEEKDAYS[day.weekday()], 0) if availability else 0) - spent(occupied, day, zone)
        if limit <= 0:
            continue
        existing = [item for item in occupied if item.start.astimezone(zone).date() <= day <= item.end.astimezone(zone).date()]
        intervals = []
        for item in eligible:
            if item.category == "Career" and day in exams:
                continue
            if (day in item.occupied_days or item.earliest and day < item.earliest
                    or item.deadline and item.deadline <= datetime.combine(day, time.min, zone)):
                continue
            if item.block_minutes and item.block_minutes > limit:
                continue
            max_length = min(desired, item.minutes, limit)
            sizes = {max_length, min(15, max_length)}
            # A partial check-in may leave a non-grid remainder across several slots.
            if item.minutes % max_length:
                sizes.add(item.minutes % max_length)
            if max_length > 30:
                sizes.add(30)
            for length in ([item.block_minutes] if item.block_minutes else sorted(sizes)):
                starts = set(range(0, 1441 - length, 30 if (last - first).days >= 14 else 15))
                for window in (availability.windows or {}).get(WEEKDAYS[day.weekday()], []):
                    starts.update((window.start, window.end - length))
                for booking in existing:
                    if booking.end.astimezone(zone).date() == day:
                        starts.add(local_minute(booking.end, zone))
                if item.deadline and item.deadline.astimezone(zone).date() == day:
                    starts.add(local_minute(item.deadline, zone) - length)
                for offset in sorted(starts):
                    end_offset = offset + length
                    if (not 0 <= offset < end_offset <= 1440 or not hard_window_ok(parameters, context, day, offset, end_offset)
                            or subject_blocked(restrictions,item.subject_id,day,offset,end_offset)):
                        continue
                    start = local_instant(day, offset, zone)
                    end = local_instant(day, end_offset, zone)
                    if (start is None or end is None or end - start != length * MINUTE or start < context.generated_at
                            or (item.deadline and end > item.deadline)
                            or any(start < booking.end and end > booking.start for booking in existing)):
                        continue
                    chosen = model.new_bool_var(f"slot_{len(options)}")
                    option = Option(item, day, start, end, length, chosen)
                    options.append(option)
                    intervals.append(model.new_optional_fixed_size_interval_var(offset, length, chosen, f"interval_{len(options)}"))
                    by_work.setdefault(item.key, []).append(option)
                    by_day.setdefault(day, []).append(option)
                    if item.block_minutes:
                        subject_days.setdefault((item.subject_id, day), []).append(option)
                    urgency = (max(0, 15 - (item.deadline.astimezone(zone).date() - day).days) if item.deadline else 0)
                    preference_bonus = 4 if preferred_window_ok(context, day, offset, end_offset) else 0
                    career_share = 100 - availability.academic_share
                    balance_bonus = career_share // 20 if item.category == "Career" else availability.academic_share // 20
                    if WEEKDAYS[day.weekday()] in item.preferred_days:
                        preference_bonus += 6
                    reward = 100 + 12 * PRIORITIES[item.priority] + 8 * urgency + max(0, 18 - positions.get(item.key, 18))
                    if item.category != "Career" and item.deadline:
                        reward += 250
                    costs.append(chosen * ((reward + preference_bonus + balance_bonus) * length - 25 - offset // 60))
        model.add_no_overlap(intervals)
        if day in by_day:
            model.add(sum(option.duration * option.selected for option in by_day[day]) <= limit)
            if availability.career_minutes:
                career = [option.duration * option.selected for option in by_day[day] if option.item.category == "Career"]
                if career:
                    used = model.new_int_var(0, min(availability.career_minutes, limit), f"career_preference_{day}")
                    model.add_min_equality(used, [sum(career), min(availability.career_minutes, limit)])
                    costs.append(6 * used)
    for same_work in by_work.values():
        model.add(sum(option.duration * option.selected for option in same_work) <= same_work[0].item.minutes)
    for same_day in subject_days.values():
        model.add(sum(option.selected for option in same_day) <= 1)
    model.add(sum(option.selected for option in options) <= 95)
    model.maximize(sum(costs))
    started = monotonic()
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 3
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 0
    status = solver.solve(model)
    if status == cp_model.UNKNOWN:
        # A cold or busy CPU may spend the entire first budget in presolve.
        # Seek a feasible allocation locally without requesting more AI content.
        solver.parameters.cp_model_presolve = False
        solver.parameters.max_time_in_seconds = 4
        status = solver.solve(model)
    logging.getLogger("uvicorn.error").info("solver status=%s duration=%.3f options=%s", solver.status_name(status), monotonic()-started,len(options))
    if status == cp_model.UNKNOWN:
        raise ServiceError(504,"solver_timeout","The schedule search timed out. Try a shorter date range.")
    if status == cp_model.MODEL_INVALID:
        raise RuntimeError("Invalid scheduling model")
    selected = [item for item in options if solver.value(item.selected)] if status in {cp_model.OPTIMAL, cp_model.FEASIBLE} else []
    changes = []
    planned: dict[str, int] = {}
    for option in sorted(selected, key=lambda item: (item.start, item.item.key)):
        item = option.item
        reason = "Scheduled within the available time and before the applicable deadline." if item.deadline else "Scheduled within the available study time."
        start = option.start
        remaining = option.duration
        if item.block_minutes and len(changes)+sum(planned.get(item.key,0)<b<planned.get(item.key,0)+remaining for b in accumulate(item.lesson_minutes))+1>100:
            continue
        while remaining and len(changes) < 100:
            activity_id = None
            objective, length = item.title, remaining
            allocated = planned.get(item.key, 0)
            if item.lesson_minutes:
                for i, boundary in enumerate(accumulate(item.lesson_minutes)):
                    if allocated < boundary:
                        objective = item.activities[i][:160].strip() or item.title
                        activity_id = item.activity_ids[i] if i < len(item.activity_ids) else None
                        length = min(length, boundary - allocated)
                        break
            elif item.activities:
                position = (allocated + item.progress_minutes) * len(item.activities) // (item.minutes + item.progress_minutes)
                objective = item.activities[min(position, len(item.activities)-1)][:160].strip() or item.title
            end = start + MINUTE * length
            previous = changes[-1].session if changes else None
            if (previous and item.lesson_minutes and previous.source == item.reference
                    and previous.activity_id == activity_id and previous.title == objective and previous.ends_at == start and previous.date == option.day
                    and previous.planned_minutes + length <= desired):
                previous.ends_at = end.astimezone(zone)
                previous.planned_minutes += length
            else:
                session = ProposedSession(id=f"study-{len(changes)+1}", title=objective, date=option.day,
                                          starts_at=start.astimezone(zone), ends_at=end.astimezone(zone),
                                          planned_minutes=length, category=item.category, priority=item.priority,
                                          subject_id=item.subject_id, task_id=item.task_id, milestone_id=item.milestone_id,
                                          source=item.reference, activity_id=activity_id, objective=objective, explanation=reason)
                changes.append(Change(operation="ADD", session=session, explanation=reason))
            planned[item.key] = allocated + length
            remaining -= length
            start = end
    unscheduled = [Unscheduled(source=item.reference, remaining_minutes=item.minutes - planned.get(item.key, 0)) for item in candidates
                   if item.minutes > planned.get(item.key, 0)]
    warnings = []
    if unscheduled:
        warnings.append("Some work did not fit. Consider prioritizing the earliest deadlines or extending availability.")
    if len(candidates) > len(eligible):
        warnings.append("Only the first 18 work items were considered in this bounded scheduling run.")
    if status != cp_model.OPTIMAL:
        warnings.append("The solver stopped before proving optimality.")
    return changes, unscheduled, warnings


def extension_hint(context, parameters, work, unscheduled, occupied, changes):
    """Suggest one feasible local slot without changing the approved budget."""
    availability = context.student.availability
    zone = ZoneInfo(context.student.timezone)
    first, last = effective_horizon(context, parameters)
    bookings = occupied + [Commitment(s.id, s.starts_at.astimezone(UTC), s.ends_at.astimezone(UTC), True)
                           for change in changes if (s := change.session)]
    restrictions = subject_restrictions(context)
    for item in sorted((w for w in work if w.deadline and w.category != "Career"), key=lambda w: w.deadline):
        left = next((u.remaining_minutes for u in unscheduled if u.source == item.reference), 0)
        if not left or item.deadline > datetime.combine(last + DAY, time.min, zone):
            continue
        length = item.block_minutes or min(left, availability.session_minutes)
        for day in reversed(list(dates(first, last))):
            weekday = WEEKDAYS[day.weekday()]
            limit = availability.days.get(weekday, 0)
            if not limit or day in item.occupied_days or item.earliest and day < item.earliest:
                continue
            if item.block_minutes and any(c.session and c.session.date == day and c.session.subject_id == item.subject_id for c in changes):
                continue
            used = spent(bookings, day, zone)
            extra = max(0, used + length - limit)
            if limit + extra > 720:
                continue
            windows = (availability.windows or {}).get(weekday, [])
            anchor = max((w.end for w in windows), default=1080)
            for start in sorted(range(360, 1441-length, 15), key=lambda m: (not hard_window_ok(parameters, context, day, m, m+length), abs(m-anchor))):
                end = start + length
                inside = hard_window_ok(parameters, context, day, start, end)
                if (inside and not extra) or any(start < w.end and end > w.start for w in parameters.unavailable.get(day, [])):
                    continue
                a, b = local_instant(day, start, zone), local_instant(day, end, zone)
                if (not a or not b or a < context.generated_at or b > item.deadline or b-a != length*MINUTE
                        or subject_blocked(restrictions, item.subject_id, day, start, end)
                        or any(a < slot.end and b > slot.start for slot in bookings)):
                    continue
                due = item.deadline.astimezone(zone)
                change = f"raise the daily limit by {extra} min" if extra else "extend the study window"
                return (f"{item.title} still needs {left} min before {due:%d %b %H:%M}. "
                        f"On {day:%a %d %b} only, consider {a.astimezone(zone):%H:%M}-{b.astimezone(zone):%H:%M} "
                        f"({length} min). To fit it, {change}" + (" and adjust the window" if extra and not inside else "")
                        + ". This time has not been booked.")

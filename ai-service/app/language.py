"""Bounded English planning grammar and owner-scoped entity resolution."""

import re
import unicodedata
from datetime import date, timedelta
from difflib import SequenceMatcher
from zoneinfo import ZoneInfo

from .schemas import AdvisorAnswer, ConstraintDraft, Reference
from .scheduling import ACTIVE_TASKS, WEEKDAYS, commitments, dates, spent, work_catalog

NUMBERS = dict(zip("one two three four five six seven eight nine ten eleven twelve".split(), range(1, 13)))
NUMBERS.update(zip("twenty thirty forty fifty sixty seventy eighty ninety".split(), range(20, 100, 10)))
NUMBER = r"(?:\d{1,4}(?:\.\d+)?|" + "|".join(NUMBERS) + r")"
DURATION = rf"\b(?P<amount>one and a half|an hour and a half|half an?|a quarter of an?|an?|{NUMBER})(?:\s+(?:extra|additional|more))?\s*(?P<unit>hours?|hrs?|minutes?|mins?)\b"
DAY = "|".join(day.lower() for day in WEEKDAYS)
DATE = rf"\b(?:\d{{4}}-\d{{2}}-\d{{2}}|day after tomorrow|today|tomorrow|tonight|(?:next |this )?(?:{DAY}|weekend)|next week)\b"
ACTION = r"(?:i\b|add\b|move\b|change\b|reduce\b|increase\b|replan\b|report\b|need\b|have\b|cannot\b|can't\b|don't\b|do not\b|never\b|mark\b|set\b)"
NEGATED = r"\b(?:don't|do not|never)\s+(?:add|move|change|mark|set|reduce|increase|replan|schedule)\b"
TIME = r"\d{1,2}(?::\d{2})?\s*(?:am|pm)?"
TIME_RANGE = re.compile(rf"\b(?:between|from)\s+({TIME})\s*(?:and|to|until|through|-)\s*({TIME})(?!\w)")
ALIASES = {"artificial intelligence": {"ai"}, "internet of things": {"iot"},
           "database management systems": {"dbms"}, "operating systems": {"os"}}


def normalize(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().replace("’", "'").replace("–", "-").split())


def quantity(value):
    return NUMBERS[value] if value in NUMBERS else float(value)


def duration(text):
    match = re.search(DURATION, text)
    if not match:
        if "an hour and a half" in text:
            return 90
        return None
    amount = match["amount"]
    values = {"half a": 0.5, "half an": 0.5, "a quarter of a": 0.25, "a quarter of an": 0.25,
              "a": 1, "an": 1, "one and a half": 1.5, "an hour and a half": 1.5}
    if re.search(r"\b(?:an?|one) hour and a half\b", text):
        return 90
    value = values[amount] if amount in values else quantity(amount)
    minutes = round(value * (60 if match["unit"].startswith(("hour", "hr")) else 1))
    return minutes if 0 < minutes <= 1440 else None


def date_range(text, today):
    if re.search(r"\b\d{1,2}/\d{1,2}(?:/\d{2,4})?\b", text):
        return None, None, "Use an unambiguous date in YYYY-MM-DD format."
    span = re.search(rf"\b(?:for )?the next ({NUMBER}) days?\b", text)
    values = []
    for value in re.findall(DATE, text):
        if value[0].isdigit():
            try:
                values.append((date.fromisoformat(value), None))
            except ValueError:
                return None, None, "Enter a valid calendar date."
        elif value in {"today", "tomorrow", "day after tomorrow", "tonight"}:
            offset = {"today": 0, "tonight": 0, "tomorrow": 1, "day after tomorrow": 2}[value]
            values.append((today + timedelta(days=offset), None))
        elif value.endswith(("weekend", "week")):
            weekday = 5 if value.endswith("weekend") else 0
            offset = (weekday - today.weekday()) % 7
            if value == "next week" or value.startswith("next") and not offset:
                offset = 7 - today.weekday() if weekday == 0 else 7
            start = today + timedelta(days=offset)
            values.append((start, start + timedelta(days=1 if weekday == 5 else 6)))
        else:
            weekday = [item.lower() for item in WEEKDAYS].index(value.split()[-1])
            offset = (weekday - today.weekday()) % 7
            values.append((today + timedelta(days=offset or (7 if value.startswith("next ") else 0)), None))
    if len(values) > 2 or len(values) == 2 and (" or " in text or not re.search(r"\b(?:until|through|to|-)\b", text)):
        return None, None, "Confirm which date applies."
    start, end = values[0] if values else (None, None)
    if len(values) == 2:
        end = values[1][0]
    if span:
        count = quantity(span[1])
        if count != int(count) or not 1 <= count <= 14:
            return start, end, "Choose a range of up to 14 days."
        start = start or today
        end = start + timedelta(days=int(count)-1)
    if start and end and not 0 <= (end-start).days < 14:
        return start, None, "Confirm an end date within 14 days."
    return start, end, ""


def clock(value, inherited=None):
    match = re.fullmatch(r"(\d{1,2})(?::(\d{2}))?\s*(am|pm)?", value.strip())
    if not match:
        return None
    hour, minute = int(match[1]), int(match[2] or 0)
    suffix = match[3] or inherited
    if minute >= 60 or suffix and not 1 <= hour <= 12 or not suffix and hour > 24:
        return None
    if suffix:
        hour = hour % 12 + (12 if suffix == "pm" else 0)
    return hour * 60 + minute


def window(text):
    match = TIME_RANGE.search(text)
    if not match:
        return None, None
    a, b = match.groups()
    suffix = re.search(r"(am|pm)$", b.strip())
    if not suffix and ":" not in a and ":" not in b and not re.search(r"(am|pm)", a) and max(int(a), int(b)) <= 12:
        return None, None
    start, end = clock(a, suffix[1] if suffix and int(re.match(r"\d+", a)[0]) <= 12 else None), clock(b)
    return (start, end) if start is not None and end is not None and 0 <= start < end <= 1440 else (None, None)


def due_time(text):
    match = re.search(r"\b(?:at|by)\s+(" + TIME + r")(?=[\s,.;!?]|$)", text)
    if not match or not re.search(r":|am|pm", match[1]):
        return None
    value = clock(match[1])
    return value if value is not None and value < 1440 else None


def find(text, records, labels=None):
    """Use complete token phrases first, and offer approximate matches as choices."""
    matches = []
    for item in records:
        title = normalize(item.title)
        aliases = {normalize(value) for value in (labels(item) if labels else ()) if value}
        aliases.update(ALIASES.get(title, ()))
        for term in {title, *aliases}:
            if re.search(r"(?<!\w)" + re.escape(term) + r"(?!\w)", text):
                matches.append((len(term), item, "exact" if term == title else "alias"))
    if matches:
        best = max(match[0] for match in matches)
        options = {item.id: (item, quality) for size, item, quality in matches if size == best}
        if len(options) == 1:
            item, quality = next(iter(options.values()))
            return item, quality, []
        return None, "unresolved", [item.title for item, _ in list(options.values())[:8]]
    words = re.findall(r"\w+", text)
    guesses = []
    for item in records:
        title = normalize(item.title)
        count = len(title.split())
        for index in range(len(words) - count + 1):
            phrase = " ".join(words[index:index+count])
            if len(phrase) >= 5 and SequenceMatcher(None, title, phrase).ratio() >= 0.85:
                guesses.append(item.title)
                break
    return None, "approximate" if guesses else "unresolved", list(dict.fromkeys(guesses))[:8]


def interpret(request):
    text = normalize(request.parameters.question or "")
    if not text:
        return []
    clauses = re.split(rf"(?:[;\n]+|(?<!\d)[.!?]+\s+|\s+(?:and then|and|also)\s+(?={ACTION}))", text)
    if len(clauses) > 6:
        return [ConstraintDraft(title=None, date=None, start=None, end=None,
                                clarification="Review up to six changes at a time.")]
    context = request.context
    today = context.generated_at.astimezone(ZoneInfo(context.student.timezone)).date()
    drafts = [parse_clause(clause.strip(" .!?"), context, today) for clause in clauses if clause.strip(" .!?")]
    keyed = {}
    for index,draft in enumerate(drafts):
        if not draft or draft.kind not in {"deadline","progress","move_session","career_goal","career_preference","subject_workload","recurring_availability"}:
            continue
        identifier = draft.record_id or draft.subject_id or draft.weekday
        if identifier or draft.kind in {"career_goal","career_preference"}:
            keyed.setdefault((draft.kind,identifier),[]).append(index)
    for indexes in keyed.values():
        if len(indexes)>1:
            for index in indexes:
                drafts[index]=drafts[index].model_copy(update={"actionable":False,
                    "clarification":"These instructions target the same record. Confirm a single change in the planning form."})
    return drafts


def parse_clause(text, context, today):
    start_date, end_date, date_issue = date_range(text, today)
    mins = duration(text)
    start, end = window(text)
    values = dict(title=None, date=start_date, end_date=end_date, start=start, end=end,
                  duration=mins, clarification=date_issue)
    subjects = context.subjects
    subject, quality, candidates = find(text, subjects, lambda row: (row.code,))
    intent_text = text
    if subject:
        # A subject title such as "Software Test Engineering" does not introduce an exam.
        for label in (subject.title, subject.code):
            if label:
                intent_text = re.sub(r"(?<!\w)" + re.escape(normalize(label)) + r"(?!\w)", " ", intent_text)
    intent_text = re.sub(r'"[^"\n]*"', " ", intent_text)
    exam_words = r"\b(?:exam|examination|test)\b"
    targets = [item for item in context.sessions if item.status in {"Scheduled","In progress"}]
    def message(reason):
        if not values["clarification"]:
            values["clarification"] = reason

    if re.search(NEGATED, text):
        return ConstraintDraft(**{**values, "actionable": False, "clarification": "No change drafted. This message asks to avoid an action."})

    if re.search(r"\b(?:cannot|can't|won't|unavailable|busy|blocked|appointment|commitment|away)\b", text):
        values["title"] = "Unavailable"
        brief = re.search(r"\b(?:study|work on|prepare for)\s+(.+)", text)
        if brief and re.sub(DATE, "", brief[1]).strip() and not subject and not any(
                word in brief[1] for word in ("between", "from", "for the next", "at all")):
            message("Choose the subject if this restriction applies to one subject only.")
        values.update(subject_id=subject.id if subject else None, match_quality=quality, candidates=candidates)
        if not start_date:
            message("Choose the date or date range.")
        if start is None and not re.search(r"\b(?:between|from|at\s+\d|until)\b", text):
            values.update(start=0,end=1440)
        elif start is None:
            message("Enter both times with AM/PM or use 24-hour times.")
    elif re.search(r"\b(?:completed|finished|did|studied|missed|skipped|mark)\b", text) and re.search(
            r"\b(?:session|work|study|revision|learning|studied)\b", text):
        values["kind"] = "progress"
        eligible = [item for item in targets if not start_date or item.date == start_date]
        if subject:
            eligible = [item for item in eligible if item.subject_id == subject.id]
        item, match, options = find(text, eligible)
        if not item and len(eligible) == 1 and (subject or start_date):
            item, match = eligible[0], "exact"
        values.update(record_id=item.id if item else None, match_quality=match,
                      candidates=options or ([] if item else [record.title for record in eligible[:8]]))
        planned = (item.planned_minutes or item.end-item.start) if item else None
        if re.search(r"\bhalf\b", text) and not mins and planned:
            mins = planned // 2
        missed = bool(re.search(r"\b(?:missed|skipped|didn't complete|not completed)\b", text))
        incomplete = bool(re.search(r"\b(?:half|only|partial(?:ly)?)\b", text))
        values.update(outcome="missed" if missed else "partial" if incomplete or mins else "completed", duration=mins)
        if not item:
            message("Choose which study session this feedback applies to.")
        elif values["outcome"] == "partial" and (not mins or mins >= planned):
            message("Enter the actual minutes below the planned duration.")
    elif re.search(r"\b(?:become|career goal|career objective|switch career|target role)\b", text):
        values["kind"] = "career_goal"
        match = re.search(r"\b(?:become|to be|(?:career goal|career objective|target role)(?:\s+to|\s+is|\s*:)?)\s+(?:an?\s+)?([^.;]+?)(?:\s+instead of\b|$)", text)
        values["title"] = match[1].strip()[:100] if match else None
        if not values["title"]:
            message("Enter the new target role.")
    elif "career" in text and re.search(r"\b(?:preparation|prep|practice|study)\b", text):
        values["kind"] = "career_preference"
        if re.search(r"\b(?:this week|next week|today|tomorrow|next \w+ days)\b", text):
            message("The career preference applies to your recurring schedule. Confirm it only if you want a recurring change.")
        elif not mins or mins > 720:
            message("Enter the recurring number of career minutes per study day.")
    elif re.search(r"\b(?:move|reschedule|shift)\b", intent_text) and not re.search(r"\b(?:deadline|exam|due date)\b", intent_text):
        values["kind"] = "move_session"
        eligible = [item for item in targets if item.status == "Scheduled" and item.date >= today]
        if subject:
            eligible = [item for item in eligible if item.subject_id == subject.id]
        item, match, options = find(text, eligible, lambda record: tuple(
            milestone.title for milestone in context.milestones if milestone.id == record.milestone_id))
        if not item and len(eligible) == 1 and subject:
            item, match = eligible[0], "alias"
        values.update(record_id=item.id if item else None, match_quality=match, candidates=options or
                      ([] if item else [record.title for record in eligible[:8]]), start=due_time(text))
        if not item or not start_date or end_date:
            message("Choose one session and the exact destination date.")
    elif re.search(r"\b(?:move|change|extend|postpone)\b", intent_text) and re.search(r"\b(?:deadline|due date|exam)\b", intent_text):
        values["kind"] = "deadline"
        records = [item for item in context.tasks if item.status in ACTIVE_TASKS] + [item for item in context.events if item.category == "Exam"]
        item, match, options = find(text, records)
        values.update(record_id=item.id if item else None, match_quality=match, candidates=options, start=due_time(text))
        if not item or not start_date or end_date:
            message("Choose the task or exam and its exact new date.")
    elif re.search(r"\b(?:assignment|homework)\b", intent_text) or re.search(exam_words, intent_text):
        values["kind"] = "exam" if re.search(exam_words, intent_text) else "assignment"
        values.update(subject_id=subject.id if subject else None, match_quality=quality, candidates=candidates, start=due_time(text))
        named = re.search(r'"([^"]{1,150})"', text)
        values["title"] = named[1] if named else (subject.title + " exam")[:160] if subject and values["kind"] == "exam" else None
        if not values["title"] or not start_date or end_date or candidates:
            message("Confirm the title, subject, and exact due date.")
        if values["kind"] == "assignment":
            if re.search(r"\b(?:urgent|high priority)\b", intent_text):
                values["priority"] = "High"
            elif re.search(r"\blow priority\b", intent_text):
                values["priority"] = "Low"
            if not mins or values["start"] is None and re.search(r"\b(?:evening|morning|afternoon)\b", text):
                message("Confirm the estimated effort and exact deadline time if applicable.")
    elif re.search(r"\b(?:study|available|availability)\b", text) and re.search(rf"\b(?:every|on)\s+({DAY})s?\b", text) and mins:
        weekday = re.search(rf"\b(?:every|on)\s+({DAY})s?\b", text)[1]
        values.update(kind="recurring_availability", weekday=weekday.upper(), date=None)
        if mins > 720:
            message("Enter at most 720 study minutes for the day.")
    elif re.search(r"\b(?:extra|additional|more|less|reduce|increase|preparation|workload)\b", text):
        values.update(kind="subject_workload", subject_id=subject.id if subject else None, match_quality=quality, candidates=candidates)
        requirement = subject.requirement if subject else None
        days = re.search(rf"\b({NUMBER}) (?:study )?days\b", text)
        if requirement and mins and re.search(r"\b(?:extra|additional|more|less|reduce|increase)\b", text):
            delta = -mins if re.search(r"\b(?:less|reduce|fewer)\b", text) else mins
            total = requirement.days * requirement.minutes + delta
            if 1 <= total // requirement.minutes <= 90 and total % requirement.minutes == 0:
                values.update(required_days=total // requirement.minutes, duration=requirement.minutes)
            else:
                message("Choose new study days and minutes per day to represent the requested change.")
        elif days and mins and 1 <= quantity(days[1]) <= 90 and quantity(days[1]) % 1 == 0:
            values["required_days"] = int(quantity(days[1]))
        if not requirement or not values.get("required_days") or not 15 <= (values["duration"] or 0) <= 720:
            message("Select the subject and confirm the new study-day count and minutes per day.")
    elif re.search(r"\b(?:replan|re-plan|revise my schedule|adjust my plan)\b", text):
        values.update(kind="replan", date=None)
    else:
        return None
    if start_date and start_date < today and values.get("kind") != "progress":
        message("Choose today or a future date.")
    return ConstraintDraft(**values)


def answer(request, analysis):
    context = request.context
    question = normalize(request.parameters.question or "")
    zone = ZoneInfo(context.student.timezone)
    today = context.generated_at.astimezone(zone).date()
    day, _, _ = date_range(question, today)
    refs = []
    if re.search(r"\b(?:why|reason)\b", question) and re.search(r"\b(?:mov\w*|reshuffl\w*|reschedul\w*)\b", question):
        moves = request.parameters.recent_moves
        matches = [move for move in moves if normalize(move.title) in question]
        if len(matches or moves) == 1:
            move = (matches or moves)[0]
            text = move.title + ". " + move.explanation
        elif moves:
            text = "Which session moved? Recorded changes include " + ", ".join(dict.fromkeys(move.title for move in moves)) + "."
        else:
            text = "There is no recent approved move with a recorded explanation. Check Adaptive Replanning for recorded changes."
    elif re.search(r"\b(?:schedule|study plan|what should i study|what am i studying)\b", question):
        sessions = sorted((s for s in context.sessions if s.date == (day or today) and s.status not in {"Cancelled","Missed"}), key=lambda s:s.start)[:10]
        text = "\n".join(f"{s.start//60:02d}:{s.start%60:02d} {s.title} ({s.status})" for s in sessions)
        text = text or ("You have no assigned sessions today." if not day or day == today else f"No assigned sessions on {day}.")
        refs = [Reference(kind="session",id=s.id) for s in sessions]
    elif re.search(r"\b(?:deadline|deadlines|urgent|approaching|prioriti[sz]e|upcoming exam|next exam)\b", question):
        tasks = [(t.date,t.title,"task",t.id) for t in context.tasks if t.date and t.status in ACTIVE_TASKS]
        exams = [(e.date,e.title,"event",e.id) for e in context.events if e.category == "Exam" and e.date >= today]
        subjects = [(s.requirement.target,s.title,"subject",s.id) for s in context.subjects if s.requirement and
                    any(row["subjectId"] == s.id and row["completedMinutes"] < row["totalMinutes"] for row in analysis.subject_workloads)]
        items = sorted(exams if "exam" in question else [*tasks,*exams,*subjects])[:8]
        text = "\n".join(f"{deadline}: {title}" for deadline,title,_,_ in items) or "No matching deadlines are recorded."
        refs = [Reference(kind=kind,id=identifier) for _,_,kind,identifier in items]
    elif "career" in question or "milestone" in question:
        completed = {m.id for m in context.milestones if m.status == "Completed"}
        eligible = [m for m in context.milestones if m.status in {"Current","Upcoming"} and set(m.prerequisites) <= completed][:5]
        recorded = sum(s.actual_minutes or 0 for s in context.sessions if s.category == "Career" and s.complete)
        text = f"{len(completed)} career milestones complete and {recorded} career study minutes recorded."
        text += " Eligible now: " + ", ".join(m.title for m in eligible) + "." if eligible else " No eligible milestone is recorded."
        refs = [Reference(kind="milestone",id=m.id) for m in eligible]
    elif re.search(r"\b(?:available|capacity|enough time|how much time|workload|remaining|preparation)\b", question):
        availability = context.student.availability
        first = day or today
        last = first if day else today + timedelta(days=6)
        occupied = commitments(context)
        capacity = sum(max(0,availability.days.get(WEEKDAYS[d.weekday()],0)-spent(occupied,d,zone))
                       for d in dates(first,last)) if availability else 0
        rows = analysis.subject_workloads
        minutes = sum(item.minutes for item in work_catalog(context))
        text = f"Estimated unallocated workload: {minutes} minutes. Study budget left from {first} through {last}: {capacity} minutes before testing windows, commitments and deadlines."
        if rows:
            text += "\n" + "\n".join(f"{r['title']}: {r['remainingUnallocatedMinutes']} minutes to allocate" for r in rows[:6])
        refs = [Reference(kind="subject",id=r["subjectId"]) for r in rows[:6]]
    else:
        return None
    return AdvisorAnswer(answer=text[:2400], references=refs, next_actions=[], clarifications=[], warnings=[], route="answer")


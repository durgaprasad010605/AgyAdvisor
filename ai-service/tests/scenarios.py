from datetime import UTC, datetime
from uuid import UUID

from app.schemas import Request

DAY = "2031-01-06"
NEXT = "2031-01-07"
REVISION = "1" * 64
TOKEN = "test-token-not-used-outside-pytest-01"


def request_data(**parameters):
    return {
        "requestId": "13a6a8f1-6e36-49f0-b1a4-d8c7da9e61d9",
        "contractVersion": 1,
        "context": {
            "version": 1, "studentId": "synthetic-1", "revision": REVISION,
            "generatedAt": "2031-01-06T00:00:00Z",
            "student": {
                "academic": {"college": "Synthetic College", "degree": "B.Tech", "branch": "Computing", "year": 2, "semester": 3},
                "career": {"interests": ["Software Development"], "primary": "Software Development", "role": "Software Developer"},
                "skills": {"items": [], "startingFromScratch": True}, "goals": None, "timezone": "Asia/Kolkata",
                "availability": {"days": {"MONDAY": 60, "TUESDAY": 60}, "preferredTime": "MORNING",
                                 "windows": {"MONDAY": [{"start": 540, "end": 600}], "TUESDAY": [{"start": 540, "end": 600}]},
                                 "sessionMinutes": 30, "breakMinutes": 5, "academicShare": 50},
            },
            "subjects": [{"id": "7", "title": "Databases", "priority": "Normal", "units": []}],
            "tasks": [{"id": "10", "title": "Database assignment", "subjectId": "7", "effort": 45,
                       "priority": "High", "status": "To do", "category": "Assignment", "date": DAY, "time": "10:00"}],
            "sessions": [], "events": [], "milestones": [], "openIssues": [], "skillTargets": {},
        },
        "parameters": {"startDate": DAY, **parameters},
    }


def existing_session(id="s1", *, day=DAY, start=540, end=570, status="Scheduled", **extra):
    return {"id": id, "title": "Database revision", "date": day, "start": start, "end": end,
            "category": "Revision", "priority": "Normal", "status": status, **extra}


def event(id="i1", kind="MISSED_SESSION", **extra):
    return {"id": id, "kind": kind, "createdAt": "2031-01-06T00:00:00Z",
            "details": {"title": "Synthetic change"}, **extra}


def milestone(id="m1", title="Build a command-line script", **extra):
    return {"id": id, "title": title, "description": "Practice program structure.", "skills": ["Python"],
            "prerequisites": [], "estimatedMinutes": 30, "earliestDate": DAY, "latestDate": NEXT,
            "priority": "Normal", "criteria": ["Run a test against the script."], "explanation": "Build and demonstrate a focused skill.",
            **extra}


def scheduled(id="p1", start="09:00", end="09:30", minutes=30):
    return {"id": id, "title": "Database assignment", "date": DAY, "startsAt": DAY + "T" + start + ":00+05:30",
            "endsAt": DAY + "T" + end + ":00+05:30", "plannedMinutes": minutes, "category": "Assignment",
            "priority": "High", "subjectId": "7", "taskId": "10", "source": {"kind": "task", "id": "10"},
            "objective": "Finish joins", "explanation": "Prepare ahead of the deadline."}


def proposal(kind="study_plan", *, changes=None, milestones=None):
    return {"proposalId": str(UUID(int=1)), "type": kind, "contractVersion": 1, "contextRevision": REVISION,
            "createdAt": datetime(2031, 1, 6, tzinfo=UTC).isoformat(), "explanation": "Synthetic verification specimen.",
            "changes": changes or [], "milestones": milestones or []}


def scenario(name: str) -> Request:
    data = request_data(endDate=NEXT)
    context = data["context"]
    if name == "urgent":
        context["tasks"] += [{**context["tasks"][0], "id": "11", "title": "Lab assignment", "effort": 80}]
        context["openIssues"] = [event(kind="URGENT_TASK", taskId="11")]
    elif name == "missed":
        context["sessions"] = [existing_session(status="Missed"), existing_session("s2", day=NEXT)]
        context["openIssues"] = [event(sessionId="s1")]
    elif name == "no-capacity":
        context["student"]["availability"]["days"] = {"MONDAY": 0, "TUESDAY": 0}
    elif name == "overlap":
        context["sessions"] = [existing_session(), existing_session("s2", start=555, end=585)]
    return Request.model_validate(data)

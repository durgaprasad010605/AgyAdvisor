"""Version 1 of the Spring workspace context and Python proposal contract."""

from datetime import date as CalendarDate, time as ClockTime
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator
from pydantic.alias_generators import to_camel


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)


ID = Annotated[str, StringConstraints(min_length=1, max_length=96, pattern=r"^[a-zA-Z0-9:_-]+$")]
Text = Annotated[str, StringConstraints(max_length=4000)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Revision = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
Date = Annotated[CalendarDate, Field(ge=CalendarDate(1900, 1, 1), le=CalendarDate(2199, 12, 31))]
Weekday = Literal["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]
Priority = Literal["Low", "Normal", "High"]
TaskStatus = Literal["To do", "In progress", "Completed", "Cancelled"]
SessionStatus = Literal["Needs revision", "Deferred", "Scheduled", "In progress", "Completed", "Missed", "Cancelled"]
Proficiency = Literal["BEGINNER", "INTERMEDIATE", "ADVANCED"]
Operation = Literal["roadmap", "study_plan", "replan", "advisor", "verify", "journey", "interpret"]
EventKind = Literal["OVERLAP", "MISSED_SESSION", "DEADLINE_CHANGED", "AVAILABILITY_CHANGED", "SESSION_RESCHEDULED",
                    "SESSION_CANCELLED", "URGENT_TASK", "CAREER_CHANGED", "OVERDUE_TASK", "ACADEMIC_PRIORITIES_CHANGED", "SUBJECT_REQUIREMENTS", "PARTIAL_SESSION", "COMMITMENT_ADDED", "NEW_ASSIGNMENT", "MILESTONE_COMPLETED"]


class Academic(Model):
    university: Text | None = None
    college: Text
    degree: Text
    branch: Text
    year: int = Field(ge=1, le=8)
    semester: int = Field(ge=1, le=16)
    graduation_year: int | None = None
    regulation: Text | None = None


class Career(Model):
    interests: list[Title] = Field(max_length=15)
    primary: Text
    role: Text | None = None
    goal: Text | None = None
    timeline: Text | None = None
    preparation: Text | None = None


class Skill(Model):
    name: Title
    category: Text
    proficiency: Proficiency
    status: Literal["EXISTING", "LEARNING", "COMPLETED"]


class Skills(Model):
    items: list[Skill] = Field(max_length=40)
    languages: Text = ""
    experience: Text = ""
    improvements: Text = ""
    starting_from_scratch: bool | None = None


class Window(Model):
    start: int = Field(ge=0, lt=1440)
    end: int = Field(gt=0, le=1440)

    @model_validator(mode="after")
    def ordered(self):
        if self.start >= self.end:
            raise ValueError("Window end must follow start")
        return self


class Availability(Model):
    days: dict[Weekday, Annotated[int, Field(ge=0, le=720)]]
    preferred_time: Literal["MORNING", "AFTERNOON", "EVENING", "FLEXIBLE"]
    session_minutes: int = Field(ge=15, le=180)
    break_minutes: int | None = Field(default=None, ge=0, le=60)
    academic_share: int = Field(ge=0, le=100)
    career_minutes: int | None = Field(default=None, ge=0, le=720)
    windows: dict[Weekday, Annotated[list[Window], Field(max_length=6)]] | None = None

    @model_validator(mode="after")
    def consistent(self):
        for day, windows in (self.windows or {}).items():
            ordered = sorted(windows, key=lambda window: window.start)
            if day not in self.days or any(a.end > b.start for a, b in zip(ordered, ordered[1:])):
                raise ValueError("Availability windows must be disjoint and on available days")
        if self.break_minutes is not None and self.break_minutes >= self.session_minutes:
            raise ValueError("Break duration must be shorter than session duration")
        return self


class Goals(Model):
    short_term: Text | None = None
    long_term: Text | None = None
    timeline: Text | None = None
    learning: Text | None = None
    requirements: Text | None = None
    priorities: list[Literal["ACADEMIC_PERFORMANCE", "PLACEMENT", "SKILL_DEVELOPMENT", "COMPETITIVE_EXAMS",
                             "HIGHER_EDUCATION", "PROJECTS", "BALANCED"]] | None = Field(default=None, max_length=7)
    focus: Literal["ACADEMIC", "CAREER", "BALANCED"] | None = None


class Student(Model):
    academic: Academic | None
    career: Career | None
    skills: Skills | None
    availability: Availability | None
    goals: Goals | None
    timezone: Annotated[str, StringConstraints(max_length=80)]

    @field_validator("timezone")
    @classmethod
    def timezone_exists(cls, value):
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError):
            raise ValueError("Use an IANA timezone") from None
        return value


class TopicDetails(Model):
    requires: list[ID] | None = None
    recommended: list[ID] | None = None
    minutes: int = Field(ge=5, le=720)
    fingerprint: str | None = None
    page: int | None = None
    original: str | None = None
    regulation: str | None = None
    subtopics: list[Title] | None = None
    practice: bool = False
    revision: bool = False


class Topic(Model):
    details: TopicDetails | None = None
    id: ID
    title: Title
    complete: bool


class Unit(Model):
    id: ID
    title: Title
    topics: list[Topic] = Field(max_length=250)


class StudyRequirement(Model):
    includes_exams: bool = True
    days: int = Field(ge=1, le=90)
    minutes: int = Field(ge=15, le=720)
    prepared_days: int = Field(default=0, ge=0, le=90)
    preferred_days: list[Weekday] = Field(default_factory=list, max_length=7)
    earliest: Date | None = None
    target: Date

    @model_validator(mode="after")
    def consistent(self):
        if self.prepared_days > self.days or self.earliest and self.earliest > self.target:
            raise ValueError("Study requirements have an inconsistent date or preparation count")
        return self


class Subject(Model):
    requirement: StudyRequirement | None = None
    id: ID
    title: Title
    code: Text = ""
    semester: Text = ""
    priority: Priority
    faculty: Text | None = None
    description: Text | None = None
    color: Text | None = None
    type: Text | None = None
    updated_at: AwareDatetime | None = None
    units: list[Unit] = Field(max_length=100)


class Task(Model):
    id: ID
    title: Title
    description: Text = ""
    subject_id: ID | Literal[""] | None = None
    milestone_id: ID | Literal[""] | None = None
    date: Date | Literal[""] | None = None
    time: ClockTime | Literal[""] | None = None
    effort: int = Field(ge=0, le=1440)
    priority: Priority
    status: TaskStatus
    category: Text | None = None
    completed_on: Date | None = None
    created_at: AwareDatetime | None = None
    updated_at: AwareDatetime | None = None

    @model_validator(mode="after")
    def valid_deadline(self):
        if self.time and (not self.date or self.time.tzinfo is not None):
            raise ValueError("A deadline time requires a date and is local to the student")
        return self


class Session(Model):
    feedback: dict | None = None
    blocked_by: list[str] = Field(default_factory=list)
    planning_source: Annotated[str, StringConstraints(max_length=128)] | None = None
    partial: bool = False
    id: ID
    title: Title
    date: Date
    start: int = Field(ge=0, lt=1440)
    end: int = Field(gt=0, le=1440)
    category: Text
    task_id: ID | Literal[""] | None = None
    subject_id: ID | Literal[""] | None = None
    milestone_id: ID | Literal[""] | None = None
    priority: Priority
    status: SessionStatus
    notes: Text = ""
    actual_minutes: int | None = Field(default=None, ge=0, le=1440)
    override_window: bool = False
    complete: bool = False
    completed_on: Date | None = None
    source: Literal["manual", "advisor"] = "manual"
    planned_minutes: int | None = Field(default=None, gt=0, le=1500)

    @model_validator(mode="after")
    def valid_interval(self):
        if self.start >= self.end:
            raise ValueError("Session interval is invalid")
        return self


class Event(Model):
    id: ID
    title: Title
    date: Date
    start: int | None = Field(default=None, ge=0, lt=1440)
    end: int | None = Field(default=None, ge=0, lt=1440)
    ends_next_day: bool = False
    category: Literal["Exam", "Deadline", "Other"]
    subject_id: ID | Literal[""] | None = None
    description: Text = ""

    @model_validator(mode="after")
    def valid_interval(self):
        if self.end is not None and (self.start is None or (not self.ends_next_day and self.end <= self.start)):
            raise ValueError("Event interval is invalid")
        if self.ends_next_day and self.end is None:
            raise ValueError("Overnight event requires an end")
        return self


class LearningActivity(Model):
    requires: list[ID] = Field(default_factory=list, max_length=24)
    recommended: list[ID] = Field(default_factory=list, max_length=24)
    activity_id: ID | None = None
    phase: Title
    module: Title
    topic: Title
    subtopic: Title
    title: Title
    concepts: list[Title] = Field(min_length=1, max_length=5)
    objective: Title
    minutes: int = Field(ge=15, le=720)
    exercise: Title
    outcome: Title
    criteria: Title


class Milestone(Model):
    lessons: list[LearningActivity] = Field(default_factory=list, max_length=60)
    roadmap_goal: str | None = None
    roadmap_direction: str | None = None
    origin: Literal["manual", "advisor"] = "manual"
    earliest: Date | None = None
    id: ID
    title: Title
    objective: Text = ""
    skills: list[Title] = Field(max_length=100)
    effort: int = Field(ge=0, le=100000)
    status: Literal["Upcoming", "Current", "Blocked", "Completed"]
    date: Date | None = None
    concepts: list[Text] = Field(default_factory=list, max_length=100)
    practice: list[Text] = Field(default_factory=list, max_length=100)
    project: Text = ""
    criteria: list[Text] = Field(default_factory=list, max_length=100)
    prerequisites: list[ID] = Field(default_factory=list, max_length=100)


    def matches_career(self, career: Career | None) -> bool:
        if self.origin != "advisor" or self.roadmap_goal is None or career is None:
            return True
        direction = career.role or career.goal or career.primary
        return (self.roadmap_goal.strip().casefold() == (career.primary or "").strip().casefold()
                and (self.roadmap_direction or "").strip().casefold() == (direction or "").strip().casefold())


class EventDetails(Model):
    title: Title
    # The Java issue payload carries historical snapshots of changing profile sections.
    before: str | dict[str, object] | None = None
    after: str | dict[str, object] | None = None


class Issue(Model):
    id: ID
    kind: EventKind
    task_id: ID | Literal[""] | None = None
    session_id: ID | Literal[""] | None = None
    created_at: AwareDatetime
    resolved_at: AwareDatetime | None = None
    details: EventDetails


class Context(Model):
    version: Literal[1]
    student_id: ID
    generated_at: AwareDatetime
    revision: Revision
    student: Student
    subjects: list[Subject] = Field(max_length=500)
    tasks: list[Task] = Field(max_length=2000)
    sessions: list[Session] = Field(max_length=5000)
    events: list[Event] = Field(max_length=2000)
    milestones: list[Milestone] = Field(max_length=1000)
    open_issues: list[Issue] = Field(max_length=2000)
    skill_targets: dict[Title, Proficiency]

    @model_validator(mode="after")
    def unique_records(self):
        if not 1900 <= self.generated_at.year <= 2199:
            raise ValueError("Context generation timestamp is outside the supported calendar")
        topics = [topic for subject in self.subjects for unit in subject.units for topic in unit.topics]
        for collection in (self.subjects, self.tasks, self.sessions, self.events, self.milestones, self.open_issues, topics):
            if len({record.id for record in collection}) != len(collection):
                raise ValueError("Duplicate context record identifier")
        return self


class ConversationTurn(Model):
    role: Literal["STUDENT", "ADVISOR"]
    content: Annotated[str, StringConstraints(min_length=1, max_length=2400)]


class RecordedMove(Model):
    title: Title
    explanation: Text


class Parameters(Model):
    rolling: bool = False
    recent_moves: list[RecordedMove] = Field(default_factory=list, max_length=12)
    history: list[ConversationTurn] = Field(default_factory=list, max_length=6)
    start_date: Date | None = None
    end_date: Date | None = None
    target_date: Date | None = None
    career_focus: Title | None = None
    custom_skills: list[Title] = Field(default_factory=list,max_length=12)
    locked_session_ids: list[ID] = Field(default_factory=list, max_length=5000)
    unavailable: dict[Date, Annotated[list[Window], Field(max_length=12)]] = Field(default_factory=dict, max_length=31)
    strict_windows: bool = False
    event_ids: list[ID] = Field(default_factory=list, max_length=30)
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=3000)] | None = None
    requested_plan: Literal["roadmap", "study_plan"] | None = None

    @model_validator(mode="after")
    def horizon(self):
        if self.end_date and not self.start_date:
            raise ValueError("An end date requires a start date")
        if self.end_date and self.start_date and not 0 <= (self.end_date - self.start_date).days < 90:
            raise ValueError("Study horizon must be between 1 and 90 days")
        return self


class Request(Model):
    request_id: UUID
    contract_version: Literal[1]
    context: Context
    parameters: Parameters = Field(default_factory=Parameters)


class Reference(Model):
    kind: Literal["task", "subject", "topic", "milestone", "session", "event", "issue"]
    id: ID


class ProposedMilestone(Model):
    lessons: list[LearningActivity] = Field(default_factory=list, max_length=60)

    @model_validator(mode="after")
    def validate_lessons(self):
        if self.lessons:
            titles = [lesson.title for lesson in self.lessons]
            if len(set(titles)) != len(titles) or len({lesson.phase for lesson in self.lessons}) != 1:
                raise ValueError("Use distinct activities in one phase per milestone")
            if sum(lesson.minutes for lesson in self.lessons) != self.estimated_minutes:
                raise ValueError("Activity durations must add up to the milestone estimate")
            self.activities = titles
        return self

    id: ID
    title: Title
    description: Title
    skills: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]] = Field(min_length=1, max_length=12)
    prerequisites: list[ID] = Field(max_length=15)
    estimated_minutes: int = Field(ge=15, le=60000)
    earliest_date: Date
    latest_date: Date
    priority: Priority
    criteria: list[Title] = Field(min_length=1, max_length=8)
    activities: list[Title] = Field(default_factory=list, max_length=60)
    explanation: Title


class ProposedSession(Model):
    activity_id: ID | None = None
    id: ID
    title: Title
    date: Date
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    planned_minutes: int = Field(ge=1, le=720)
    category: Literal["Academic", "Assignment", "Examination", "Career", "Revision", "Project", "Other"]
    priority: Priority
    subject_id: ID | None = None
    task_id: ID | None = None
    milestone_id: ID | None = None
    source: Reference
    objective: Title
    explanation: Title


class Change(Model):
    operation: Literal["ADD", "MOVE", "CANCEL"]
    source_session_id: ID | None = None
    session: ProposedSession | None = None
    explanation: Title

    @model_validator(mode="after")
    def consistent(self):
        if (self.operation != "ADD") != (self.source_session_id is not None):
            raise ValueError("Only moves and cancellations require a source session")
        if (self.operation == "CANCEL") == (self.session is not None):
            raise ValueError("Adds and moves require a session and cancellations cannot include one")
        return self


class Proposal(Model):
    proposal_id: UUID
    type: Literal["roadmap", "study_plan", "replan", "journey"]
    contract_version: Literal[1]
    context_revision: Revision
    created_at: AwareDatetime
    explanation: Text
    milestones: list[ProposedMilestone] = Field(default_factory=list, max_length=15)
    changes: list[Change] = Field(default_factory=list, max_length=100)
    event_ids: list[ID] = Field(default_factory=list, max_length=30)
    assumptions: list[Text] = Field(default_factory=list, max_length=20)
    retired_milestone_ids: list[ID] = Field(default_factory=list, max_length=1000)


class VerifyRequest(Request):
    proposal: Proposal


class Finding(Model):
    rule: str
    explanation: str
    records: list[ID] = Field(default_factory=list)
    correction: str | None = None


class Verification(Model):
    valid: bool
    violations: list[Finding]
    warnings: list[Finding]


class PlanningGoal(Model):
    category: Literal["academic", "career", "constraint", "preference"]
    requirement: Text
    source: Reference | None = None
    mandatory: bool
    state: Literal["completed", "active", "blocked"] = "active"
    remaining_minutes: int | None = None


class Analysis(Model):
    goals: list[PlanningGoal] = Field(default_factory=list,max_length=100)
    subject_workloads: list[dict] = Field(default_factory=list)
    academic_priorities: list[str]
    career_priorities: list[str]
    skill_gaps: list[str]
    urgent_tasks: list[ID]
    deadlines: list[Reference]
    completed_tasks: int
    pending_tasks: int
    commitments: int
    weekly_minutes: int
    missing_information: list[str]
    assumptions: list[str]
    workload_conflicts: list[str]


class Unscheduled(Model):
    source: Reference
    remaining_minutes: int


class AdvisorAnswer(Model):
    answer: Annotated[str, StringConstraints(min_length=1, max_length=2400)]
    references: list[Reference] = Field(max_length=16)
    next_actions: list[Title] = Field(max_length=6)
    clarifications: list[Title] = Field(max_length=6)
    warnings: list[Title] = Field(max_length=8)
    route: Literal["answer", "roadmap", "study_plan"]


class CareerImpact(Model):
    retain_milestone_ids: list[ID]
    review_milestone_ids: list[ID]
    explanation: Title


class Trace(Model):
    node: str
    started_at: AwareDatetime
    finished_at: AwareDatetime
    duration_ms: int


class Execution(Model):
    workflow: Operation
    started_at: AwareDatetime
    finished_at: AwareDatetime
    duration_ms: int
    llm_calls: int
    input_tokens: int | None = None
    output_tokens: int | None = None
    correction_attempts: int
    nodes: list[Trace]


class ConstraintDraft(Model):
    kind: Literal["commitment", "assignment", "exam", "deadline", "progress", "career_goal", "career_preference", "subject_workload",
                  "recurring_availability", "move_session", "replan"] = "commitment"
    record_id: ID | None = None
    weekday: Weekday | None = None
    match_quality: Literal["exact", "alias", "approximate", "unresolved"] | None = None
    candidates: list[Title] = Field(default_factory=list, max_length=8)
    requires_confirmation: Literal[True] = True
    actionable: bool = True
    end_date: Date | None = None
    required_days: Annotated[int, Field(ge=1, le=90)] | None = None
    priority: Literal["High", "Normal", "Low"] | None = None
    outcome: Literal["completed", "partial", "missed"] | None = None
    subject_id: ID | None = None
    duration: Annotated[int, Field(ge=1, le=1440)] | None = None
    title: Title | None
    date: Date | None
    start: Annotated[int, Field(ge=0, le=1439)] | None
    end: Annotated[int, Field(ge=1, le=1440)] | None
    clarification: Annotated[str, StringConstraints(max_length=400)]


class Result(Model):
    interpretation: ConstraintDraft | None = None
    interpretations: list[ConstraintDraft] = Field(default_factory=list, max_length=6)
    suggested_roles: list[Title] = Field(default_factory=list, max_length=6)
    impact: dict | None = None
    request_id: UUID
    outcome: Literal["valid", "partial", "clarification_required", "infeasible", "verification_failed", "unchanged"]
    analysis: Analysis
    proposal: Proposal | None = None
    advisor: AdvisorAnswer | None = None
    career_impact: CareerImpact | None = None
    verification: Verification | None = None
    unscheduled: list[Unscheduled] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    clarifications: list[str] = Field(default_factory=list)
    execution: Execution

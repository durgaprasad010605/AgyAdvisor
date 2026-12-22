# AgyAdvisor

**Intelligent Academic Advisor Using Agentic AI**

AgyAdvisor helps students answer three questions. What should I study today? How do I fit career preparation around exams? If I fall behind, what can move without putting another deadline at risk?

A student can import a syllabus, set study hours, choose a career path and review a proposed schedule. After a missed session or a change in availability, the system can propose a revised plan. The student decides whether to apply it.

[Run with Docker](#run-with-docker) · [Student walkthrough](#student-walkthrough) · [Architecture](#architecture) · [Algorithms](#algorithms) · [Testing](#testing) · [Troubleshooting](#troubleshooting) · [Original README and build stages](BUILD_STAGES.md)

The archived README preserves the development history, including earlier designs and stage-specific instructions. Use this guide for the current application.

## Student walkthrough

Consider a student studying Computer Networks who also wants to become a Java Full Stack Developer. They can study between 6 PM and 9 PM, with a daily limit of 120 minutes. Their exam is approaching.

1. **Register and finish onboarding.** Enter academic information, career interests, skills, availability and priorities. Check the time zone in Settings before planning.
2. **Open Subjects.** Add courses manually or import a syllabus PDF. Check the subjects, semester, units and individual topics. Correct mistakes before saving. For a backlog, select the earlier semester's courses and give them a new preparation target.
3. **Record deadlines.** Add exams, assignments and busy times. A subject's preparation target tells the planner when study should finish. An exam is a separate calendar event.
4. **Choose a career goal.** Selecting Java Full Stack Developer identifies Web Development as the field. Java and Spring Boot are included. Choose React for the frontend and MySQL for the database, or leave tool choices open. Record existing skills separately.
5. **Set study hours.** Select active days, time windows, daily limits and session length. The 6–9 PM preset replaces windows on selected days and caps each at 180 minutes. A smaller daily limit still applies.
6. **Open Make a plan.** Review subject workloads, your role and available time. Generate a proposal. Inspect warnings, remaining work and proposed session times before approving.
7. **Study and check in.** Record completed, partial or missed work. Use Adjust plan to review replacements. Lock times that must stay fixed.

### An example day

| Local time | Proposed activity | Why |
|---|---|---|
| 6:00–6:45 PM | Network routing | Upcoming exam |
| 6:45–7:30 PM | Practice problems | Apply the topic |
| 7:30–8:00 PM | Finish an assignment | Due tomorrow |
| 8:00–9:00 PM | Free | The 120-minute daily limit is reached |

This example illustrates the difference between a **window** and a **budget**. The window specifies when studying is allowed. The budget specifies how many minutes may be used. If only 45 minutes of work remain, the planner can leave the rest free.

Suppose 30 minutes of the assignment remain unfinished. The planner checks available slots before the deadline. If the normal budget is insufficient, it may suggest a specific date, time and increase. A suggestion for extra time does not book the slot. Review the proposed change and update availability where necessary.

## Where to find each feature

| Page | Route | What students do |
|---|---|---|
| Today | `/overview` | See upcoming work, progress and check-ins |
| Make a plan | `/planning-setup` | Combine subject requirements, career direction and study hours |
| Subjects | `/subjects` | Manage courses, PDF imports, topics, exams and study goals |
| Tasks | `/tasks` | Track assignments, effort, priority and deadlines |
| Planner | `/planner` | Review daily sessions, timing and completion |
| Calendar | `/calendar` | View study sessions alongside dated commitments |
| Career | `/career` | Follow milestones, prerequisites and skill goals |
| Advisor | `/advisor` | Ask about the plan or describe a change |
| Adjust plan | `/replanning` | Review disruptions, lock sessions and decide on changes |
| Progress | `/analytics` | Compare recorded study activity with goals |
| Settings | `/settings` | Update profile, career, skills, time zone and study preferences |

## Architecture

Three services divide responsibility. React displays the workspace. Spring Boot authenticates the student, owns database access and coordinates planning jobs. Python analyzes a student-specific snapshot and returns proposed changes.

```mermaid
flowchart LR
    Browser[Student browser] --> UI[React served by Nginx or Vite]
    UI -->|/api| Spring[Spring Boot]
    Spring <-->|JPA and JDBC| DB[(MySQL)]
    Spring -->|Password recovery| Mail[Gmail SMTP]
    Spring -->|Authenticated internal HTTP| Python[FastAPI]
    Python --> Graph[LangGraph workflow]
    Graph --> Solver[OR-Tools CP-SAT]
    Graph --> Rules[Local curricula and verification]
    Graph -->|When configured| Provider[Gemini or Groq]
    Python --> PDF[Isolated PDF reader]
```

### Technology choices

| Layer | Technologies | Responsibility |
|---|---|---|
| Browser | React 19, TypeScript, React Router | Components, typed data, navigation and forms |
| Interface | CSS, Tailwind CSS, Lucide, Framer Motion, Recharts | Layout, icons, transitions and charts |
| Frontend tooling | Node.js 22, Vite 7, npm, Vitest, ESLint | Development server, production bundle and checks |
| Application API | Java 17, Spring Boot 3.5, Maven | REST controllers, validation, transactions and scheduled work |
| Identity | Spring Security, JWT, CSRF protection, Spring Mail | Login sessions and password recovery |
| Storage | MySQL 8, Spring Data JPA, JdbcTemplate, HikariCP | Account persistence, workspace queries and connection pooling |
| Planning API | Python 3.13, FastAPI, Uvicorn, Pydantic | Internal endpoints, typed requests and validated results |
| Planning logic | LangGraph, Google OR-Tools, Python graphlib | Workflow decisions, dependency ordering and scheduling |
| AI providers | Google Gen AI SDK, HTTPX | Gemini and Groq requests when configured |
| Document processing | pypdfium2, Pillow, psutil, optional Tesseract | Extract text, render sparse pages and monitor the reader process |
| Deployment | Docker Compose, multi-stage images, Nginx | Build services, proxy browser requests and check readiness |

Exact dependencies are in [package.json](frontend/package.json), [package-lock.json](frontend/package-lock.json), [pom.xml](backend/pom.xml) and [requirements.txt](ai-service/requirements.txt).

## How the agentic workflow works

AgyAdvisor uses **bounded, human-supervised agentic AI**. It observes changes, chooses a workflow, uses tools, checks results and proposes actions. The strongest example is a background replan initiated by a recorded change, without requiring a new chat prompt.

The graph contains specialized processing steps inside one coordinated system. These steps do not each run an independent AI agent. The project uses pretrained models and stored student feedback. It does not train a neural network or reinforcement-learning policy on student records.

```mermaid
flowchart TD
    A[Student request or scheduled scan] --> B[Spring loads current workspace]
    B --> C[Analyze goals and constraints]
    C --> D{What is needed?}
    D -->|Question| E[Advisor response or clarification]
    D -->|Career| F[Generate roadmap]
    D -->|Schedule| G[Allocate sessions]
    D -->|Disruption| H[Find affected work]
    H --> G
    F --> I[Verify proposal]
    G --> I
    I -->|Repair possible within budget| J[Repair and recheck]
    J --> I
    I -->|Insufficient information or capacity| K[Explain gaps]
    I -->|Valid or verified partial proposal| L[Student review]
    L -->|Approve| M[Check current revision and apply]
    L -->|Reject| N[Keep existing plan]
    M --> O[Track progress and new events]
    O --> A
```

### From a button click to a saved plan

1. React sends a request through the same-origin `/api` proxy. Spring derives the user from the authenticated session.
2. Spring records a planning request, checks for duplicate or active work and builds a snapshot of goals, subjects, availability, progress and commitments.
3. FastAPI validates the request. LangGraph routes it to the advisor, roadmap, study plan, combined journey or replanning flow.
4. The service prepares work items, calls the appropriate tools and verifies the result. Repair attempts are bounded. Some provider paths use a single pass.
5. Spring checks that the proposal belongs to the expected request and workspace revision. The frontend reads job status and displays the result.
6. An approved proposal can update milestones and sessions. Changes in the workspace can invalidate an older proposal. The calendar reads persisted workspace data.

**Job success and plan approval mean different things.** A successful job can return a pending proposal, a partial result, a clarification or no changes. A partial plan can contain valid sessions while some work remains unscheduled. Inspect the remaining workload before accepting.

### Background monitoring

[ReplanningSignals.java](backend/src/main/java/com/agyadvisor/planning/ReplanningSignals.java) runs scheduled checks. An elapsed session can be flagged for confirmation. Inactivity alone does not prove the student missed it. Recorded events such as incomplete work, changed availability, a new commitment or a deadline change can trigger analysis.

The planner tries to preserve unaffected sessions. Spring tracks pending work and throttles repeated failures. Only run one copy of the background scheduler against a shared development database unless you have explicitly coordinated the workers.

## Algorithms

### 1. Constraint programming with CP-SAT

[Scheduling code](ai-service/app/scheduling.py) builds candidate study slots and asks Google OR-Tools to choose a feasible combination. CP-SAT combines constraint programming with techniques for solving Boolean satisfiability problems.

For each candidate slot `i`, the solver creates a binary decision variable `xᵢ`. A value of 1 means the slot is selected. A value of 0 leaves it out.

- **Daily capacity** — the sum of selected durations must fit the day's remaining budget after existing study commitments.
- **No overlap** — optional intervals prevent simultaneous sessions. Existing bookings and unavailable periods exclude conflicting candidates.
- **Work limits** — assigned minutes cannot exceed remaining demand. Subject preparation blocks can require distinct days.
- **Time rules** — candidates respect deadlines, earliest dates and explicit study windows. The planner avoids assigning new career sessions on exam days.
- **Preferences** — priority, urgency, ranking, preferred times, preferred days and academic/career balance affect the score. Smaller penalties discourage fragmented or unnecessarily late sessions.

Conceptually the solver maximizes `Σ xᵢ × (rewardᵢ × minutesᵢ − penaltiesᵢ)` subject to those rules. The score ranks feasible alternatives. It is not a prediction of marks.

The current allocator considers up to 18 work items and limits selected options to 95 per run. It uses a three-second search budget and can retry for four seconds if the solver reports an unknown result. A feasible answer may arrive without proof of optimality. Long syllabi need multiple planning windows.

### 2. Dependency graphs and topological ordering

A directed edge means one activity depends on another. For example, Java and SQL support Spring Boot, browser fundamentals support React, and both branches lead to integration.

```mermaid
flowchart LR
    Java --> Spring[Spring Boot]
    SQL[SQL and MySQL] --> Spring
    Web[HTML and CSS] --> React
    Spring --> Project[Full stack integration]
    React --> Project
```

[Journey logic](ai-service/app/journey.py) uses Python's `TopologicalSorter` to put prerequisites before dependent activities. [Dependency checks](ai-service/app/dependencies.py) help identify missing, circular or incorrectly ordered prerequisites. A cycle means no valid order exists until the requirements are corrected.

### 3. Adaptive replanning

[Replanning code](ai-service/app/replanning.py) identifies affected sessions and searches for valid replacement slots. It favors preferred times and small moves from the original booking. This is a greedy heuristic. The broader allocator handles work that still needs time.

For an upcoming exam, the system can move eligible career work to a later day. It respects locked sessions and applicable deadlines. If no safe replacement exists, the student sees a gap or warning. The current repair step limits changes to existing sessions to keep a proposal manageable.

### 4. Career planning and natural language

- [Local language handling](ai-service/app/language.py) recognizes supported questions and changes using patterns and workspace records.
- [Role matching](ai-service/app/journey.py) uses normalized names, aliases, shared words and string similarity to suggest related paths. A broad field can contain several different roles.
- A supported Java full stack role can use a local curriculum with selected frontend and database tools. Custom combinations may require a provider or clarification.
- [Provider integration](ai-service/app/providers.py) requests structured learning content. [Curriculum checks](ai-service/app/curriculum.py) examine competency coverage and conflicting frameworks. A model can supply course content while the scheduler determines actual times.
- Pydantic checks data shapes. [Plan verification](ai-service/app/verification.py) checks proposed results against the student's planning constraints. Valid JSON alone cannot establish that a schedule is feasible.

### 5. Syllabus extraction

[PDF worker](ai-service/app/pdf_worker.py) · [Parser](ai-service/app/syllabus.py) · [Import controller](backend/src/main/java/com/agyadvisor/planning/SyllabusController.java)

1. The browser uploads a PDF to Spring. A SHA-256 fingerprint helps identify repeat uploads within the student's account. The parser version prevents an obsolete extraction from being reused as a current result.
2. Python reads pages in a separate process. PDFium extracts embedded text. Sparse pages can use OCR when Tesseract is installed. The standard Python Docker image does not install Tesseract.
3. The parser recognizes course codes, titles, semester markers, Roman or numeric units, wrapped text and reference sections. It preserves page references for review.
4. The student checks subject boundaries, edits one topic per line and marks known topics or extra practice. A printed course code alone cannot identify a subject. Distinct courses can share it.
5. Spring verifies source references and saves the confirmed subjects, units and topics. The saved requirements feed academic planning. If plan generation fails after confirmation, check Subjects before importing again.

A useful regression example is a ten-page JNTUA R23 document with five courses and five units each. Two courses share the printed code `23A05503`. The expected boundaries are five separate subjects and 25 units. Topic counts depend on punctuation and the student's edits. Always review unusual layouts, scanned pages and previous-semester material.

## Database and security

MySQL is the persistent record of student progress. The [baseline SQL](database/agyadvisor_database.sql) defines the schema. This table groups the tables by the questions they answer.

| Question | Tables |
|---|---|
| Who signed in and what did they enter? | `users`, `student_profile_sections`, `login_sessions`, `password_recoveries` |
| What career and skills are being developed? | `career_goals`, `student_skills`, `career_roadmaps`, `roadmap_milestones`, `milestone_prerequisites`, `milestone_skills` |
| What needs to be studied? | `subjects`, `syllabus_imports`, `syllabus_units`, `syllabus_topics`, `examinations`, `tasks` |
| When is work scheduled? | `daily_study_plans`, `study_sessions`, `calendar_events` |
| What advice was exchanged? | `advisor_conversations`, `advisor_messages` |
| What triggered planning and what was proposed? | `scheduling_issues`, `planning_requests`, `plan_proposals`, `proposed_session_changes`, `planning_notification_reads` |

A **subject** contains units and topics. A **task** gives work a status, effort and optional deadline. A **session** assigns time to work. A **milestone** describes a career outcome. A **proposal** is a reviewable set of changes. These distinctions explain why saving a syllabus does not immediately fill a calendar.

### Authentication and privacy

- Spring Security authenticates requests. The client uses a session cookie and obtains a CSRF token for writes. The frontend request helper is [api.ts](frontend/src/services/api.ts).
- New passwords use PBKDF2-HMAC-SHA256 with a salt and 600,000 iterations. The [password encoder](backend/src/main/java/com/agyadvisor/security/AccountPasswordEncoder.java) also checks existing bcrypt hashes.
- Password recovery uses a five-minute email OTP followed by a separate five-minute reset window. Gmail SMTP uses authenticated STARTTLS on port 587.
- Spring restricts workspace access to the current account. Python receives planning context from Spring and does not need MySQL credentials.
- Internal planning routes require a shared service token. Provider keys belong to the Python service. Keep credentials out of the browser bundle, source control, screenshots and logs.
- When a provider is enabled, selected planning information may leave the machine. PDF assistance can send a limited excerpt of unassigned text if requested. Use local mode and leave assistance off for private documents.
- The supplied deployment is for local use. Public hosting requires a separate deployment review covering HTTPS, secure cookies, network access, secret storage, backups and data handling.

## Run with Docker

### 1. Prepare the host

Install Docker Desktop with Linux containers, Docker Compose v2, MySQL Server and MySQL Workbench. The schema targets MySQL 8.0.16 or later. Workbench is a client. The MySQL Server service must be running.

Run commands from the repository root, the directory containing [compose.yaml](compose.yaml). The examples use Windows PowerShell. The Docker setup does not require local Java, Python or Node installations.

### 2. Choose the correct database setup

**Existing installation** — keep your existing database and root `.env`. Back up the schema and data before any change. Inspect the active connection in Workbench first.

```sql
SELECT @@hostname AS server_name, @@port AS port, VERSION() AS mysql_version;
USE agyadvisor_db;
SELECT DATABASE() AS active_schema;
SELECT table_name, table_type
FROM information_schema.tables
WHERE table_schema = DATABASE()
ORDER BY table_name;

SELECT table_name, column_name, column_type
FROM information_schema.columns
WHERE table_schema = DATABASE()
  AND ((table_name = 'study_sessions'
        AND column_name IN ('planning_source', 'learning_feedback', 'unconfirmed_at'))
    OR (table_name = 'syllabus_topics' AND column_name = 'learning_details')
    OR table_name IN ('syllabus_imports', 'planning_notification_reads'))
ORDER BY table_name, ordinal_position;
```

| Database state | Action |
|---|---|
| Brand-new installation | Create an empty `agyadvisor_db` schema in Workbench. Run the complete [baseline](database/agyadvisor_database.sql) once against that empty schema. |
| Older or partially installed workspace | Compare tables and constraints with the baseline. Consult the [archived upgrade instructions](BUILD_STAGES.md#manual-mysql-workbench-execution) before choosing any SQL. |
| Stage 4.2 workspace missing PDF support | Review and execute [stage_4_3.sql](database/stage_4_3.sql) manually. It adds import reviews, topic learning details, planning sources and notification reads. |
| Stage 4.3 workspace missing feedback or reconciliation fields | Review and execute [stage_5.sql](database/stage_5.sql) manually, then verify the fields and `ix_session_reconcile` index. |
| Current schema | No migration is needed merely to launch or rebuild Docker. |

Stop application writers during a manual migration. Execute the entire applicable script and check Workbench's action output for errors. Never replay the fresh baseline on a populated database. Spring uses `ddl-auto=validate` and disables SQL initialization. Docker does not automatically migrate the schema.

### 3. Configure the root environment

For a new checkout, create the file only if it does not exist.

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item .env.example .env }
```

Open `.env` locally and replace the placeholders from [.env.example](.env.example). Do not overwrite working credentials. A typical local database URL is `jdbc:mysql://127.0.0.1:3306/agyadvisor_db`. Retain any required JDBC options from your installation.

| Variable | Meaning |
|---|---|
| `DB_URL`, `DB_USER`, `DB_PASSWORD` | Existing MySQL endpoint and application account. Keep credentials separate from the URL. |
| `JWT_SECRET` | Base64 encoding of at least 32 random bytes for signing login tokens. |
| `OTP_SECRET` | Independent Base64 key of at least 32 random bytes for password recovery. |
| `AI_SERVICE_TOKEN` | Private token shared by Spring and Python. Use at least 32 random characters. |
| `SECURE_COOKIES` | Set `false` for local loopback HTTP. Use `true` with HTTPS. |
| `MAIL_USERNAME`, `MAIL_APP_PASSWORD` | Authenticated Gmail address and app password for recovery mail. |
| `MAIL_FROM`, `MAIL_FROM_NAME` | Use the authenticated Gmail address and an optional display name. The default name is AgyAdvisor Support. |
| `AI_SERVICE_URL` | Native Spring-to-Python URL, normally `http://127.0.0.1:8000`. Compose sets this inside the shared network. |
| `AI_CONNECT_TIMEOUT_SECONDS`, `AI_READ_TIMEOUT_SECONDS` | Spring connection and response timeouts. Allow enough time for Python's workflow to finish. |
| `AI_TIMEOUT_SECONDS`, `AI_WORKFLOW_TIMEOUT_SECONDS` | Provider request and workflow time budgets. |
| `AI_MAX_RETRIES`, `AI_MAX_CORRECTIONS`, `AI_MAX_CONCURRENT_REQUESTS` | Bound retries, repairs and active requests. Some workflows restrict attempts further. |
| `CORS_ALLOWED_ORIGINS` | Normally empty for the bundled same-origin proxy. Specify exact origins if deploying a separate browser origin. |
| `SYLLABUS_MAX_BYTES`, `SYLLABUS_MAX_PAGES` | Default reader limits are 12 MiB and 300 pages. Browser and proxy limits also apply. |
| `APP_PLANNING_SCHEDULED_SCANS` | Enables background checks by default. Set `false` for an isolated diagnostic run if necessary. |
| `APP_PLANNING_NEW_ACTIVITY_ONLY` | When enabled, limits background processing to recent activity since startup. |

For a **new** installation, run the following locally once per secret. Store each generated value separately. Changing existing keys can invalidate sessions or recovery challenges.

```powershell
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes); [Convert]::ToBase64String($bytes) }
finally { $rng.Dispose() }
```

### 4. Choose the AI mode

For a first run without external AI requests, set these values in the root file.

```dotenv
AI_PRIMARY_PROVIDER=none
AI_SECONDARY_PROVIDER=none
AI_PROVIDER_FALLBACK_ENABLED=false
```

Local mode supports deterministic scheduling, verification, supported career paths and local language handling. Open-ended questions and unfamiliar roles may require clarification or a configured provider.

For provider-assisted planning, choose `gemini` or `groq` as `AI_PRIMARY_PROVIDER` and supply the corresponding `GEMINI_API_KEY` and `GEMINI_MODEL` or `GROQ_API_KEY` and `GROQ_MODEL`. See the example file for model identifiers and `GROQ_BASE_URL`. Model availability and quota depend on the provider account. A sample model name cannot establish access.

Set `AI_SECONDARY_PROVIDER` and `AI_PROVIDER_FALLBACK_ENABLED` deliberately. Enabling fallback can send a request to another provider. The budget suffixes `RPM`, `RPD`, `TPM` and `TPD` mean requests or tokens per minute or day. `CONCURRENCY` caps parallel calls and `OUTPUT` limits output tokens. Local limits do not increase provider quotas.

### 5. Start and inspect

```powershell
docker compose config --quiet
docker compose up --build -d
docker compose ps
```

Open [AgyAdvisor](http://127.0.0.1:5173). Use one hostname consistently while signed in. Cookies for `localhost` and `127.0.0.1` are separate. Avoid sharing the output of an unrestricted `docker compose config` because resolved secrets can appear there.

**Why port 5173 appears on the AI container** — the three services share a network namespace. The AI service owns the published loopback port. Nginx listens on 8081 in that namespace and serves the frontend. It forwards `/api` to Spring on 8080. Spring calls FastAPI on 8000. Only the frontend port is published to the host.

The backend image rewrites a local MySQL hostname in `DB_URL` to `host.docker.internal` at startup. It retains the database name, port and JDBC options. MySQL remains on Windows. Student data persists outside the containers. Keep normal MySQL backups.

### Daily commands

```powershell
# Follow service logs. Ctrl+C stops following the output.
docker compose logs -f --tail 100 backend ai-service frontend

# Check the browser proxy and the API without logging in.
curl.exe -s -o NUL -w "%{http_code}" http://127.0.0.1:5173/api/auth/csrf

# Check Python readiness from inside the shared network.
docker compose exec -T backend curl -fsS http://127.0.0.1:8000/ready

# Stop temporarily, then restart the same containers.
docker compose stop
docker compose start

# Rebuild after source changes or recreate after changing environment values.
docker compose up --build -d --wait

# Remove the application containers and Compose network when finished.
docker compose down
```

Service startup follows AI readiness, Spring readiness and frontend readiness. The restart policy is `unless-stopped`. A healthy stack establishes that the checks respond. Test a real login, plan and recovery email separately when those capabilities matter.

## Run without Docker

For Windows development, use JDK 17, Maven, Python 3.13 and Node.js 22.12 or newer in the Node 22 line. Keep the same root environment and MySQL database. Stop the Compose stack first to avoid duplicate schedulers and port conflicts. Open three terminals at the repository root.

**Terminal 1 — Python**

```powershell
cd ai-service
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

**Terminal 2 — Spring Boot**

```powershell
cd backend
mvn spring-boot:run
```

**Terminal 3 — React**

```powershell
cd frontend
npm.cmd ci
npm.cmd run dev
```

After the first installation, repeat only the startup commands unless dependencies change. Vite forwards `/api` to Spring. Spring imports the root environment as properties and Python reads it with python-dotenv. Restart native processes after changing their configuration.

For a **frontend-only preview**, run `npm.cmd run dev -- --mode preview` from `frontend` instead. Preview state is temporary and some routes are hidden. Use the full application to verify authentication, storage, planning and approval.

## API and code navigation

The browser talks to Spring. Internal FastAPI routes use bearer authentication and are intended for the backend. Never put the internal token in frontend JavaScript.

| Spring endpoint | Purpose |
|---|---|
| `GET /api/auth/csrf` | Obtain the CSRF token for a write |
| `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` | Create an account, sign in and read session identity |
| `POST /api/auth/forgot-password`, `/resend-otp`, `/verify-otp`, `/reset-password` under the same prefix | Password recovery |
| `GET /api/me/profile`, `PUT /api/me/career`, `PUT /api/me/availability` | Read profile and update planning inputs |
| `GET /api/workspace`, `GET /api/workspace/context` | Workspace snapshot and planning context |
| `POST /api/workspace/syllabus`, `GET /api/workspace/syllabus/{id}` | Upload a PDF and poll extraction status |
| `POST /api/workspace/syllabus/{id}/confirm` | Save reviewed subjects |
| `POST /api/workspace/journey` | Save planning setup and request a combined plan |
| `POST /api/workspace/ai`, `GET /api/workspace/ai` | Submit and retrieve planning jobs |
| `POST /api/workspace/ai/{id}/approve` or `/reject` | Decide on a pending proposal |

Python exposes `/health` and `/ready`. Under `/internal/v1`, generation endpoints include `/journeys/generate`, `/roadmaps/generate`, `/study-plans/generate` and `/replans/generate`. Other routes include `/advisor/recommendations`, `/constraints/interpret`, `/proposals/verify` and `/syllabus/{key}`. See [main.py](ai-service/app/main.py) and [schemas.py](ai-service/app/schemas.py) for the current contracts.

### Suggested reading order

If you are learning the codebase, trace one planning request through these files.

| Step | Source | What to look for |
|---|---|---|
| 1 | [React routes](frontend/src/main.tsx) and [workspace state](frontend/src/context/WorkspaceContext.tsx) | Login, onboarding, data loading and saving |
| 2 | [Profile editors](frontend/src/features/profile/Sections.tsx) and [planning setup](frontend/src/components/JourneyDashboard.tsx) | How the UI collects role, tools, subjects and time |
| 3 | [Planning assistant](frontend/src/components/PlanningAssistant.tsx) | Job status, warnings, session changes and decisions |
| 4 | [Planning jobs](backend/src/main/java/com/agyadvisor/planning/PlanningJobs.java) and [client](backend/src/main/java/com/agyadvisor/planning/PlanningClient.java) | Request ownership, execution, service calls and failures |
| 5 | [Workflow](ai-service/app/workflow.py) | LangGraph nodes, conditional edges, generation and repair |
| 6 | [Scheduling](ai-service/app/scheduling.py) and [verification](ai-service/app/verification.py) | How candidates become checked sessions |
| 7 | [Planning application](backend/src/main/java/com/agyadvisor/planning/PlanningApplication.java) | How approved proposals become database changes |
| 8 | [Workspace service](backend/src/main/java/com/agyadvisor/planning/WorkspaceService.java) and [replanning signals](backend/src/main/java/com/agyadvisor/planning/ReplanningSignals.java) | How later changes trigger another planning cycle |

## Testing

Run these from the repository root after installing the native dependencies. Use a dedicated test configuration. Do not enable integration-test flags against a database containing real student records.

```powershell
Push-Location frontend
npm.cmd run lint
npm.cmd test
npm.cmd run build
Pop-Location

Push-Location ai-service
.\.venv\Scripts\python.exe -m pytest -q
Pop-Location

Push-Location backend
mvn test
Pop-Location

docker compose config --quiet
```

The [Python tests](ai-service/tests) exercise scheduling, local recommendations, provider handling, PDF parsing and verification. The [Java tests](backend/src/test) include opt-in MySQL and cross-service scenarios. Some integration tests commit synthetic records. Use a disposable schema and separate credentials. Consult the [build history](BUILD_STAGES.md) for the stage-specific test flags. Live provider checks may consume quota.

### Functional acceptance checklist

| Try this | Expected evidence |
|---|---|
| Register a test account, finish setup and sign in again | Profile and workspace survive reloading |
| Add three subjects in succession | All three remain visible in the subject list |
| Import a multi-course PDF with a repeated course code | Separate subjects and units, editable topics and retained source information |
| Select an earlier semester and save | Backlog work appears without changing the student's current semester |
| Choose Java Full Stack Developer, React and MySQL | Web Development is selected automatically. Revisiting the form restores tools. The proposed curriculum reflects the chosen stack. |
| Set a 6–9 PM window and a 60-minute daily limit | Proposed work stays within the window and remaining daily limit |
| Approve a test proposal | Planner and calendar reflect the approved times |
| Record partial completion and add an exam | Review remaining work, protected times and any capacity warnings |
| Reject a replacement proposal | Previously approved sessions remain intact |
| Test password recovery with an authorized test mailbox | The OTP arrives and the reset flow completes |

A local test verifies the local workflow. Claim live Gemini or Groq integration only after a genuine provider response has passed validation. A green readiness check alone is insufficient.

## Troubleshooting

| Symptom | Check first |
|---|---|
| Page unavailable on port 5173 | Check Docker Desktop and `docker compose ps`. Stop a second Vite process using the same port. |
| Browser reports API unavailable | Inspect frontend and backend logs together. Check `/api/auth/csrf`. A proxy error can indicate a startup or database problem. |
| MySQL connection refused | Confirm MySQL Server is running, the JDBC port and schema are correct, and the application account can connect from Docker Desktop. Keep the host database access restricted. |
| Login repeats or writes return 403 | Use one browser hostname. Verify the cookie mode and CSRF request. Check whether the session expired. |
| Recovery email missing | Check Gmail account, app password, sender address, OTP secret and outbound STARTTLS access. Inspect mail errors without printing credentials. |
| PDF import asks for Stage 4.3 | Check `syllabus_imports` on the actual configured server and inspect the other Stage 4.3 objects. Review Workbench errors before retrying. |
| Old or mixed PDF results | Upload again after deploying the updated parser. Check course headings, semester and topic boundaries. Use a text PDF if OCR is unavailable. |
| Planning request already running | Inspect active jobs and logs before submitting again. Use the application's stop action if appropriate. Avoid repeatedly triggering provider calls. |
| Planning job fails after Python returns 200 | Follow the same request in Spring logs. Check revision validation, proposal persistence and database constraints. |
| Provider unavailable or quota exhausted | Check provider selection, model, key, rate limits, timeouts and the actual error category. Respect retry guidance. Use local mode for independent scheduling tests. |
| Plan is partial | Compare outstanding minutes and prerequisite order with available days, exam dates and daily limits. A larger time window alone does not raise the daily budget. |
| Times look wrong | Compare profile time zone, enabled weekdays, saved windows, locked sessions and existing bookings. A settings change may require a new approved proposal. |

## Scope and limitations

AgyAdvisor supports planning decisions. Students remain responsible for reviewing extracted content, checking official exam dates and deciding whether suggested changes fit their circumstances. PDF layouts vary, solver searches are bounded and generated curricula require review. The application does not predict grades or guarantee academic or employment outcomes.

For the original project notes, historical verification results, schema evolution and stage-by-stage implementation instructions, see [BUILD_STAGES.md](BUILD_STAGES.md).

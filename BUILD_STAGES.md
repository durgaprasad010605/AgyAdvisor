# AgyAdvisor

**Intelligent Academic Advisor Using Agentic AI** is a student workspace for organizing coursework, study time, skills, and career preparation. Spring builds an authenticated student context from MySQL and calls the private Python planning service. Students review proposed changes in the workspace before applying them.

## Project structure

| Path | Purpose |
| --- | --- |
| `backend/` | Spring Boot, Java tests, and application configuration. |
| `frontend/` | React source, tests, styles, Vite configuration, and npm lockfile. |
| `database/` | Manual MySQL Workbench baseline. |
| `ai-service/` | Independent Python planning API, solver, verifier and synthetic evaluation cases. |
| `.env.example` | Placeholder configuration keys. Keep the real `.env` local. |
| `.vscode/` | Java editor settings for contributors using VS Code. |

### Development rule

Maintain this structure in future implementation stages. Update this README for architecture, setup, database, design, and status changes. Keep generated output, screenshots, temporary folders, reports, and duplicate files out of the repository. Maven and Vite use their standard local caches. Keep credential files out of Git and commit only placeholder values in `.env.example`. If Git already tracks a credential file, remove it from the index while keeping the local file, and rotate any exposed credentials.

Manage schema changes manually in MySQL Workbench. Use the current baseline for empty schemas and the applicable incremental SQL file for an existing installation. Keep Spring SQL initialization disabled and Hibernate in validation mode for database-backed startup.

## Start the application

### Docker Desktop on Windows

Start Docker Desktop in Linux container mode and keep the existing Windows MySQL service running. Run the Compose commands from the repository root. Keep your current root `.env` with the MySQL credentials, JWT and OTP secrets, Gmail settings, and AI provider settings. Compose supplies those values at runtime. Use the same `AI_SERVICE_TOKEN` for both services, with at least 32 characters. Set `SECURE_COOKIES=false` for local HTTP. Leave `CORS_ALLOWED_ORIGINS` empty for the same-origin frontend proxy.

Compose reuses the database named in `DB_URL`. The backend adapts a `localhost` or `127.0.0.1` JDBC host to `host.docker.internal` inside the container and keeps the port, database name, and connection options. Windows MySQL owns the persistent data and Spring validates the existing schema on startup. Apply any outstanding schema updates manually using the Workbench instructions below.

```powershell
docker compose config --quiet
docker compose up --build -d
docker compose ps
```

Open [AgyAdvisor](http://localhost:5173). Nginx serves the production frontend and proxies `/api/` to Spring using the original browser host and port. All three containers share a network namespace so Spring and Python can keep their loopback bindings. The only published port routes to Nginx.

```powershell
docker compose logs --tail 100 frontend backend ai-service
docker compose logs -f backend ai-service
docker compose down
docker compose up --build -d
```

- If port 5173 is in use, stop the local Vite process or change the published port in `compose.yaml`.
- If Spring reports a MySQL connection timeout, check that the Windows MySQL service listens on an interface reachable from Docker Desktop and that Windows Firewall allows that connection. If MySQL reports access denied, check whether the existing application account is allowed from the Docker connection host. Keep the grant limited to the application database and the necessary host.
- If the AI service is unhealthy, verify `AI_SERVICE_TOKEN` and the AI service logs. Check that the selected provider's model and key are configured in `.env` when using an external provider. The readiness probe checks local planning readiness without calling the provider.
- If sign-in fails locally, check the cookie setting and use the same URL throughout the session. For OTP delivery failures, check the Gmail App Password settings, OTP secret, and outbound SMTP access to port 587.
- After editing `.env`, run `docker compose up -d` to apply the new container environment. After changing code, run `docker compose up --build -d`.

### Run directly on Windows

Use JDK 17 or newer, Maven, and Node.js 22.12 or newer with npm. Apply the [Workbench schema instructions](#manual-mysql-workbench-execution) first. Configure database credentials and a Base64 JWT key in the root `.env`. For local HTTP only, use `SECURE_COOKIES=false`. From the project root, open separate terminals for Spring, Vite and the Python service.

Backend

```sh
cd backend
mvn spring-boot:run
```

Frontend

```sh
cd frontend
npm install
npm run dev
```

Run `npm install` once per checkout or after changes to the frontend dependency files. In Windows PowerShell, use `npm.cmd install` and `npm.cmd run dev` if its script execution policy blocks `npm.ps1`.

Open [AgyAdvisor](http://localhost:5173). Vite listens on loopback and forwards `/api` to the backend on port 8080. Protected routes require a session. Students with incomplete profiles resume setup at their last saved step. Students who finished setup land on Overview.

### Stage 4 database update

For an existing Stage 3.1 installation, run this script once in MySQL Workbench. Fresh installations use the consolidated schema. The added work reference is nullable. The prerequisite foreign key now permits links across roadmaps owned by the same student. The dependent milestone still has to belong to its recorded roadmap. MySQL commits each ALTER separately. Resume at the first failed statement if Workbench stops.

```sql
USE agyadvisor_db;

ALTER TABLE study_sessions ADD COLUMN planning_source VARCHAR(128) NULL;

ALTER TABLE milestone_prerequisites
  ADD INDEX ix_prereq_required_owner (user_id, prerequisite_id),
  DROP FOREIGN KEY fk_prereq_required,
  ADD CONSTRAINT fk_prereq_required_owner FOREIGN KEY (user_id, prerequisite_id)
    REFERENCES roadmap_milestones(user_id, id);

CREATE TABLE planning_notification_reads (
  user_id BIGINT NOT NULL,
  notification_key VARCHAR(100) NOT NULL,
  read_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (user_id, notification_key),
  CONSTRAINT fk_planning_notification_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;
```

### Stage 4 planning and validation

Schedule → Make a plan combines classwork and career practice. Today offers individual check-ins and a Select several option for past sessions. Individual check-ins still accept missed and partial feedback. Subject preparation credits distinct study dates. A recovery block applies only to the partial date it references. Saved work references also prevent repeat scheduling of already allocated topic and exam work. Sessions saved before Stage 4 may lack a reference.

Curated roadmaps cover the listed role suggestions in the profile, with skill exercises, effort estimates and completion criteria. A change of role can result in a single transition proposal covering retained milestones, new learning, obsolete future requirements and updated sessions. Approval archives only replaceable advisor milestones, preserves completed work and cancels only their eligible future advisor sessions. New prerequisite links stay within the same student ownership boundary.

Spring periodically looks for the end of an approved detailed schedule. When the remaining window falls within three days, it can request a new 14-day proposal after pending check-ins are addressed. Existing meaningful pending proposals and the daily request limit prevent repeated prompts. Pending decisions, check-ins, due assignments and upcoming exams appear on the Dashboard. Read receipts belong to the signed-in student.

The assistant answers supported factual queries from recorded context. The confirmation form supports commitments of up to 14 days, tasks, exams, deadline edits, feedback, career settings and subject workload changes. Profile and workspace changes go through the authenticated Spring API.

The solver rewards allocated minutes, earlier placement for urgent deadlines, priority, academic and career balance and preferred windows. It penalizes fragmented blocks and runs with a fixed seed and bounded search time. Replanning removes only the sessions identified by impact analysis, then scores potential moves by how far the time must shift. The independent verifier checks eligibility, dates, daily limits and overlap against the submitted context. Spring rechecks the context revision and ownership before writing approvals.

Run `python -m tests.evaluate --adaptive` from the Python service environment for console-only synthetic comparisons. The fixture uses the same two planned study days and one new commitment in all three arms. The static schedule leaves one overlap, full regeneration replaces two sessions, and adaptive replanning changes one while preserving the unaffected session. The two optimized schedules satisfy both study days with zero verified hard violations. These observations apply to this fixture. Timings vary by machine and run.

For Stage 4 integration testing, apply the schema to a disposable MySQL instance and use the existing test-only FastAPI server. Enable `RUN_WORKSPACE_MYSQL=true`, `RUN_AI_INTEGRATION=true`, `RUN_MYSQL_WORKFLOW=true`, `RUN_AI_RESTART=true` and `RUN_STAGE4_TRANSITION=true` for the full suite. The transition and restart scenario commits data to the configured database. Use isolated test credentials.

Stage 4 verification used MySQL 8.0.46 on a separate loopback instance. Both the incremental migration and the fresh 25-table baseline passed. Verification covered 31 Python tests, 13 Java suite tests plus an isolated Python-outage test, seven frontend tests, lint and production build. Authenticated browser smoke tests covered eight routes at 390, 768, 1024, 1366 and 1920 pixels. Separate HTTP checks confirmed rolling approval, provider-free full-day interpretation, three-day commitment deduplication and duplicate batch check-ins.

### Stage 5 prerequisite planning and daily check-ins

For an existing Stage 4.3 installation, back up MySQL and stop Spring before upgrading. Open [database/stage_5.sql](database/stage_5.sql) in MySQL Workbench on the intended server and execute the whole script. It selects `agyadvisor_db` and adds nullable session feedback, an overdue timestamp and a reconciliation index. Older installations must first complete the migrations through Stage 4.3 below. For a new database use [database/agyadvisor_database.sql](database/agyadvisor_database.sql) once. Restart the Python service, Spring and frontend using the existing commands.

Spring checks for overdue study sessions on startup and every 30 seconds. Confirm the outcome in Overview. Time passing alone never marks a session missed. Partial check-ins record minutes and selected concepts. A future booking can reserve time for a prerequisite, but only confirmed learning unlocks dependent work. Choose earlier saved topics when editing syllabus prerequisites. Review proposed schedule changes before approving them.

For the restart and recovery test, use an isolated MySQL database with the updated schema and the Python integration server. Set `RUN_MYSQL_WORKFLOW=true` and `RUN_STAGE5=true` in the backend test environment and run `mvn "-Dtest=MySqlWorkflowTest#reconcilesPrerequisitesAcrossRestart" test`. The test creates a synthetic account, seeds a small Java curriculum and changes its session dates. It exercises scheduling and verification without calling a live model.

### Stage 4.3 syllabus import and topic planning

For an existing Stage 4.2 database, back it up, select the correct MySQL connection in Workbench, open [database/stage_4_3.sql](database/stage_4_3.sql) and execute the entire script manually. It selects `agyadvisor_db` and adds missing session source references, notification reads, topic learning details and owner-scoped import reviews. It can be rerun. Fresh installations use [database/agyadvisor_database.sql](database/agyadvisor_database.sql). Keep automatic schema updates disabled.

Update the existing Python environment from the project root before restarting the services.

```powershell
.\ai-service\.venv\Scripts\python.exe -m pip install -r .\ai-service\requirements.txt
```

The local reader uses PDFium via pypdfium2, Pillow and psutil. For scanned pages, optionally install Tesseract with English language data and put its executable on PATH before starting Python. Without OCR, check sparse or unreadable pages manually. The default upload limit is 12 MiB and 300 pages. The reader discards the PDF. Extracted review text and page references are stored in MySQL. Cancel an unsaved review to discard its text. An interrupted reader may require uploading the PDF again.

1. Open **My Subjects → Import syllabus**. Select the current semester or specific subjects. Compare the source lines, fix boundaries and check omitted topics before confirming. For unclear documents, optional AI grouping sends at most 40 unassigned lines from one page to the configured providers when local parsing finds no subjects. Keep this off for private material.
2. Set study days, minutes, deadlines and practice preferences. A preparation percentage credits whole days. It does not mark topics complete. Confirm known topics separately. Matching units and topics retain their IDs when reimported. Removed material is archived.
3. In planning setup or Profile, choose a role and required technologies. These are saved together in the existing role field. Review the resulting path and its workload. A validated inventory expands locally into worked examples, practice and checks. Custom paths without a competency standard require manual coverage review.
4. Review and approve the proposal to publish scheduled sessions to Planner and Calendar. Later phases wait for prerequisites. Review unscheduled time and adjust availability if needed. The coverage view separates scheduled and recorded minutes from explicit completion.

### Stage 4.2.4 planning providers

For startup checks against an existing database, pass `--app.planning.scheduled-scans=false` to the Spring jar. This pauses automatic schedule extension, change detection and queued-job recovery for that process. Interactive jobs still run and student actions can still save changes. Start without that flag for normal scheduled processing.

To run automatic planning for new activity while leaving earlier records alone, use `--app.planning.new-activity-only=true` instead. Each startup takes a UTC timestamp from MySQL. The workers only pick up approvals, scheduling issues and requests from that point on. Check for unfinished jobs before using this mode because requests queued before startup will be skipped. Normal startup retains full recovery.

Copy the provider variables in `.env.example` into the private root `.env`. Set `GEMINI_API_KEY` and `GROQ_API_KEY` on the server only. Replace compromised keys at the provider and update these values, then restart Python. Restart Spring when changing the read timeout or shared token. Keep Spring's read timeout longer than the workflow deadline. The defaults allow 60 seconds per call, 180 seconds per workflow and 200 seconds for Spring.

`AI_PRIMARY_PROVIDER=gemini` uses `gemini-3.1-flash-lite`. With `AI_PROVIDER_FALLBACK_ENABLED=true`, `AI_SECONDARY_PROVIDER=groq` uses `openai/gpt-oss-120b` when needed. Swap the provider names to prefer Groq. Set `AI_PRIMARY_PROVIDER=none` to use the local curriculum and deterministic planning only. The legacy `AI_PROVIDER` remains available when the primary setting is absent. Process environment variables take precedence. The local readiness endpoint checks configuration without calling either provider.

Use one Python worker for the shared in-memory budgets, circuit breakers and student-scoped 30-minute course cache. Counters reset on restart. Configure each provider's requests and tokens per minute and day, concurrency and maximum output using the suffixes in `.env.example`. Check account limits before deployment. Local limits cannot guarantee free access. Review [Groq data controls](https://console.groq.com/docs/your-data) and [Google unpaid service terms](https://aistudio.google.com/docs/terms) before enabling external processing. Keep sensitive information out of free-text inputs.

The provider drafts a compact course. Python checks relevance and coverage, builds ordered learning and practice activities and assigns effort and dates from available capacity. OR-Tools schedules only eligible work. Later phases unlock after prerequisite completion. Spring rechecks the saved context and requires approval before applying sessions. Provider failures leave previously approved plans intact. No additional schema update is required for this stage.

For a live test only, point the integration environment at a disposable database and a configured provider service and set `RUN_LIVE_COURSE=true`, `RUN_MYSQL_WORKFLOW=true` and `RUN_AI_RESTART=true`. This commits a synthetic student and uses provider quota. Leave the live flag unset for scripted tests.

### Stage 4.1 local planning and language

With `AI_PROVIDER=none`, FastAPI runs all planning workflows locally and requires only `AI_SERVICE_TOKEN` for private requests from Spring. It creates no external inference client, and `/ready` reports `localIntelligence=true` when protected workflows are ready. Gmail password recovery still uses Gmail SMTP.

LangGraph routes work through a registry of context, interpretation, career, impact, scheduling, verification and correction tools. The trace records the tools that actually ran, timings, verification findings, bounded correction attempts and external inference calls. OR-Tools constructs the schedule from the student's MySQL-backed workload and availability. An independent verifier checks the proposal, and Spring enforces access, freshness and approval before saving it. Requests, conversations, detected changes, approved proposals and progress remain in MySQL across restarts.

The career catalogue supports 23 curated tracks including the general software development track. Each track includes practice, effort estimates and completion criteria. The dependency graph orders prerequisites, rejects cycles and allows known skills and proficiency to influence the work. A custom goal can use a related track selected by the student or build a roadmap from explicitly confirmed skills in the catalogue. Unsupported objectives ask for more information. Career transitions retain applicable completed work and preview the effect on future milestones and sessions.

The local English assistant drafts assignments, exams, deadline changes, temporary commitments, subject-specific study restrictions, recurring availability, progress, session moves, subject workload and career preference changes, and replanning requests. It resolves exact names and known aliases against the signed-in student's records. It can suggest approximate matches, interpret bounded relative dates and times in the student's timezone, and return multiple drafts for separate review. Use an ISO date (`YYYY-MM-DD`) when a date is ambiguous. The assistant answers supported questions about upcoming work, availability, study load, career milestones and recent applied schedule moves. Use the structured forms when the grammar or catalogue cannot resolve a request. Temporary career-specific preferences are available only as a prompt to confirm a recurring change.

Stage 4.1 adds no schema changes. Existing installations still need the [Stage 4 Workbench update](#stage-4-database-update). To test the local stack against a disposable MySQL database, run the standard Python entry point with the same private test token as Spring. Set `AI_SERVICE_URL` to that loopback Python instance and enable `RUN_WORKSPACE_MYSQL=true`, `RUN_MYSQL_WORKFLOW=true`, `RUN_AI_RESTART=true`, `RUN_STAGE4_TRANSITION=true` and `RUN_STAGE41_LOCAL=true` before running `mvn test`. The restart scenario commits records in the configured test database.

The December 10, 2026 Windows run used MySQL 8.0.46 and the standard local FastAPI service with no provider key or model. The committed lifecycle verified the combined plan, career transition, restart recovery, replanning and confirmation of a subject-specific restriction. Six loopback operations produced zero external inference calls across five requests each. Median HTTP times were 4.3 ms for interpretation, 6.9 ms for the roadmap, 9.6 ms for initial scheduling, 14.9 ms for combined planning, 5.3 ms for advice and 41.5 ms for adaptive replanning. Median verification was at most 1 ms on those fixtures at millisecond reporting resolution. Process startup took about 5 seconds and the Python worker used about 140 MiB of resident memory.

The language evaluator passed 22 of 22 development examples. The separate 12-example set initially passed 11 complete interpretations, 9 of 10 intents, all four dates, 2 of 3 durations, all three record matches, and both clarification cases. Entity precision and recall were both 7 of 7, and the unsupported request was rejected. After adding the missing spelled-out duration, all 12 passed on rerun. These are small synthetic samples. The adaptive comparison preserved the unaffected session and changed one session, compared with two replacements for full regeneration. Both generated schedules incurred zero hard violations. The static schedule retained one overlap.

Verification passed 37 Python tests, 14 distinct Java tests across local, scripted regression and outage runs, and nine frontend tests, plus lint and the production build. The authenticated Edge check verified that a subject restriction survives confirmation and persists in MySQL while the second draft remains available for review. It also checked the advisor at 1366 and 390 pixels.

### Academic and career planning

After onboarding, open **Schedule → Make a plan**. Enter subject dates and study time, choose a career goal, then check your available hours. Review the proposed times before saving them. Use **Learning → Subjects** to edit a syllabus, add an exam, or create a linked task or session.

The journey workflow combines curated or student-confirmed career skills with verified academic work and unlocked career milestones. Confirm prerequisite completion in Career Journey to make subsequent milestones eligible. Confirm completed, partial or missed sessions on the Dashboard. A partial check-in records actual minutes and creates a replanning event for the remainder. The scheduler reports work that does not fit the available dates and time. It plans up to 90 days per request and retains bounded solver limits.

Spring persists change events in MySQL and scans unresolved, unanalyzed events for replanning. It records the context revision and impact with the request result. Saved commitments and finished work remain in place. Automatic runs protect future manually scheduled study sessions. Use Adaptive Replanning to choose which sessions to keep fixed in a manual review. Approved plans use the same study sessions and milestones as the Planner, Calendar, Career Journey and Analytics.

Language interpretation drafts changes using the student’s local date and timezone. Review and confirm each draft before it changes the workspace.

For an existing installation on Stage 3.0, run this incremental script once in MySQL Workbench. For a fresh installation use the complete baseline instead. The new columns are nullable and the enum values are appended.

```sql
USE agyadvisor_db;
ALTER TABLE subjects ADD COLUMN study_requirement JSON NULL;
ALTER TABLE study_sessions ADD COLUMN check_in_reason VARCHAR(400) NULL;
ALTER TABLE roadmap_milestones ADD COLUMN earliest_date DATE NULL;
ALTER TABLE scheduling_issues
  MODIFY COLUMN kind ENUM('OVERLAP','MISSED_SESSION','DEADLINE_CHANGED','AVAILABILITY_CHANGED','SESSION_RESCHEDULED','SESSION_CANCELLED','URGENT_TASK','CAREER_CHANGED','OVERDUE_TASK','ACADEMIC_PRIORITIES_CHANGED','SUBJECT_REQUIREMENTS','PARTIAL_SESSION','COMMITMENT_ADDED','NEW_ASSIGNMENT','MILESTONE_COMPLETED') NOT NULL,
  ADD COLUMN analyzed_at DATETIME(6) NULL,
  ADD INDEX ix_issue_dispatch (analyzed_at, resolved_at, created_at);
ALTER TABLE planning_requests
  MODIFY COLUMN kind ENUM('ADVICE','STUDY_PLAN','CAREER_ROADMAP','REPLAN','JOURNEY','INTERPRET') NOT NULL;
```

The opt-in `RUN_AI_INTEGRATION=true` suite checks the combined plan and check-ins after the Workbench update. On an **isolated test database**, use `RUN_MYSQL_WORKFLOW=true` and `RUN_AI_RESTART=true` with the test-only Python server to verify committed data through an application restart. The restart test checks an approved journey, actual minutes, a saved commitment and automatic impact analysis after restart. The browser smoke check used authenticated fixture records at phone, tablet and desktop widths. The live database was checked with read-only schema queries.

When a goal changes, the approval-based career transition previews which completed milestones continue to count and why dependent activities wait for prerequisite completion.

### Integrated planning and student approval

Run the Python startup command below in a third terminal. In the private root `.env`, set `AI_SERVICE_TOKEN` to a random secret of at least 32 characters. The service URL defaults to `http://127.0.0.1:8000`. Spring uses `AI_CONNECT_TIMEOUT_SECONDS` and `AI_READ_TIMEOUT_SECONDS`. Restart both services after changing their environment. Manual workspace editing remains available when Python is stopped.

React uses the existing session and CSRF client. Submit a UUID and operation to `POST /api/workspace/ai`. Retrieve the authenticated student's recent requests using `GET /api/workspace/ai?kind=STUDY_PLAN`, `CAREER_ROADMAP`, `REPLAN` or `ADVICE`. A repeated UUID returns the original ticket. Spring admits one active request per student, up to 20 requests per hour, with two workers and eight queued jobs. Processing that remains interrupted for 15 minutes becomes retryable on the next history read or submission. Generation POSTs are sent once and Python bounds workflow and correction time.

Verified proposals wait for a decision in `plan_proposals`. Request metadata and outcomes use `planning_requests`. Advisor messages and recent conversation turns use `advisor_conversations` and `advisor_messages`. To adjust a proposed session, use the time controls or send its ID and offset-bearing start time to `PUT /api/workspace/ai/{requestId}/session`. Spring asks Python to verify the edited schedule. Use `POST /api/workspace/ai/{requestId}/approve` or `/reject` to decide. Approved changes use the existing career and study tables. Schedule times use the profile timezone. The application keeps completed prerequisites from another roadmap in the approved proposal JSON because the relational prerequisite table permits only same-roadmap edges.

For existing Stage 1.3.4 databases, run the following once in Workbench before changing academic priorities. This appends an event type while preserving existing enum positions and data.

```sql
ALTER TABLE agyadvisor_db.scheduling_issues
  MODIFY COLUMN kind ENUM('OVERLAP','MISSED_SESSION','DEADLINE_CHANGED','AVAILABILITY_CHANGED','SESSION_RESCHEDULED','SESSION_CANCELLED','URGENT_TASK','CAREER_CHANGED','OVERDUE_TASK','ACADEMIC_PRIORITIES_CHANGED') NOT NULL;
```

**Cross-service test.** In a Python terminal, set a test-only `AI_SERVICE_TOKEN` and run `.\.venv\Scripts\python.exe -m tests.integration_server` from `ai-service`. In a second terminal set the same temporary token, `AI_SERVICE_URL=http://127.0.0.1:18000`, `RUN_WORKSPACE_MYSQL=true` and `RUN_AI_INTEGRATION=true`. Run `mvn test` from `backend`. The cross-service test invokes real HTTP, LangGraph, OR-Tools, verification and MySQL with a scripted provider. It uses an inline executor inside the test transaction and rolls back the test students and their records. Use the Python suite for invalid provider credentials, malformed output, rate limits, timeouts and insufficient capacity. Live provider validation requires separately supplied credentials.

### Stage 1.3.4 workspace update

For an existing installation, apply the incremental Workbench statements for Stage 1.3.4 before editing workspace records. The changes extend `subjects`, `tasks`, `study_sessions`, `roadmap_milestones` and `scheduling_issues`. Apply them in that order, with `scheduling_issues.dedupe_key` added last. MySQL commits each ALTER statement independently. Check Workbench's Action Output before resuming a partial update. New installations can use the current [schema baseline](database/agyadvisor_database.sql).

The workspace loads a student-scoped snapshot from `GET /api/workspace`. The existing editors use POST on `/api/workspace/{subjects,tasks,sessions,events,milestones}` and PUT or DELETE on the corresponding resource ID. Subject saves include ordered units and topics in the same transaction. Archiving a subject, task, event or milestone preserves its database identity and related records. Cancelling a session removes it from the calendar and eligible analytics. The calendar derives deadline and study entries from the original records. Personal academic events and examinations have separate tables.

Study sessions use the student's profile timezone. On a day excluded by saved availability, the API rejects newly scheduled study. A preferred time window can be overridden explicitly. The API checks overlap inside the same student-locked transaction that saves the session. The planner shows when planned time exceeds the student's daily limit.

`GET /api/workspace/analytics?from=YYYY-MM-DD&through=YYYY-MM-DD` returns daily planned minutes, recorded actual minutes, eligible and completed sessions, career minutes and completed tasks. Completed tasks are divided by non-cancelled tasks, completed topics by topics in active subjects, and completed milestones by active milestones. The session rate divides completed by eligible sessions in the selected period. Cancelled sessions and break blocks are excluded. Actual minutes are counted on the completion date when supplied, while planned minutes belong to the scheduled date. Empty denominators yield zero.

Workspace mutations record relevant deadline, session, career and availability changes in `scheduling_issues`. Use **Check overdue deadlines** to record overdue tasks, once per task and deadline. Students can acknowledge changes. The server applies no replacement schedule in this stage.

The authenticated `GET /api/workspace/context` endpoint exposes contract version `1`. See [Python planning service handover](#python-planning-service-handover) for the context and independent service interface.

For the rollback-only MySQL workspace checks, run Maven with `RUN_WORKSPACE_MYSQL=true` and `-Dtest=WorkspaceMySqlTest`. The test exercises the existing schema's read scope and authorization. CRUD coverage activates after the manual update. The regular backend verification keeps this MySQL test opt-in.

### Python planning service handover

**Current Spring context.** `GET /api/workspace/context` requires an authenticated, onboarded student and derives ownership from the session. It returns `version` (integer), `studentId` (opaque string), `generatedAt` (UTC ISO-8601 timestamp), and `revision` (64-character SHA-256 hex string). The revision represents the typed planning input and excludes the generation timestamp. Spring recomputes it at approval and inside the apply transaction.

| Context field | Shape and semantics |
| --- | --- |
| `student` | Object with academic, career, skills, availability and goals sections and the IANA `timezone`. Sections may be null in legacy records. Availability includes weekday durations, optional weekday windows, session and break length, and academic share. |
| `subjects`, `tasks`, `events` | Arrays of active subjects with nested syllabus units and topics, task records with date-only or timed deadlines, and manual events or examinations. IDs and references are strings. |
| `sessions`, `milestones` | Arrays of scheduled and historical study records, and active career milestones. Session durations are minutes. Local dates use `YYYY-MM-DD`. Session offsets are minutes from local midnight. Clients must observe status and nullable actual duration. |
| `skillTargets`, `openIssues` | Skill-name-to-proficiency map and unresolved planning events. Each event has a string ID and kind, optional task or session ID, UTC creation time and a details object with a title and optional before/after values. |

**Private Python endpoints.** Stage 2.0 implements these paths independently. Spring calls these endpoints with a service bearer token over loopback HTTP locally. Use HTTPS for a remote deployment. Keep the service on loopback or a private network and rotate its bearer token. Python receives `requestId` (UUID), `contractVersion` (integer `1`), `context` (required object above), and a `parameters` object. Never forward cookies, contact details or database credentials to Python.

| Path | Operation-specific input | Expected result |
| --- | --- | --- |
| `POST /internal/v1/roadmaps/generate` | Optional `parameters.targetDate` and `careerFocus` | Verified milestones with skills, effort, date windows and prerequisite IDs |
| `POST /internal/v1/study-plans/generate` | Optional `startDate`, `endDate`, `lockedSessionIds`, `unavailable`, and `strictWindows` | Verified additions, including a partial schedule and remaining work when needed |
| `POST /internal/v1/replans/generate` | Required unresolved `eventIds`, plus the study-plan parameters | Verified session changes and, for career events, milestone retention and review |
| `POST /internal/v1/proposals/verify` | Required top-level `proposal` with its context revision and the original planning parameters | Deterministic constraint findings without a provider call |
| `POST /internal/v1/advisor/recommendations` | `parameters.question` or explicit `requestedPlan` (`roadmap` or `study_plan`) | Advice with context references or routing to the corresponding verified proposal workflow |

The response envelope contains `requestId`, `outcome`, `analysis`, optional `proposal`, `advisor` or `careerImpact`, `verification`, `unscheduled`, `warnings`, `clarifications` and `execution`. A proposal contains a UUID `proposalId`, `type`, `contractVersion`, `contextRevision`, UTC `createdAt`, `explanation`, `milestones`, `changes`, `eventIds` and `assumptions`. Each session change declares `ADD`, `MOVE` or `CANCEL`, a source session ID for moves and cancellations, and a session for adds and moves. Session times are offset-bearing ISO-8601 timestamps. The verifier returns `valid`, `violations` and `warnings` with rule IDs, affected records, explanations and optional correction instructions. An invalid generated proposal is omitted. The execution record contains observed nodes and timings, correction and LLM call counts, and token totals when reported by the provider.

Use the same `context` revision and `parameters` when verifying a proposal. Without an explicit date, scheduling starts on the local date of the trusted context timestamp. The horizon is at most 90 days. `unavailable` maps local dates to windows given in minutes from local midnight. It always blocks those intervals. Preferred windows become mandatory only when `strictWindows=true`. Errors carry `requestId`, `code`, `message` and `retryable`. Expect 400 for invalid operation parameters, 401 for invalid service authentication, 409 for a stale verification revision, 413 for oversized requests, 422 for malformed contracts, and 502–504 for provider or service failures. A valid partial or infeasible planning result returns a typed 200 outcome.

Spring records relevant workspace changes as scheduling issues. After commit, it groups changes for each student and checks Python readiness before dispatching a replanning request. Unresolved issues also appear on Adaptive Replanning.

Spring validates generated proposals before placing them in pending student approval. A student can approve or reject. On approval Spring locks the student's workspace, rechecks the revision and business rules, and applies valid changes transactionally and idempotently. A stale proposal returns HTTP 409. The student can reject it and generate a replacement. An applied proposal records both the approval and application timestamp. Python provides independent reasoning and checks. Spring owns authorization, approvals, validation and MySQL writes.

### Run the independent Python service

Use Python 3.13 on Windows. From the repository root:

```powershell
cd ai-service
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

The service reads only its `AI_*` settings from the root `.env`, with process environment values taking precedence.

| Setting | Purpose |
| --- | --- |
| `AI_SERVICE_TOKEN` | At least 32 characters. Send it in `Authorization: Bearer …` on every planning request. |
| `AI_WORKFLOW_TIMEOUT_SECONDS` | Workflow timeout. Default is 45 seconds. |
| `AI_MAX_CORRECTIONS` | Maximum correction attempts. Default is 2. Schedule correction can retain safe additions and retry verification once. |
| `AI_MAX_BODY_BYTES`, `AI_MAX_CONCURRENT_REQUESTS` | Defaults are 1 MiB and 4 concurrent workflows per process. |
| `AI_DOCS` | Defaults to false. Enable locally for `/docs` and `/openapi.json`. |

`GET /health` reports process liveness. `GET /ready` reports whether protected local intelligence operations are enabled. The service uses the configured primary and fallback providers or explicit offline mode. The optional research harness `tests.evaluate --live` uses `AI_PROVIDER=openai-compatible`, `AI_MODEL`, `AI_API_KEY` and optionally `AI_BASE_URL` for an explicitly selected model comparison. There is no local LLM runtime to install.

LangGraph routes the request to one workflow, analyzes the snapshot, and hands generated proposals to an independent verifier. OR-Tools allocates academic and career work using remaining effort, deadlines, daily limits, availability and existing commitments. The solver searches at most 18 work items on a bounded time grid and can return a feasible partial plan. Priority, preferred windows, session length and academic share influence allocation. Short gaps are reported as break preference warnings. Roadmaps check prerequisite ordering and career capacity. Replanning preserves historical and unaffected sessions, moves affected future sessions when possible, and proposes cancellation only for eligible blocks linked to closed work. Career direction changes return milestone review information while preserving completed milestones. Overdue work that cannot satisfy its original deadline stays in the remaining workload for review.

```powershell
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m tests.evaluate
.\.venv\Scripts\python.exe -m tests.evaluate_language
# Optional, billable synthetic comparison using a configured provider
.\.venv\Scripts\python.exe -m tests.evaluate --live --case missed
```

The offline evaluation reports deterministic results on synthetic urgent, missed, unavailable and overlapping scenarios. The live option compares single-pass model scheduling, verified study planning and event-driven replanning on shared scenarios and provider settings. It emits JSON lines with feasibility, violation counts, deadline and availability conflicts, remaining work, preserved and modified sessions, timings, calls and token counts. Compare only like-for-like event cases. Neither the service nor these evaluations write to MySQL.

Restart Vite after changing its proxy configuration. The proxy preserves the browser-facing `Host` so Spring Security can match it against the browser's `Origin`. Set `AGY_API_TARGET` to the backend URL when changing the backend port.

## UI preview

For intentional, database-free UI review, run `npm run dev -- --mode preview` on loopback. This mode can run with the frontend alone. To start the optional database-free backend, select the `ui` profile with `mvn "-Dspring-boot.run.profiles=ui" spring-boot:run` and check `GET /health`. Production builds always require authentication.

Use **Today** for your agenda, deadlines, check-ins and focus timer. The timer stays active between pages in the same tab. Refreshing resets it. Use a check-in to record study time.

- **Schedule** groups Planner, Calendar, Make a plan and Adjust plan. Use Adjust plan to report missed work, block busy time or change a deadline. Review suggested times and keep any sessions that must stay fixed.
- **Tasks** offers a board and a list. Choose the calendar icon beside a task to schedule it.
- **Learning** groups Subjects, Career and Progress. Open a subject for its syllabus, tasks, exams and sessions. Choose a milestone to see the lessons for that step.
- **Advisor** accepts questions and changes in your own words. You can also fill in a form.
- Open the profile menu for settings, use **More** on smaller screens, or press **Ctrl+K** to find a page.

Subjects, topics, exams, tasks, study sessions, and events share preview state across pages. Due dates, exams, and sessions appear on the calendar automatically. Topic completion and marked study sessions feed analytics. Preview records reset on refresh. The selected theme is stored locally. Sign in to the full application for saved records, plan creation, advisor responses and schedule suggestions.

## Technology

- Frontend with React, TypeScript, Vite, Tailwind CSS, React Router, Lucide React, Recharts, and Framer Motion.
- Backend with Java, Spring Boot, Spring Web, Maven, and REST APIs. The application profile uses Spring Data JPA, Hibernate, MySQL, Spring Security, JWT, PBKDF2 and Spring Boot Mail.
- Independent Python service with FastAPI, LangGraph, Pydantic, HTTPX and OR-Tools. Spring Boot and React integration is a subsequent stage.

## Configuration

| File | Settings |
| --- | --- |
| `backend/src/main/resources/application.properties` | Shared server settings, database-free `ui` preview settings, and database and authentication settings for the `application` profile. |
| Root `.env` | Editable database, JWT, cookie, SMTP and OTP settings. See `.env.example` for the variable names. |

Spring Boot imports the root `.env` when Maven starts from `backend` in the `application` profile. The file uses Java properties syntax. Use an unquoted Base64 JWT key generated from at least 32 random bytes. Environment variables can override file values. Local HTTP uses `SECURE_COOKIES=false`. HTTPS uses secure cookies. Configure explicit allowed origins only for cross-origin API access. The usual setup uses a same-origin proxy. If the backend port changes, set the Vite server-side proxy target via `AGY_API_TARGET` or edit `frontend/vite.config.ts`. Restart the relevant process after changing settings.

### Gmail password recovery

1. Enable 2-Step Verification on the sending Google account and create an App Password. Availability depends on the account's Google settings. [Google App Passwords](https://support.google.com/accounts/answer/185833)
2. Set `MAIL_USERNAME` to the full Gmail address and `MAIL_APP_PASSWORD` to the App Password without display spaces. Recovery emails use `MAIL_USERNAME` as the sender address. The display name defaults to **AgyAdvisor Support**. Set `MAIL_FROM_NAME` in the root `.env` to customize it. The app uses `smtp.gmail.com:587` with authenticated, required STARTTLS. [Google Gmail SMTP settings](https://support.google.com/mail/answer/7104828)
3. Keep `OTP_SECRET` as a separate Base64-encoded random key of at least 32 bytes. A local key was generated for this workspace. For another installation, generate an independent key and store it only in `.env`.
4. Restart the backend. Registration and sign-in work with blank SMTP settings. Recovery returns an unavailable message when the mail settings or a valid OTP key are missing. Configured requests receive the same asynchronous acceptance message for known and unknown addresses. Check the recipient's inbox to confirm delivery.

### Authentication API

All authentication endpoints use the `/api/auth` prefix. Obtain a CSRF token with `GET /csrf` before posting. The browser client handles this automatically.

| Method | Path | Behavior |
| --- | --- | --- |
| POST | `/register`, `/login` | Create a student or check credentials and issue a revocable HttpOnly JWT cookie. |
| GET | `/me` | Restore the signed-in account. |
| POST | `/logout` | Revoke the current session and clear its cookie. |
| POST | `/forgot-password`, `/resend-otp` | Accept a recovery request without returning account or delivery status. |
| POST | `/verify-otp` | Exchange a valid six-digit code for a short-lived, single-use reset token. |
| POST | `/reset-password` | Change the password, consume the token and revoke the student's sessions. |

OTP codes expire after five minutes, with five verification attempts per challenge and a 60-second resend cooldown. Reset tokens expire after five minutes and are kept in browser memory. Refreshing the recovery page starts a new flow. Rate limits are applied per peer IP and canonical identifier in the backend process. Behind a reverse proxy, configure rate limiting at the edge for the real client IP. Use HTTPS and `SECURE_COOKIES=true` in deployed environments.

## Checks

From `frontend`, use `npm run lint`, `npm test`, and `npm run build`. From `backend`, use `mvn verify`. The MySQL workflow is opt-in through `RUN_MYSQL_WORKFLOW=true`. It creates test accounts, so point its `DB_URL` at a separate test database with the baseline tables already provisioned manually. See [Project status](#project-status) for prior verification and remaining integration work.

## Architecture

### Frontend

React and React Router render ten planning routes. Workspace surfaces share theme, shell, and planning styles. Analytics uses Recharts for planned and completed study minutes from preview records. Framer Motion handles route and collection transitions with reduced-motion support.

The explicit Vite preview opens Overview with empty profile and planning state. Preview-only updates live in `WorkspaceContext`. The profile holds career goals, skills, and availability. `context/planning.ts` defines subjects with nested units and topics, tasks, study sessions, calendar events, and skill targets. Identifiers link tasks, sessions, and examinations to subjects. Sessions can link to tasks independently of subject links. Deleting a subject or task clears dependent references and preserves independently useful drafts.

Calendar entries are projections of exams and manual events, dated tasks, and timed study sessions. Overview and Analytics derive their figures from the same source records. Calendar and planner treat dates as civil days in the selected study timezone and store time-of-day values as minutes. Adaptive Replanning uses interval intersection to surface real local overlaps, and tracks missed sessions and deadline edits. Authenticated requests can generate and review replanning proposals. Drafts persist across routes until reload. The theme alone is stored locally.

The production and explicit `application` development modes use session and profile requests, authentication guards, and the preserved login, registration, and onboarding pages. The API client uses same-origin requests and CSRF verification for mutations. Vite proxies `/api` to Spring Boot.

### Spring Boot profiles

| Profile | Behavior |
| --- | --- |
| `ui` | Explicit local preview profile bound to loopback. Allows GET `/health` and runs without the DataSource, JPA, account services, or root `.env`. |
| `application` | Default profile. Loads database, authentication and mail settings from root `.env`. Activates account APIs, JPA and Hibernate schema validation. Account APIs derive record ownership from the JWT subject. |

The shared and profile-specific settings live in `backend/src/main/resources/application.properties`. The frontend dev flag affects routing and drafts only. Backend security depends on its Spring profile.

### Java application responsibilities

Spring Boot owns business rules, account and student data, authentication, academic management, and database access. Controllers validate request DTOs. Services own transaction boundaries. Spring Security validates JWT signatures, issuers, expiry, and revocable sessions. New passwords are encoded with PBKDF2-HMAC-SHA256 using 600,000 iterations and a random 16-byte salt. Successful legacy BCrypt sign-ins upgrade the hash. Session cookies are HttpOnly and SameSite=Lax. Mutations require CSRF verification.

The manual schema files provide `users`, `student_profile_sections`, `login_sessions`, and `password_recoveries` for the mapped Java entities. Profile sections use validated JSON documents with a student foreign key and per-section uniqueness. Recovery locks the account during code verification and password reset. OTP and reset verifiers are purpose-separated HMAC-SHA256 values. Password reset revokes sessions in the same transaction.

### Python service integration status

The Python service implements career roadmaps, study planning, adaptive replanning, academic advice and independent verification behind its private API. Spring supplies authenticated context and owns the approval transaction.

## Project status

### Stage 1.3.2

Sign-in, registration, forgot password, code verification, reset and reset confirmation use the shared authentication layout. Hibernate validated the live `agyadvisor_db` schema. A rollback-only test verified registration, the stored PBKDF2 hash, sign-in by username and email, session lookup and logout against MySQL. Recovery regression tests use a mock mail sender.

### Stage 1.2.1

The ten workspace routes are Overview, My Subjects, Tasks & Deadlines, Daily Study Planner, Calendar, Career Journey, AI Academic Advisor, Adaptive Replanning, Progress Analytics, and Profile & Settings. Career Journey now includes skills, self-reported proficiency, targets, and roadmap dependencies.

Planning drafts are held in memory across the workspace. Subjects support syllabus units, topics, and completion, and can link to exams, assignments, and study sessions. Tasks support status changes, deadlines, and separate scheduling. The planner has a positioned time grid with move, resize, edit, and completion controls. Calendar derives entries from these records and supports additional manually entered events. Overview and Analytics calculate activity from the same source. Adaptive Replanning exposes actual overlapping and missed sessions and edited deadlines. An advisor request can be drafted, with submission and approval inactive until integration.

The existing account backend remains available in the application profile. The manual database baseline is ready for Workbench verification. Preview drafts reset on refresh. The theme persists locally.

### Verification

- After the repository cleanup, Maven verification and frontend lint, tests, and production build passed. Spring Boot's UI profile returned HTTP 200 from `/health`, and headless Edge rendered Overview from the Vite dev server. The opt-in MySQL workflow was skipped.
- Opened all ten routes in headless Edge at 390, 768, 1024, 1366, and 1920 px. The 50 route and viewport checks found no document-level horizontal overflow. Legacy paths returned to Overview and were absent from workspace navigation.
- Verified shared updates with browser-entered subjects, topics, exams, assignments, sessions, and events. The browser exercised Kanban drag, session move and resize, cross-day moves, form editing, deletion, overlap detection, calendar views, study availability, career skills, analytics, theme switching, and command search.
- Saw zero API requests and JavaScript errors during the connected preview workflow. Reduced-motion styling applied. The short headless advisor frame sample had a median interval of 16.7 ms on the test host.
- ESLint, TypeScript, the production build, and seven Vitest cases passed. Three tests cover planning projections, overlap boundaries, and reference cleanup.

### Pending after visual review

The authenticated workspace uses the persistent APIs. Planning and advisor generation use the local Python service.

## Database design

After both stages, the schema has **24 InnoDB tables** in `agyadvisor_db), including 18 core tables and six for future advisor and adaptive replanning services. The scripts use MySQL 8.0.16 or later, `utf8mb4`, and accent-sensitive, case-insensitive text comparison. [MySQL CHECK constraints](https://dev.mysql.com/doc/refman/8.0/en/create-table-check-constraints.html)

### Repository analysis

| Repository area | Findings and schema implications |
| --- | --- |
| React routes and shared state | `WorkspaceContext.tsx` refreshes the signed-in workspace snapshot after each successful mutation. Record IDs are strings and optional references map to SQL NULL. Explicit UI preview uses in-memory data. |
| Subjects, tasks, planner and calendar | Subjects nest ordered syllabus units and topics. Examinations and manual events persist separately and share a calendar projection. Tasks may link to a subject or milestone and use a date-only or timed deadline. Sessions can link to a task, subject or milestone. |
| Career, profile and onboarding | React profile types and Java `ProfileData` share the five onboarding sections and independent settings. Academic JSON includes university, institution, programme and department. Career choices, self-reported skills, preferred study windows and goals remain in student-scoped JSON. Skill targets in UI preview remain keyed by name. |
| Java persistence and APIs | Account, profile, session and password recovery entities map to the four authentication tables. Spring Security uses JWT cookies, CSRF protection and revocable login sessions. The workspace APIs use student-scoped SQL. The AI integration queues generation requests and applies verified proposals through Spring transactions. |
| Current SQL and environment | `database/agyadvisor_database.sql` provides the complete Stage 1.3.2 schema for an empty database. `database/stage_1_3_2_authentication.sql` upgrades an existing Stage 1.3.1 schema. The `application` profile imports editable settings from root `.env` and validates the manually applied schema. |
| Project scope | The route definitions and the architecture and project status sections identify ten pages. Overview, Calendar and Analytics already derive results from shared records. Advisor submission and proposal approval await service integration. Learning Resources is outside the current route and storage scope. |

### Core tables

`user_id` identifies the student throughout. In rows with a surrogate `id`, the table's primary key is `id`. The relationship column lists the physical foreign keys.

| Table | Primary key | Relationships | Fields and purpose |
| --- | --- | --- | --- |
| `users` | `id` | — | Name, phone, unique email and username, password hash, account status, onboarding step and flag, version and timestamps. Shared source of personal details. |
| `student_profile_sections` | `id` | `user_id → users` | One versioned JSON object per student and section. Reuses DTO validation and stores profile data edited as a section. |
| `login_sessions` | `id` UUID string | `user_id → users` | Expiry and creation time. Allows revocation without storing the JWT or password. |
| `password_recoveries` | `user_id` | `user_id → users` | One challenge per student with HMAC verifiers, expiry and attempt count. Prevents reuse and supports account-scoped cooldowns. |
| `career_goals` | `id` | `user_id → users` | One row per career interest, with objectives and at most one active primary goal per student. Provides a stable roadmap parent. |
| `student_skills` | `id` | `user_id → users` | Unique skill name per student, category, current and target proficiency, learning status. A required skill can be registered without claiming self-reported proficiency. |
| `career_roadmaps` | `id` | `(user_id, goal_id) → career_goals` | Named roadmap and origin for a goal. Multiple versions can be retained by archiving earlier roadmaps. |
| `roadmap_milestones` | `id` | `(user_id, roadmap_id) → career_roadmaps` | Ordered milestone, learning and project objectives, concept and practice lists, completion criteria, estimated minutes, status and completion instant. Descriptive lists are validated JSON arrays. |
| `milestone_prerequisites` | `(user_id, roadmap_id, milestone_id, prerequisite_id)` | Both milestone IDs reference milestones in that student and roadmap | Dependency edges with duplicate and self-link protection. |
| `milestone_skills` | `(user_id, milestone_id, skill_id)` | Student-scoped milestone and skill | Required skills and optional required proficiency. Reuses the student's skill identity across milestones. |
| `subjects` | `id` | `user_id → users` | Title, optional subject code and semester, priority. A code can recur across terms or retakes. |
| `syllabus_units` | `id` | Student-scoped subject | Ordered syllabus sections. |
| `syllabus_topics` | `id` | Student-scoped unit | Ordered topics and completion instant. A non-null completion instant drives syllabus progress. |
| `examinations` | `id` | Student, optional student-scoped subject | Title, all-day exam date or timed start and optional end. Feeds the shared calendar. |
| `tasks` | `id` | Student, optional student-scoped subject and milestone | Academic work, assignments, career preparation and personal study activities. Tracks description, priority, deadline, estimate, status and completion. |
| `daily_study_plans` | `id` | `user_id → users` | One civil day per student with the plan's IANA timezone. Groups committed study sessions. |
| `study_sessions` | `id` | Student-scoped plan, optional task, subject and milestone | Title, category, start and end, origin, status, completion and optional actual minutes. Version supports concurrent edits and stale-proposal detection. |
| `calendar_events` | `id` | Student, optional student-scoped subject | Independently entered deadlines and other events with an all-day date or timed interval. |

### Future advisor and replanning tables

| Table | Primary key | Relationships | Fields and purpose |
| --- | --- | --- | --- |
| `advisor_conversations` | `id` | `user_id → users` | Student-owned conversation title and lifecycle. |
| `advisor_messages` | `id` | Student-scoped conversation | Ordered, user-visible student and advisor messages with role and creation time. |
| `scheduling_issues` | `id` | Student, optional student-scoped session and task | Overlap, missed session, deadline or availability change, structured before/after context and resolution time. |
| `planning_requests` | `id` | Student, optional student-scoped conversation and triggering issue | Request kind and instructions, execution status, correlation reference, timestamps and sanitized error code. Tracks application-level execution for the whole request. |
| `plan_proposals` | `id` | Student-scoped request | Explanation, structured recommendations, constraint results, approval state, decision instant and application instant. |
| `proposed_session_changes` | `id` | Student-scoped proposal, optional target and applied session, optional task, subject and milestone | Typed additions, moves and cancellations, previous and proposed intervals, version of the target and change explanation. Retains schedule history independently of current session timing. |

### Entity relationships

The diagram shows logical associations. Nullable links may be absent, and composite foreign keys enforce ownership where one student-owned row references another.

```mermaid
erDiagram
    users ||--o{ student_profile_sections : owns
    users ||--o{ login_sessions : authenticates
    users ||--o| password_recoveries : recovers
    users ||--o{ career_goals : pursues
    users ||--o{ student_skills : tracks
    users ||--o{ subjects : studies
    users ||--o{ tasks : owns
    users ||--o{ examinations : owns
    users ||--o{ daily_study_plans : owns
    users ||--o{ calendar_events : owns
    career_goals ||--o{ career_roadmaps : guides
    career_roadmaps ||--o{ roadmap_milestones : contains
    roadmap_milestones ||--o{ milestone_prerequisites : depends
    roadmap_milestones ||--o{ milestone_prerequisites : unlocks
    roadmap_milestones ||--o{ milestone_skills : requires
    student_skills ||--o{ milestone_skills : matches
    subjects ||--o{ syllabus_units : contains
    syllabus_units ||--o{ syllabus_topics : contains
    subjects o|--o{ examinations : assesses
    subjects o|--o{ tasks : groups
    subjects o|--o{ study_sessions : guides
    subjects o|--o{ calendar_events : contextualizes
    roadmap_milestones o|--o{ tasks : generates
    roadmap_milestones o|--o{ study_sessions : guides
    daily_study_plans ||--o{ study_sessions : contains
    tasks o|--o{ study_sessions : schedules
    users ||--o{ advisor_conversations : owns
    advisor_conversations ||--o{ advisor_messages : contains
    users ||--o{ scheduling_issues : owns
    study_sessions o|--o{ scheduling_issues : triggers
    tasks o|--o{ scheduling_issues : triggers
    users ||--o{ planning_requests : submits
    advisor_conversations o|--o{ planning_requests : contextualizes
    scheduling_issues o|--o{ planning_requests : triggers
    planning_requests ||--o{ plan_proposals : yields
    plan_proposals ||--o{ proposed_session_changes : contains
    study_sessions o|--o{ proposed_session_changes : targets
    study_sessions o|--o{ proposed_session_changes : realizes
    tasks o|--o{ proposed_session_changes : schedules
    subjects o|--o{ proposed_session_changes : guides
    roadmap_milestones o|--o{ proposed_session_changes : guides
```

### Data by page

| Page | Read and write model |
| --- | --- |
| Overview | Read today’s plan, upcoming deadlines and exams, overdue work, syllabus progress and current career milestones from source rows. |
| My Subjects | Subjects, syllabus units/topics, examinations, related assignments and study sessions. Derive completion from active topics and units. |
| Tasks & Deadlines | Tasks with subject or milestone context and independently linked scheduled sessions. |
| Daily Study Planner | Daily plans, sessions, task context and profile availability. |
| Calendar | Read a common projection of calendar events, examinations, dated tasks and active study sessions. |
| Career Journey | Career goals, roadmaps, milestones, dependencies and target/current skill proficiency. |
| AI Academic Advisor | Conversations, messages, requests, recommendations, proposals and decisions. |
| Adaptive Replanning | Scheduling issues, requests, verification results, proposed session changes and approved revisions. |
| Progress Analytics | Topic, task, session and milestone counts and timestamps. Compute minutes by date and academic/career category. |
| Profile & Settings | Users, profile sections, career goals and student skills. |

#### Calendar and analytics projections

Build the calendar in Spring from four student-scoped, date-filtered reads, or a `UNION ALL` after projecting common columns. Return `sourceType`, `sourceId`, title, category, subject, all-day date or UTC start/end. Use `(sourceType, sourceId)` as the stable event identifier. Route every exam to `examinations`. Include manually entered deadlines from `calendar_events` and task deadlines from `tasks`. Resolve a session's subject using its own subject first and its task's subject second. Use interval intersection for an overnight event and split it at local midnight when rendering. Exclude cancelled sessions from active calendar views.

For syllabus completion, divide completed active topics by total active topics. For task and milestone counts, use completion status and completion timestamps. For study consistency, count distinct local dates with completed study sessions. Calculate planned duration from the committed start/end interval and completed scheduled duration from that same interval for completed sessions. Report actual study minutes separately where recorded. Exclude break sessions from academic and career study totals and handle revision consistently as an explicit category or map it through subject context. Aggregate daily, weekly and monthly using the applicable study timezone. This schema supports current schedule analytics and the history of approved proposals. Tracking every pre-edit value of a manually edited session would require additional auditing.

### Registration, onboarding and updates

1. The account service canonicalizes email and username, validates phone and password, verifies confirmation and stores a versioned PBKDF2 hash. Password confirmation is also checked by the frontend. The baseline's hash constraint accepts the current PBKDF2 format and existing BCrypt records.
2. Registration defaults to active and begins at step 0. Store personal details only in `users`. Continue using the existing optimistic concurrency versions. The current entity and security checks do not read the new `account_status`. Before enabling account disabling, map it and enforce it on login and authenticated session checks.
3. Onboarding follows Academic, Career, Skills, Availability and Goals, followed by review. Each successful save updates the section and progress together. **Save and exit** saves the current valid section and signs out. **Sign out** preserves previously saved sections. On sign-in or refresh the app loads the current profile from MySQL.
4. **Initialize My Workspace** calls `POST /api/me/onboarding/complete`. The backend locks the student record, validates all five saved sections and marks onboarding complete in one transaction. Retrying completion for an onboarded account returns its current profile.
5. Profile & Settings uses the same section editors. Overview, Career Journey, Daily Study Planner and the Advisor context panel show saved profile data. Preferred study windows are planning inputs. They do not create scheduled sessions.

Stage 1.3.3 uses the existing `users` and `student_profile_sections` tables. Existing completed profiles remain accessible. An older in-progress profile missing a newly required field can be updated from review. No MySQL migration is required.
4. Preserve current JSON profile reads and writes until the career and skills cutover. In that integration, backfill interests and primary selection into `career_goals`, and skill items into `student_skills`. Read and write their values only through the relational rows after cutover, reconstructing the existing DTO shape on read. Retain SKILLS metadata such as languages, experience and improvements in its section. Retain old JSON values until reconciliation and archival are complete. Required-only skill rows can stay outside the self-reported items list until the student provides proficiency and status.
5. Store weekday minute budgets, preferred time, session duration and academic allocation in the existing AVAILABILITY section. Derive a day's budget from its weekday entry. Store short/long-term goals, timeline, learning approach and learning requirements in GOALS. Combine budget and preferred time into candidate planning windows later. Validate any future explicit time windows against the minute budgets. SETTINGS holds theme and timezone, with the Java default of `Asia/Kolkata`.

### Ownership, deletion and time

- Resolve the acting student from authentication and scope every repository read and write by that identifier. Composite foreign keys prevent cross-student links even when row IDs exist. MySQL permits a nullable composite link to be absent when its entity ID is NULL. [MySQL foreign key constraints](https://dev.mysql.com/doc/refman/8.0/en/create-table-foreign-keys.html)
- Default foreign key deletion behavior is restrictive. Deleting a subject with units, tasks, exams or sessions is blocked. Archive subjects, milestones, tasks and other deletable workspace records in the normal UI workflow. Cancel sessions while retaining their history. For a removal workflow that clears optional links like the preview, do it explicitly in a student-scoped transaction; avoid detaching past records needed for reporting. Login sessions can be explicitly revoked or purged at expiry. Account deactivation preserves records. An intentional account purge would require a separate retention and deletion workflow.
- Reject prerequisite cycles in the application, validate that a session's local start matches its daily plan date and zone, and check linked task/subject/milestone semantics when present. Treat positional edits and changes to a student's primary goal as transactions.
- JDBC connections should use a UTC session and map instants consistently, including existing `LoginSession.expiresAt`. Audit columns and login expiry use `TIMESTAMP(6)`; scheduled and outcome instants use `DATETIME(6)` containing UTC values, with explicit UTC conversion in the persistence mapping. Use `DATE` for civil days and date-only deadlines. A date-only task is due through the end of that civil day. Convert timed input using the active IANA timezone, defaulting to `Asia/Kolkata`. Resolve ambiguous or nonexistent local times before storing. Use the daily plan's saved timezone for existing session groups; future timezone changes require an explicit policy for rebucketing plans and preserving instants.
- Scope timeline and completion indexes to the user. Foreign key indexes cover relationship navigation. Audit timestamps use session UTC and record database creation/modification; immutable link rows, messages and login sessions carry a creation timestamp.

### Future Agentic AI workflow

Spring remains the only writer of committed student state. It sends the Python service a minimal authorized context snapshot and a correlation ID. Store user-facing messages, recommendations, validation summaries and outcome codes. Keep hidden reasoning, prompts containing unnecessary sensitive data, credentials and provider internals out of these records. The JSON proposal and issue payloads should be versioned and validated in Java. Use them for descriptive checks and recommendation payloads such as a draft roadmap, and materialize approved roadmaps in relational career tables.

1. Record scheduling issues from overlapping or missed sessions, deadline changes or changed availability. A replanning request can have one primary triggering issue. Additional relevant context can be included in the request sent to Python. Store typed old/new values for deadline and availability changes in issue details.
2. Persist recommendations and proposals separately from the active schedule. Store each proposed move/cancellation with the target version and before interval, and store additions with the complete proposed interval and session fields.
3. On approval, lock the proposal, serialize planner mutations for that student, verify the proposal is pending, recheck target versions, timing, availability, overlaps, deadlines and ownership, and validate all changes against current data. In one transaction, add or reschedule sessions or mark them cancelled, record added session IDs, mark the proposal approved/applied and resolve covered issues. Reject or supersede stale proposals. Retry by checking the persisted decision and application state before making edits. Rejections record a decision without applying schedule changes.

### Manual MySQL Workbench execution

#### Empty schema

1. Connect in MySQL Workbench to the existing local instance on port 3306 as the configured `root` account. Leave the backend stopped or in the `ui` profile during the work.
2. Open [agyadvisor_database.sql](database/agyadvisor_database.sql). Select and execute only the `USE` and `PRE-FLIGHT` statements first. Confirm `agyadvisor_db`, MySQL 8.0.16 or later, strict SQL mode, enabled foreign key checks and an empty object list.
3. Enable Workbench's stop-on-error behavior, then execute the full file in its existing order. Review Action Output. DDL commits per statement, so a partial run requires inspecting existing definitions and resuming from the first unapplied compatible statement.
4. Review the `VERIFICATION` block. Expect 24 InnoDB base tables, including `login_sessions` and `password_recoveries`. The baseline includes the Stage 1.3.2 authentication changes.

#### Existing legacy schema or partial installation

Older installations may already contain `users`, `student_profile_sections`, and `login_sessions`. The baseline uses ordinary `CREATE TABLE`, so run only the sections needed for missing tables after reconciling the existing definitions.

For an existing Stage 1.3.1 schema, stop the backend and run only [stage_1_3_2_authentication.sql](database/stage_1_3_2_authentication.sql). For a partial upgrade, inspect `SHOW CREATE TABLE users` first. Skip block 1 if the column is already `VARCHAR(255)` and its check accepts PBKDF2 and BCrypt. If `chk_users_hash` is absent, skip only the `DROP CHECK` statement. Skip block 2 if `password_recoveries` already exists and matches the file. Existing BCrypt passwords remain valid and upgrade after successful sign-in.

1. Back up the schema and data through Workbench. Compare `SHOW CREATE TABLE` for each existing table against the baseline. Older installs may retain a `flyway_schema_history` table as historical metadata. Spring does not use it.
2. Preserve IDs and records. For a legacy V1 foundation, review additive `ALTER TABLE` statements for the account status, audit columns and new checks in the baseline. Keep unknown historical timestamps nullable if needed and set defaults for future inserts. Audit existing records against the new account and JSON checks before adding them. Review collation and password-hash encoding changes before applying them to existing data.
3. Set the Workbench session timezone to UTC using the baseline statement, then create only the missing compatible tables in baseline order. For a V1-only schema, the extension starts at `career_goals`.
4. Compare definitions, indexes, and constraints with the baseline and review row counts against the backup.

#### Verification queries

The script lists all base tables, constraints, delete rules and index columns. For targeted verification and conflict review, run:

```sql
USE agyadvisor_db;
SHOW CREATE TABLE users;
SHOW CREATE TABLE student_profile_sections;
SHOW CREATE TABLE study_sessions;
SHOW CREATE TABLE proposed_session_changes;
```

Expect case-insensitive uniqueness on account email and username, composite ownership keys on planning links, restrictive delete rules, and enforced status and timing checks. Review metadata and results before starting application integration.

### Schema management and implementation order

Apply schema changes manually in MySQL Workbench. Spring SQL initialization is disabled with `spring.sql.init.mode=never`. The database-backed profile uses `spring.jpa.hibernate.ddl-auto=validate` to check the four mapped tables at startup without issuing schema-changing statements. Verify the remaining tables in Workbench.

1. Apply and verify the schema manually.
2. Align Java account status enforcement and UTC configuration, then validate the existing account and session mappings. Align onboarding DTOs and plan the career and skills source-of-truth cutover.
3. Add student-scoped academic, task, session and calendar persistence. Connect derived Overview and Analytics reads.
4. Verify the planning APIs, Python service contract, constraint validation and transactional approval using the cross-service test above.

## Design system

The desktop workspace uses a top navigation bar with contextual page links. The main styles are in `frontend/src/styles/study.css`. The shared palette, typography and motion settings are in `frontend/src/styles/theme.css`.

### Theme tokens

New visitors start in light mode. Theme & time zone in Settings supports Light, Dark and System. The browser stores the preview theme locally. Signed-in students use their saved profile setting.

Use `--text`, `--muted`, and `--quiet` for hierarchy. For quiet text on raised surfaces, use `--quiet-on-surface` to increase contrast. Use `--link` for readable interaction text and `--accent-ink` on primary fills. Tint tokens derive from base accent and surface colors. `--control-border` provides a stronger boundary on form controls. Error and warning states pair color with text.

Inter and Instrument Serif Italic are bundled with their licenses under `frontend/src/styles/fonts`. Body copy uses Inter. Selected page headings use Instrument Serif for emphasis.

### Components and source layout

| Location | Use |
| --- | --- |
| `frontend/src/styles/theme.css` | Palette, spacing, radii, sizing, z-index, typography, shadows, and transition tokens. |
| `frontend/src/styles/app.css` | Tailwind entry, base application controls, forms, and preserved account layouts. |
| `frontend/src/styles/workspace.css` | Workspace shell, semantic tint variants, and reusable controls. |
| `frontend/src/styles/planning.css` | Subject master-detail, task board, scheduler, calendar, career map, and analytics layouts. |
| `frontend/src/components/planning-ui.tsx` and `ScheduleTimeline.tsx` | Shared draft drawers, subject picker, timeline placement, and move and resize controls. |
| `frontend/src/context/planning.ts` | Typed preview entities, calendar projections, reference cleanup, and deterministic overlap checks. |
| `frontend/src/components/ui.tsx` | PageHeader, PanelHeader, semantic Badge, ChoiceTabs, SearchField, Dialog and drawer variants, Empty, Alert, and Loading. |
| `frontend/src/components/Brand.tsx` and `IntelligenceOrb.tsx` | Inline SVG identity and advisor illustration. |
| `frontend/src/components/motion.ts` | Shared Framer Motion springs and page and card entrance variants. |
| `frontend/src/layouts/WorkspaceLayout.tsx` | Primary and section navigation, mobile dock, notifications, profile menu and search. |
| `frontend/src/features/account/Fields.tsx` | Labeled form wrappers and password control. |
| `frontend/src/pages` | Route views and local interaction state. Recharts is loaded with the analytics route. |

Use `.btn.primary` for the main action, `.btn.secondary` for alternatives, `.icon-btn` with an accessible label for icon controls, and `.text-link` for navigation inside content. Group content into `.panel` surfaces. Use native inputs and selects inside `Field` for form labels. Use the native dialog wrapper for modal focus and Escape handling. Choose `left` or `right` for drawers, `center` for forms, and `command` for the palette. Render actual collection data inside tables, lists, or charts. Use an `Empty` state when that data is absent.

### Motion and layout

Most transitions use the 140 ms and 220 ms CSS tokens. Framer Motion coordinates page and card entrances and shared active indicators in navigation and segmented controls. Native dialogs use transform and opacity entry and exit, and toasts use AnimatePresence. CSS and MotionConfig honor reduced motion.

At 950 px and below, the main links move to the bottom dock and More menu. The planner shows a vertical week selector on larger screens and a horizontal one on small screens. Calendar opens on the month with an agenda for the selected date. Tasks opens as a list below 840 px.

### Adding pages and connecting data

Register a route in `frontend/src/main.tsx` and a destination in `frontend/src/layouts/navigation.ts`. The command palette picks up the destination automatically. Start with a PageHeader, list or detail surface, and a page-specific empty state. Add route-level lazy loading when the page brings a substantial dependency.

Pass persisted data into typed components through the existing frontend API boundary. Roadmap milestones support objectives, prerequisites, skills, practice tasks, projects and completion criteria. The advisor renders persisted execution results and enables approval after verification. Context fields follow the authenticated student's profile.

### Stage 3 verification status

The final integration run passed 11 Java tests, with the separate committed-account restart workflow and outage-only test skipped in that run. The outage-only test passed separately. The Python suite passed 24 tests, and the frontend suite passed seven tests. TypeScript, ESLint and the production build passed. Headless browser checks covered the advisor, planner, career and replanning pages at 375, 768 and 1366 pixels using synthetic browser fixtures.

The cross-service test exercised roadmap prerequisites, study-plan application, missed-session replanning, contextual advice, edited-session verification, stale proposals, duplicate approval, student isolation and rollback after an injected final database write failure. It used a scripted provider and rollback-only MySQL students. Interrupted-request expiry was tested. Persistence of newly applied AI plans across a full service restart remains unverified with committed test data.

A read-only check on December 10, 2026 confirmed the academic-priority event enum is present in the local database. The current [Stage 4.1 verification](#stage-41-local-planning-and-language) covers committed-plan restart and the provider-free engine. The [Stage 4 Workbench update](#stage-4-database-update) remains necessary for older databases that lack `study_sessions.planning_source`.

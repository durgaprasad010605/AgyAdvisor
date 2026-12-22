-- Consolidated schema for empty installations. Do not run against an existing database.
-- Original upgrade scripts are preserved as comments at the end for reference.
-- AgyAdvisor manual baseline through Stage 5, MySQL 8.0.16 or later.
-- Run the preflight separately. Continue only on an empty schema.
-- For a legacy foundation or a partial run, see Manual MySQL Workbench execution in ../README.md.
-- Enable stop on error in Workbench. MySQL DDL commits statement by statement.
USE agyadvisor_db;

-- PRE-FLIGHT (read only)
SELECT DATABASE() AS target_schema, VERSION() AS server_version,
       @@SESSION.sql_mode AS sql_mode, @@SESSION.foreign_key_checks AS foreign_key_checks;
SELECT TABLE_NAME, TABLE_TYPE
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE()
ORDER BY TABLE_NAME;

-- FRESH FOUNDATION
-- Runtime connections must also use UTC. Only this Workbench session is affected.
SET SESSION time_zone = '+00:00';

CREATE TABLE users (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    email VARCHAR(254) NOT NULL,
    username VARCHAR(32) NOT NULL,
    password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    onboarding_step INT NOT NULL DEFAULT 0,
    onboarded BIT(1) NOT NULL DEFAULT b'0',
    account_status VARCHAR(12) NOT NULL DEFAULT 'ACTIVE',
    version BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    CONSTRAINT uq_users_email UNIQUE (email),
    CONSTRAINT uq_users_username UNIQUE (username),
    CONSTRAINT chk_onboarding_step CHECK (onboarding_step BETWEEN 0 AND 5),
    CONSTRAINT chk_users_status CHECK (account_status IN ('ACTIVE', 'DISABLED')),
    CONSTRAINT chk_users_name CHECK (CHAR_LENGTH(TRIM(name)) > 0),
    CONSTRAINT chk_users_phone CHECK (REGEXP_LIKE(phone, '^[+]?[1-9][0-9]{7,14}$', 'c')),
    CONSTRAINT chk_users_email CHECK (REGEXP_LIKE(email, '^[^[:space:]@]+@[^[:space:]@]+$', 'c')),
    CONSTRAINT chk_users_username CHECK (REGEXP_LIKE(username, '^[A-Za-z0-9_]{3,32}$', 'c')),
    CONSTRAINT chk_users_hash CHECK (
        REGEXP_LIKE(password_hash, '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$', 'c')
        OR REGEXP_LIKE(password_hash,
            '^[$]2[aby][$](0[4-9]|[12][0-9]|3[01])[$][./A-Za-z0-9]{53}$', 'c'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE student_profile_sections (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    section VARCHAR(20) NOT NULL,
    data JSON NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    CONSTRAINT uq_student_section UNIQUE (user_id, section),
    CONSTRAINT fk_section_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT chk_section CHECK (section IN ('ACADEMIC','CAREER','SKILLS','AVAILABILITY','GOALS','SETTINGS')),
    CONSTRAINT chk_sections_object CHECK (JSON_TYPE(data) = 'OBJECT')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE login_sessions (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    expires_at TIMESTAMP(6) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    INDEX ix_session_user_expiry (user_id, expires_at),
    CONSTRAINT fk_session_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE password_recoveries (
    user_id BIGINT NOT NULL PRIMARY KEY,
    challenge_id VARCHAR(36) NOT NULL,
    otp_verifier VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin,
    issued_at TIMESTAMP(6) NOT NULL,
    otp_expires_at TIMESTAMP(6) NOT NULL,
    attempts INT NOT NULL DEFAULT 0,
    reset_verifier VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin,
    reset_expires_at TIMESTAMP(6),
    CONSTRAINT fk_recovery_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT chk_recovery_attempts CHECK (attempts BETWEEN 0 AND 5),
    CONSTRAINT chk_recovery_expiry CHECK (otp_expires_at > issued_at),
    CONSTRAINT chk_recovery_state CHECK (
        (otp_verifier IS NOT NULL AND reset_verifier IS NULL AND reset_expires_at IS NULL)
        OR (otp_verifier IS NULL AND reset_verifier IS NOT NULL AND reset_expires_at IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

-- STAGE 1.3.1 CORE EXTENSION
-- Composite foreign keys enforce same-user links. Default delete action restricts.
CREATE TABLE career_goals (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    title VARCHAR(100) NOT NULL,
    objectives TEXT,
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    archived_at DATETIME(6),
    -- MySQL unique keys allow multiple NULLs.
    primary_slot TINYINT GENERATED ALWAYS AS
        (CASE WHEN is_primary = TRUE AND archived_at IS NULL THEN 1 ELSE NULL END) STORED,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_goal_owner (user_id, id),
    UNIQUE KEY uq_goal_title (user_id, title),
    UNIQUE KEY uq_goal_primary (user_id, primary_slot),
    CONSTRAINT fk_goal_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT chk_goal_primary CHECK (is_primary IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE student_skills (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    name VARCHAR(80) NOT NULL,
    category VARCHAR(60),
    proficiency ENUM('BEGINNER','INTERMEDIATE','ADVANCED'),
    target_proficiency ENUM('BEGINNER','INTERMEDIATE','ADVANCED'),
    status ENUM('EXISTING','LEARNING','COMPLETED') DEFAULT NULL,
    archived_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_skill_owner (user_id, id),
    UNIQUE KEY uq_skill_name (user_id, name),
    CONSTRAINT fk_skill_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT chk_skill_name CHECK (CHAR_LENGTH(TRIM(name)) > 0),
    CONSTRAINT chk_skill_status CHECK (status IS NULL OR proficiency IS NOT NULL OR status = 'LEARNING')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE career_roadmaps (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    goal_id BIGINT NOT NULL,
    title VARCHAR(160) NOT NULL,
    origin ENUM('MANUAL','ADVISOR') NOT NULL DEFAULT 'MANUAL',
    archived_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_roadmap_owner (user_id, id),
    CONSTRAINT fk_roadmap_goal FOREIGN KEY (user_id, goal_id) REFERENCES career_goals(user_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE roadmap_milestones (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    roadmap_id BIGINT NOT NULL,
    position INT UNSIGNED NOT NULL,
    title VARCHAR(160) NOT NULL,
    learning_objective TEXT,
    concepts JSON,
    practice_activities JSON,
    project_objective TEXT,
    completion_criteria JSON,
    earliest_date DATE,
    estimated_minutes INT UNSIGNED,
    due_date DATE,
    status ENUM('UPCOMING','CURRENT','BLOCKED','COMPLETED') NOT NULL DEFAULT 'UPCOMING',
    completed_at DATETIME(6),
    archived_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_milestone_owner (user_id, id),
    UNIQUE KEY uq_milestone_roadmap (user_id, roadmap_id, id),
    UNIQUE KEY uq_milestone_position (user_id, roadmap_id, position),
    CONSTRAINT fk_milestone_roadmap FOREIGN KEY (user_id, roadmap_id) REFERENCES career_roadmaps(user_id, id),
    CONSTRAINT chk_milestone_lists CHECK (
        (concepts IS NULL OR JSON_TYPE(concepts) = 'ARRAY')
        AND (practice_activities IS NULL OR JSON_TYPE(practice_activities) = 'ARRAY')
        AND (completion_criteria IS NULL OR JSON_TYPE(completion_criteria) = 'ARRAY')),
    CONSTRAINT chk_milestone_completed CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE milestone_prerequisites (
    user_id BIGINT NOT NULL,
    roadmap_id BIGINT NOT NULL,
    milestone_id BIGINT NOT NULL,
    prerequisite_id BIGINT NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (user_id, roadmap_id, milestone_id, prerequisite_id),
    CONSTRAINT fk_prereq_milestone FOREIGN KEY (user_id, roadmap_id, milestone_id)
        REFERENCES roadmap_milestones(user_id, roadmap_id, id),
    INDEX ix_prereq_required_owner (user_id, prerequisite_id),
    CONSTRAINT fk_prereq_required_owner FOREIGN KEY (user_id, prerequisite_id)
        REFERENCES roadmap_milestones(user_id, id),
    CONSTRAINT chk_prereq_self CHECK (milestone_id <> prerequisite_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE milestone_skills (
    user_id BIGINT NOT NULL,
    milestone_id BIGINT NOT NULL,
    skill_id BIGINT NOT NULL,
    required_proficiency ENUM('BEGINNER','INTERMEDIATE','ADVANCED'),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (user_id, milestone_id, skill_id),
    CONSTRAINT fk_requirement_milestone FOREIGN KEY (user_id, milestone_id)
        REFERENCES roadmap_milestones(user_id, id),
    CONSTRAINT fk_requirement_skill FOREIGN KEY (user_id, skill_id)
        REFERENCES student_skills(user_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE subjects (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    title VARCHAR(160) NOT NULL,
    code VARCHAR(24),
    semester TINYINT UNSIGNED,
    study_requirement JSON,
    subject_type ENUM('THEORY','PRACTICAL','LABORATORY','ELECTIVE','OTHER') NOT NULL DEFAULT 'OTHER',
    faculty VARCHAR(120),
    description TEXT,
    color CHAR(7),
    priority ENUM('LOW','NORMAL','HIGH') NOT NULL DEFAULT 'NORMAL',
    archived_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_subject_owner (user_id, id),
    CONSTRAINT fk_subject_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT chk_subject_semester CHECK (semester BETWEEN 1 AND 30)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE syllabus_imports (
    id CHAR(36) PRIMARY KEY,
    user_id BIGINT NOT NULL,
    fingerprint CHAR(64) NOT NULL,
    status ENUM('READING','REVIEW','CANCELLED','FAILED','SAVED') NOT NULL,
    result JSON,
    error_message VARCHAR(240),
    created_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6) NOT NULL,
    updated_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6) NOT NULL ON UPDATE CURRENT_TIMESTAMP(6),
    INDEX ix_syllabus_owner (user_id, fingerprint, status),
    CONSTRAINT fk_syllabus_owner FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE syllabus_units (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    subject_id BIGINT NOT NULL,
    position INT UNSIGNED NOT NULL,
    title VARCHAR(160) NOT NULL,
    archived_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_unit_owner (user_id, id),
    UNIQUE KEY uq_unit_position (user_id, subject_id, position),
    CONSTRAINT fk_unit_subject FOREIGN KEY (user_id, subject_id) REFERENCES subjects(user_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE syllabus_topics (
    learning_details JSON,
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    unit_id BIGINT NOT NULL,
    position INT UNSIGNED NOT NULL,
    title VARCHAR(160) NOT NULL,
    completed_at DATETIME(6),
    archived_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_topic_position (user_id, unit_id, position),
    CONSTRAINT fk_topic_unit FOREIGN KEY (user_id, unit_id) REFERENCES syllabus_units(user_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE examinations (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    subject_id BIGINT,
    title VARCHAR(160) NOT NULL,
    exam_date DATE,
    starts_at DATETIME(6),
    ends_at DATETIME(6),
    archived_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    INDEX ix_exam_date (user_id, exam_date),
    INDEX ix_exam_start (user_id, starts_at),
    CONSTRAINT fk_exam_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT fk_exam_subject FOREIGN KEY (user_id, subject_id) REFERENCES subjects(user_id, id),
    CONSTRAINT chk_exam_date CHECK ((exam_date IS NULL) <> (starts_at IS NULL)),
    CONSTRAINT chk_exam_end CHECK (ends_at IS NULL OR (starts_at IS NOT NULL AND ends_at > starts_at))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE tasks (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    subject_id BIGINT,
    milestone_id BIGINT,
    title VARCHAR(160) NOT NULL,
    description TEXT,
    category ENUM('ASSIGNMENT','ACADEMIC','CAREER','PERSONAL','EXAMINATION','LABORATORY','PROJECT','PRESENTATION','REVISION','OTHER') NOT NULL,
    priority ENUM('LOW','NORMAL','HIGH') NOT NULL DEFAULT 'NORMAL',
    status ENUM('TODO','IN_PROGRESS','COMPLETED','CANCELLED') NOT NULL DEFAULT 'TODO',
    due_date DATE,
    due_at DATETIME(6),
    estimated_minutes INT UNSIGNED NOT NULL DEFAULT 0,
    completed_at DATETIME(6),
    archived_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_task_owner (user_id, id),
    INDEX ix_task_due_date (user_id, due_date),
    INDEX ix_task_due_at (user_id, due_at),
    INDEX ix_task_completed (user_id, completed_at),
    CONSTRAINT fk_task_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT fk_task_subject FOREIGN KEY (user_id, subject_id) REFERENCES subjects(user_id, id),
    CONSTRAINT fk_task_milestone FOREIGN KEY (user_id, milestone_id) REFERENCES roadmap_milestones(user_id, id),
    CONSTRAINT chk_task_deadline CHECK (due_date IS NULL OR due_at IS NULL),
    CONSTRAINT chk_task_completed CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE daily_study_plans (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    plan_date DATE NOT NULL,
    time_zone VARCHAR(80) NOT NULL DEFAULT 'Asia/Kolkata',
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_plan_owner (user_id, id),
    UNIQUE KEY uq_plan_date (user_id, plan_date),
    CONSTRAINT fk_plan_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE study_sessions (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    plan_id BIGINT NOT NULL,
    task_id BIGINT,
    subject_id BIGINT,
    milestone_id BIGINT,
    title VARCHAR(160) NOT NULL,
    category ENUM('ACADEMIC','CAREER','REVISION','BREAK','ASSIGNMENT','EXAMINATION','PROJECT','OTHER') NOT NULL,
    priority ENUM('LOW','NORMAL','HIGH') NOT NULL DEFAULT 'NORMAL',
    notes TEXT,
    starts_at DATETIME(6) NOT NULL,
    ends_at DATETIME(6) NOT NULL,
    status ENUM('SCHEDULED','COMPLETED','MISSED','CANCELLED','IN_PROGRESS') NOT NULL DEFAULT 'SCHEDULED',
    origin ENUM('MANUAL','ADVISOR') NOT NULL DEFAULT 'MANUAL',
    completed_at DATETIME(6),
    actual_minutes INT UNSIGNED,
    check_in_reason VARCHAR(400),
    planning_source VARCHAR(128),
    learning_feedback JSON,
    unconfirmed_at DATETIME(6),
    INDEX ix_session_reconcile(status,unconfirmed_at,ends_at),
    version BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_study_owner (user_id, id),
    INDEX ix_study_start (user_id, starts_at),
    INDEX ix_study_completed (user_id, completed_at),
    CONSTRAINT fk_study_plan FOREIGN KEY (user_id, plan_id) REFERENCES daily_study_plans(user_id, id),
    CONSTRAINT fk_study_task FOREIGN KEY (user_id, task_id) REFERENCES tasks(user_id, id),
    CONSTRAINT fk_study_subject FOREIGN KEY (user_id, subject_id) REFERENCES subjects(user_id, id),
    CONSTRAINT fk_study_milestone FOREIGN KEY (user_id, milestone_id) REFERENCES roadmap_milestones(user_id, id),
    CONSTRAINT chk_study_interval CHECK (ends_at > starts_at),
    CONSTRAINT chk_study_completed CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL)),
    CONSTRAINT chk_study_actual CHECK (actual_minutes IS NULL OR status = 'COMPLETED')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE calendar_events (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    subject_id BIGINT,
    title VARCHAR(160) NOT NULL,
    description TEXT,
    category ENUM('DEADLINE','OTHER') NOT NULL DEFAULT 'OTHER',
    event_date DATE,
    starts_at DATETIME(6),
    ends_at DATETIME(6),
    archived_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    INDEX ix_event_date (user_id, event_date),
    INDEX ix_event_start (user_id, starts_at),
    CONSTRAINT fk_event_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT fk_event_subject FOREIGN KEY (user_id, subject_id) REFERENCES subjects(user_id, id),
    CONSTRAINT chk_event_date CHECK ((event_date IS NULL) <> (starts_at IS NULL)),
    CONSTRAINT chk_event_end CHECK (ends_at IS NULL OR (starts_at IS NOT NULL AND ends_at > starts_at))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

-- FUTURE ADVISOR AND ADAPTIVE REPLANNING
CREATE TABLE advisor_conversations (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    title VARCHAR(160),
    archived_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_conversation_owner (user_id, id),
    CONSTRAINT fk_conversation_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE advisor_messages (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    conversation_id BIGINT NOT NULL,
    role ENUM('STUDENT','ADVISOR') NOT NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    INDEX ix_message_order (user_id, conversation_id, id),
    CONSTRAINT fk_message_conversation FOREIGN KEY (user_id, conversation_id)
        REFERENCES advisor_conversations(user_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE scheduling_issues (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    session_id BIGINT,
    task_id BIGINT,
    kind ENUM('OVERLAP','MISSED_SESSION','DEADLINE_CHANGED','AVAILABILITY_CHANGED','SESSION_RESCHEDULED','SESSION_CANCELLED','URGENT_TASK','CAREER_CHANGED','OVERDUE_TASK','ACADEMIC_PRIORITIES_CHANGED','SUBJECT_REQUIREMENTS','PARTIAL_SESSION','COMMITMENT_ADDED','NEW_ASSIGNMENT','MILESTONE_COMPLETED') NOT NULL,
    dedupe_key VARCHAR(100),
    details JSON NOT NULL,
    resolved_at DATETIME(6),
    analyzed_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_issue_owner (user_id, id),
    UNIQUE KEY uq_issue_dedupe (user_id, dedupe_key),
    INDEX ix_issue_dispatch (analyzed_at, resolved_at, created_at),
    INDEX ix_issue_open (user_id, resolved_at, kind),
    CONSTRAINT fk_issue_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT fk_issue_session FOREIGN KEY (user_id, session_id) REFERENCES study_sessions(user_id, id),
    CONSTRAINT fk_issue_task FOREIGN KEY (user_id, task_id) REFERENCES tasks(user_id, id),
    CONSTRAINT chk_issue_details CHECK (JSON_TYPE(details) = 'OBJECT')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE planning_requests (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    conversation_id BIGINT,
    trigger_issue_id BIGINT,
    kind ENUM('ADVICE','STUDY_PLAN','CAREER_ROADMAP','REPLAN','JOURNEY','INTERPRET') NOT NULL,
    instructions TEXT NOT NULL,
    status ENUM('QUEUED','RUNNING','SUCCEEDED','FAILED') NOT NULL DEFAULT 'QUEUED',
    execution_ref VARCHAR(120),
    execution_started_at DATETIME(6),
    execution_finished_at DATETIME(6),
    error_code VARCHAR(80),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_request_owner (user_id, id),
    INDEX ix_request_status (user_id, status, created_at),
    CONSTRAINT fk_request_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT fk_request_conversation FOREIGN KEY (user_id, conversation_id)
        REFERENCES advisor_conversations(user_id, id),
    CONSTRAINT fk_request_issue FOREIGN KEY (user_id, trigger_issue_id) REFERENCES scheduling_issues(user_id, id),
    CONSTRAINT chk_request_execution CHECK (execution_finished_at IS NULL
        OR (execution_started_at IS NOT NULL AND execution_finished_at >= execution_started_at))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE plan_proposals (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    request_id BIGINT NOT NULL,
    status ENUM('PENDING','APPROVED','REJECTED','SUPERSEDED') NOT NULL DEFAULT 'PENDING',
    explanation TEXT NOT NULL,
    recommendations JSON,
    constraint_results JSON NOT NULL,
    decided_at DATETIME(6),
    applied_at DATETIME(6),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_proposal_owner (user_id, id),
    INDEX ix_proposal_status (user_id, status, created_at),
    CONSTRAINT fk_proposal_request FOREIGN KEY (user_id, request_id) REFERENCES planning_requests(user_id, id),
    CONSTRAINT chk_proposal_checks CHECK (JSON_TYPE(constraint_results) = 'ARRAY'),
    CONSTRAINT chk_proposal_decision CHECK (
        (status IN ('APPROVED','REJECTED')) = (decided_at IS NOT NULL)),
    CONSTRAINT chk_proposal_applied CHECK (applied_at IS NULL OR
        (status = 'APPROVED' AND decided_at IS NOT NULL AND applied_at >= decided_at))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE proposed_session_changes (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    proposal_id BIGINT NOT NULL,
    session_id BIGINT,
    applied_session_id BIGINT,
    operation ENUM('ADD','MOVE','CANCEL') NOT NULL,
    expected_session_version BIGINT,
    previous_start DATETIME(6),
    previous_end DATETIME(6),
    proposed_start DATETIME(6),
    proposed_end DATETIME(6),
    new_title VARCHAR(160),
    new_category ENUM('ACADEMIC','CAREER','REVISION','BREAK'),
    task_id BIGINT,
    subject_id BIGINT,
    milestone_id BIGINT,
    explanation TEXT NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_change_target (user_id, proposal_id, session_id),
    CONSTRAINT fk_change_proposal FOREIGN KEY (user_id, proposal_id) REFERENCES plan_proposals(user_id, id),
    CONSTRAINT fk_change_target FOREIGN KEY (user_id, session_id) REFERENCES study_sessions(user_id, id),
    CONSTRAINT fk_change_applied FOREIGN KEY (user_id, applied_session_id) REFERENCES study_sessions(user_id, id),
    CONSTRAINT fk_change_task FOREIGN KEY (user_id, task_id) REFERENCES tasks(user_id, id),
    CONSTRAINT fk_change_subject FOREIGN KEY (user_id, subject_id) REFERENCES subjects(user_id, id),
    CONSTRAINT fk_change_milestone FOREIGN KEY (user_id, milestone_id) REFERENCES roadmap_milestones(user_id, id),
    CONSTRAINT chk_change_previous CHECK (
        (operation = 'ADD' AND session_id IS NULL AND expected_session_version IS NULL
            AND previous_start IS NULL AND previous_end IS NULL)
        OR (operation IN ('MOVE','CANCEL') AND session_id IS NOT NULL AND expected_session_version IS NOT NULL
            AND previous_start IS NOT NULL AND previous_end IS NOT NULL AND previous_end > previous_start)),
    CONSTRAINT chk_change_proposed CHECK (
        (operation = 'CANCEL' AND proposed_start IS NULL AND proposed_end IS NULL)
        OR (operation IN ('MOVE','ADD') AND proposed_start IS NOT NULL AND proposed_end IS NOT NULL
            AND proposed_end > proposed_start)),
    CONSTRAINT chk_change_add_fields CHECK (
        (operation = 'ADD' AND new_title IS NOT NULL AND new_category IS NOT NULL)
        OR (operation <> 'ADD' AND new_title IS NULL AND new_category IS NULL
            AND applied_session_id IS NULL AND task_id IS NULL AND subject_id IS NULL AND milestone_id IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE planning_notification_reads (
  user_id BIGINT NOT NULL,
  notification_key VARCHAR(100) NOT NULL,
  read_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (user_id, notification_key),
  CONSTRAINT fk_planning_notification_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

-- VERIFICATION (read only). Expected: 26 base tables.
SELECT COUNT(*) AS base_table_count
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE';

SELECT TABLE_NAME, ENGINE, TABLE_COLLATION
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
ORDER BY TABLE_NAME;

SELECT TABLE_NAME, CONSTRAINT_TYPE, CONSTRAINT_NAME, ENFORCED
FROM information_schema.TABLE_CONSTRAINTS
WHERE CONSTRAINT_SCHEMA = DATABASE()
ORDER BY TABLE_NAME, CONSTRAINT_TYPE, CONSTRAINT_NAME;

SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, DELETE_RULE
FROM information_schema.REFERENTIAL_CONSTRAINTS
WHERE CONSTRAINT_SCHEMA = DATABASE()
ORDER BY TABLE_NAME, CONSTRAINT_NAME;

SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX;

SELECT 'users' AS table_name, COUNT(*) AS row_count FROM users
UNION ALL SELECT 'tasks', COUNT(*) FROM tasks
UNION ALL SELECT 'study_sessions', COUNT(*) FROM study_sessions
UNION ALL SELECT 'plan_proposals', COUNT(*) FROM plan_proposals;


-- Historical upgrade (reference only): database/stage_1_3_2_authentication.sql
-- -- Stage 1.3.2: PBKDF2 passwords and password recovery.
-- -- Run after Stage 1.3.1. Enable stop-on-error in MySQL Workbench.
-- -- If chk_users_hash is absent, skip only DROP CHECK. If a block was
-- -- already applied, verify it and skip it when resuming.
--
-- USE agyadvisor_db;
-- SET SESSION time_zone = '+00:00';
--
-- -- 1. Widen the password hash column and allow PBKDF2 and legacy BCrypt.
-- ALTER TABLE users DROP CHECK chk_users_hash;
--
-- ALTER TABLE users
--     MODIFY COLUMN password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
--     ADD CONSTRAINT chk_users_hash CHECK (
--         REGEXP_LIKE(password_hash, '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$', 'c')
--         OR REGEXP_LIKE(password_hash,
--             '^[$]2[aby][$](0[4-9]|[12][0-9]|3[01])[$][./A-Za-z0-9]{53}$', 'c'));
--
-- -- 2. Add password recovery.
-- CREATE TABLE password_recoveries (
--     user_id BIGINT NOT NULL PRIMARY KEY,
--     challenge_id VARCHAR(36) NOT NULL,
--     otp_verifier VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin,
--     issued_at TIMESTAMP(6) NOT NULL,
--     otp_expires_at TIMESTAMP(6) NOT NULL,
--     attempts INT NOT NULL DEFAULT 0,
--     reset_verifier VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin,
--     reset_expires_at TIMESTAMP(6),
--     CONSTRAINT fk_recovery_user FOREIGN KEY (user_id) REFERENCES users(id),
--     CONSTRAINT chk_recovery_attempts CHECK (attempts BETWEEN 0 AND 5),
--     CONSTRAINT chk_recovery_expiry CHECK (otp_expires_at > issued_at),
--     CONSTRAINT chk_recovery_state CHECK (
--         (otp_verifier IS NOT NULL AND reset_verifier IS NULL AND reset_expires_at IS NULL)
--         OR (otp_verifier IS NULL AND reset_verifier IS NOT NULL AND reset_expires_at IS NOT NULL))
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;
--
-- -- 3. Verify the upgrade.
-- SHOW CREATE TABLE users;
-- SHOW TABLES FROM agyadvisor_db LIKE 'password_recoveries';


-- Historical upgrade (reference only): database/stage_4_3.sql
-- -- Run once in MySQL Workbench. Existing data is retained.
-- USE agyadvisor_db;
-- SET @change = IF(EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='study_sessions' AND column_name='planning_source'), 'SELECT 1', 'ALTER TABLE study_sessions ADD COLUMN planning_source VARCHAR(128)');
-- PREPARE step FROM @change;
-- EXECUTE step;
-- DEALLOCATE PREPARE step;
-- SET @change = IF(EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='syllabus_topics' AND column_name='learning_details'), 'SELECT 1', 'ALTER TABLE syllabus_topics ADD COLUMN learning_details JSON');
-- PREPARE step FROM @change;
-- EXECUTE step;
-- DEALLOCATE PREPARE step;
-- CREATE TABLE IF NOT EXISTS planning_notification_reads (
--   user_id BIGINT NOT NULL,
--   notification_key VARCHAR(100) NOT NULL,
--   read_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
--   PRIMARY KEY (user_id, notification_key),
--   CONSTRAINT fk_planning_notification_user FOREIGN KEY (user_id) REFERENCES users(id)
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;
-- CREATE TABLE IF NOT EXISTS syllabus_imports (
--     id CHAR(36) PRIMARY KEY,
--     user_id BIGINT NOT NULL,
--     fingerprint CHAR(64) NOT NULL,
--     status ENUM('READING','REVIEW','CANCELLED','FAILED','SAVED') NOT NULL,
--     result JSON,
--     error_message VARCHAR(240),
--     created_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6) NOT NULL,
--     updated_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6) NOT NULL ON UPDATE CURRENT_TIMESTAMP(6),
--     INDEX ix_syllabus_owner (user_id, fingerprint, status),
--     CONSTRAINT fk_syllabus_owner FOREIGN KEY (user_id) REFERENCES users(id)
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;


-- Historical upgrade (reference only): database/stage_5.sql
-- -- Apply to an existing Stage 4.3 schema in MySQL Workbench.
-- USE agyadvisor_db;
-- SET @change = IF(EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='study_sessions' AND column_name='learning_feedback'), 'SELECT 1', 'ALTER TABLE study_sessions ADD COLUMN learning_feedback JSON');
-- PREPARE step FROM @change;
-- EXECUTE step;
-- DEALLOCATE PREPARE step;
-- SET @change = IF(EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='study_sessions' AND column_name='unconfirmed_at'), 'SELECT 1', 'ALTER TABLE study_sessions ADD COLUMN unconfirmed_at DATETIME(6), ADD INDEX ix_session_reconcile(status,unconfirmed_at,ends_at)');
-- PREPARE step FROM @change;
-- EXECUTE step;
-- DEALLOCATE PREPARE step;

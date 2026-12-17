-- Run once in MySQL Workbench. Existing data is retained.
USE agyadvisor_db;
SET @change = IF(EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='study_sessions' AND column_name='planning_source'), 'SELECT 1', 'ALTER TABLE study_sessions ADD COLUMN planning_source VARCHAR(128)');
PREPARE step FROM @change;
EXECUTE step;
DEALLOCATE PREPARE step;
SET @change = IF(EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='syllabus_topics' AND column_name='learning_details'), 'SELECT 1', 'ALTER TABLE syllabus_topics ADD COLUMN learning_details JSON');
PREPARE step FROM @change;
EXECUTE step;
DEALLOCATE PREPARE step;
CREATE TABLE IF NOT EXISTS planning_notification_reads (
  user_id BIGINT NOT NULL,
  notification_key VARCHAR(100) NOT NULL,
  read_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (user_id, notification_key),
  CONSTRAINT fk_planning_notification_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;
CREATE TABLE IF NOT EXISTS syllabus_imports (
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

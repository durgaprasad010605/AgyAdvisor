-- Apply to an existing Stage 4.3 schema in MySQL Workbench.
USE agyadvisor_db;
SET @change = IF(EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='study_sessions' AND column_name='learning_feedback'), 'SELECT 1', 'ALTER TABLE study_sessions ADD COLUMN learning_feedback JSON');
PREPARE step FROM @change;
EXECUTE step;
DEALLOCATE PREPARE step;
SET @change = IF(EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='study_sessions' AND column_name='unconfirmed_at'), 'SELECT 1', 'ALTER TABLE study_sessions ADD COLUMN unconfirmed_at DATETIME(6), ADD INDEX ix_session_reconcile(status,unconfirmed_at,ends_at)');
PREPARE step FROM @change;
EXECUTE step;
DEALLOCATE PREPARE step;

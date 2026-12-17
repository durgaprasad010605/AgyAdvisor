-- Stage 1.3.2: PBKDF2 passwords and password recovery.
-- Run after Stage 1.3.1. Enable stop-on-error in MySQL Workbench.
-- If chk_users_hash is absent, skip only DROP CHECK. If a block was
-- already applied, verify it and skip it when resuming.

USE agyadvisor_db;
SET SESSION time_zone = '+00:00';

-- 1. Widen the password hash column and allow PBKDF2 and legacy BCrypt.
ALTER TABLE users DROP CHECK chk_users_hash;

ALTER TABLE users
    MODIFY COLUMN password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    ADD CONSTRAINT chk_users_hash CHECK (
        REGEXP_LIKE(password_hash, '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$', 'c')
        OR REGEXP_LIKE(password_hash,
            '^[$]2[aby][$](0[4-9]|[12][0-9]|3[01])[$][./A-Za-z0-9]{53}$', 'c'));

-- 2. Add password recovery.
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

-- 3. Verify the upgrade.
SHOW CREATE TABLE users;
SHOW TABLES FROM agyadvisor_db LIKE 'password_recoveries';

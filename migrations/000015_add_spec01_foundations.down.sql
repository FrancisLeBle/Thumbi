-- 000015_add_spec01_foundations.down.sql
-- Revierte limpiamente los cambios estructurales introducidos por 000015_add_spec01_foundations.up.sql

DROP TABLE IF EXISTS user_notification_preferences;

DROP INDEX IF EXISTS idx_vehicles_user_active;

ALTER TABLE vehicles
    DROP COLUMN IF EXISTS is_active;

ALTER TABLE users
    DROP COLUMN IF EXISTS password_hash,
    DROP COLUMN IF EXISTS email_verified,
    DROP COLUMN IF EXISTS phone;

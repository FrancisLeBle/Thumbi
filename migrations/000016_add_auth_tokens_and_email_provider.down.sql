-- 000016_add_auth_tokens_and_email_provider.down.sql
-- Revierte las tablas e índices de tokens de autenticación introducidos en 000016.
-- Nota: PostgreSQL no admite eliminar un valor individual de un tipo ENUM existente (auth_provider_enum) sin recrearlo.

DROP INDEX IF EXISTS idx_password_reset_tokens_expires_at;
DROP INDEX IF EXISTS idx_password_reset_tokens_user_id;
DROP TABLE IF EXISTS password_reset_tokens;

DROP INDEX IF EXISTS idx_email_verification_tokens_expires_at;
DROP INDEX IF EXISTS idx_email_verification_tokens_user_id;
DROP TABLE IF EXISTS email_verification_tokens;

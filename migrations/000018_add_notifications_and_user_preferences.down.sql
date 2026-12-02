-- 000018_add_notifications_and_user_preferences.down.sql

DROP TABLE IF EXISTS user_privacy_settings;
DROP TABLE IF EXISTS user_notification_preferences;
DROP INDEX IF EXISTS idx_user_notifications_user_unread;
DROP INDEX IF EXISTS idx_user_notifications_user_created;
DROP TABLE IF EXISTS user_notifications;

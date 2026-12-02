-- 000017_add_manual_kyc_and_vehicle_review.down.sql

DROP INDEX IF EXISTS idx_vehicles_pending_review;
DROP INDEX IF EXISTS idx_kyc_pending_review;
DROP INDEX IF EXISTS idx_vehicles_one_active_per_user;

ALTER TABLE vehicles
    DROP COLUMN IF EXISTS reviewed_by;

ALTER TABLE kyc_verifications
    DROP COLUMN IF EXISTS reviewed_at,
    DROP COLUMN IF EXISTS reviewed_by;

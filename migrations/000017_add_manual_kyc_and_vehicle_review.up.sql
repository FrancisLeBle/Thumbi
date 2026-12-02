-- 000017_add_manual_kyc_and_vehicle_review.up.sql
-- Spec 03: Auditoría de revisión manual KYC/vehículos, cola de pendientes e índice único de vehículo activo por usuario.

ALTER TABLE kyc_verifications
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE vehicles
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- Garantizar como máximo un vehículo activo por usuario antes de crear el índice único parcial
WITH ranked_active AS (
    SELECT
        id,
        ROW_NUMBER() OVER (
            PARTITION BY user_id
            ORDER BY (status = 'APPROVED') DESC, created_at DESC, id DESC
        ) AS rn
    FROM vehicles
    WHERE is_active = TRUE
)
UPDATE vehicles v
SET is_active = FALSE
FROM ranked_active r
WHERE v.id = r.id
  AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicles_one_active_per_user
    ON vehicles(user_id)
    WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_kyc_pending_review
    ON kyc_verifications(status, created_at ASC)
    WHERE status IN ('PENDING_VERIFICATION', 'PENDING_MANUAL_REVIEW');

CREATE INDEX IF NOT EXISTS idx_vehicles_pending_review
    ON vehicles(status, created_at ASC)
    WHERE status = 'PENDING_VERIFICATION';

-- Existing sessions retain their legacy price semantics. Only the new booked
-- entry path writes PENDING_CALCULATION; zero is a placeholder, never free parking.
ALTER TABLE parking_sessions
    ADD COLUMN pricing_status VARCHAR(24) NOT NULL DEFAULT 'LEGACY'
        CHECK (pricing_status IN ('LEGACY','PENDING_CALCULATION','FINALIZED')),
    ADD COLUMN pricing_tariff_version INTEGER,
    ADD COLUMN pricing_finalized_at TIMESTAMPTZ,
    ADD CONSTRAINT chk_parking_session_pricing_marker CHECK (
        (pricing_status='LEGACY' AND pricing_tariff_version IS NULL AND pricing_finalized_at IS NULL)
        OR (pricing_status='PENDING_CALCULATION' AND reservation_id IS NOT NULL
            AND pricing_tariff_version IS NOT NULL AND pricing_tariff_version>0
            AND pricing_finalized_at IS NULL AND base_fee=0 AND total_fee=0
            AND status NOT IN ('PAID','COMPLETED') AND paid_at IS NULL AND exit_at IS NULL)
        OR (pricing_status='FINALIZED' AND reservation_id IS NOT NULL
            AND pricing_tariff_version IS NOT NULL AND pricing_tariff_version>0
            AND pricing_finalized_at IS NOT NULL AND pricing_finalized_at>=entry_at)
    );
-- Explicit ordinary walk-in provenance. No repricing or backfill of existing rows.
-- Pending numeric zero remains a storage sentinel, not an actual fee or exit right.
ALTER TABLE parking_sessions
    ADD COLUMN walk_in_pricing BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN walk_in_tariff_fingerprint VARCHAR(64),
    DROP CONSTRAINT chk_parking_session_pricing_marker,
    ADD CONSTRAINT chk_walk_in_tariff_fingerprint CHECK (
        (NOT walk_in_pricing AND walk_in_tariff_fingerprint IS NULL)
        OR (walk_in_pricing AND walk_in_tariff_fingerprint IS NOT NULL
            AND walk_in_tariff_fingerprint ~ '^[0-9a-f]{64}$')
    ),
    ADD CONSTRAINT chk_parking_session_pricing_marker CHECK (
        (pricing_status='LEGACY' AND NOT walk_in_pricing
            AND pricing_tariff_version IS NULL AND pricing_finalized_at IS NULL)
        OR (pricing_status='PENDING_CALCULATION'
            AND ((reservation_id IS NOT NULL AND NOT walk_in_pricing)
                OR (reservation_id IS NULL AND walk_in_pricing))
            AND pricing_tariff_version IS NOT NULL AND pricing_tariff_version>0
            AND pricing_finalized_at IS NULL AND base_fee=0 AND total_fee=0
            AND status NOT IN ('PAID','COMPLETED') AND paid_at IS NULL AND exit_at IS NULL)
        OR (pricing_status='FINALIZED'
            AND ((reservation_id IS NOT NULL AND NOT walk_in_pricing)
                OR (reservation_id IS NULL AND walk_in_pricing))
            AND pricing_tariff_version IS NOT NULL AND pricing_tariff_version>0
            AND pricing_finalized_at IS NOT NULL AND pricing_finalized_at>=entry_at)
    );

-- Origin is selected at insertion. Existing legacy/booked rows cannot be
-- converted to this lane; a walk-in's admission pin cannot be rewritten.
-- Other legacy/booked updates and later truthful fee/status writes are unchanged.
CREATE FUNCTION smartpark_guard_walk_in_pricing_pin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.walk_in_pricing IS DISTINCT FROM NEW.walk_in_pricing OR
        (OLD.walk_in_pricing AND (
            OLD.lot_id IS DISTINCT FROM NEW.lot_id OR
            OLD.vehicle_type IS DISTINCT FROM NEW.vehicle_type OR
            OLD.entry_at IS DISTINCT FROM NEW.entry_at OR
            OLD.reservation_id IS DISTINCT FROM NEW.reservation_id OR
            OLD.tariff_id IS DISTINCT FROM NEW.tariff_id OR
            OLD.pricing_tariff_version IS DISTINCT FROM NEW.pricing_tariff_version OR
            OLD.walk_in_tariff_fingerprint IS DISTINCT FROM NEW.walk_in_tariff_fingerprint)) THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Walk-in pricing admission origin/pin is immutable';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_walk_in_pricing_pin_immutable
    BEFORE UPDATE OF walk_in_pricing, walk_in_tariff_fingerprint, lot_id, vehicle_type,
        entry_at, reservation_id, tariff_id, pricing_tariff_version ON parking_sessions
    FOR EACH ROW EXECUTE FUNCTION smartpark_guard_walk_in_pricing_pin();

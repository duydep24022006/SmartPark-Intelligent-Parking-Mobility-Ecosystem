-- Internal initial booked settlement receipt; not an exit permission or a public payment API.
CREATE TABLE booked_initial_settlements (
    id UUID PRIMARY KEY,
    session_id UUID NOT NULL UNIQUE REFERENCES parking_sessions(id) ON DELETE RESTRICT,
    quote_id UUID NOT NULL UNIQUE REFERENCES booked_base_quotes(id) ON DELETE RESTRICT,
    lot_id UUID NOT NULL REFERENCES lots(id) ON DELETE RESTRICT,
    actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    claim_key UUID NOT NULL,
    request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    tariff_id UUID NOT NULL REFERENCES tariffs(id) ON DELETE RESTRICT,
    tariff_version INTEGER NOT NULL CHECK (tariff_version > 0),
    policy_version BIGINT NOT NULL CHECK (policy_version > 0),
    amount_vnd BIGINT NOT NULL CHECK (amount_vnd BETWEEN 0 AND 9007199254740991),
    settlement_kind VARCHAR(20) NOT NULL CHECK (settlement_kind IN ('WALLET_PIN','NO_CHARGE')),
    payment_id UUID UNIQUE REFERENCES payments(id) ON DELETE RESTRICT,
    settled_at TIMESTAMPTZ NOT NULL,
    paid_through_at TIMESTAMPTZ NOT NULL,
    grace_minutes INTEGER NOT NULL CHECK (grace_minutes >= 0),
    grace_until TIMESTAMPTZ,
    zero_reason VARCHAR(24) CHECK (zero_reason IN ('CONFIGURED_ZERO','ACCRUED_ZERO')),
    UNIQUE(actor_id,claim_key),
    CHECK (settled_at>=paid_through_at),
    CHECK ((settlement_kind='WALLET_PIN' AND amount_vnd>0 AND payment_id IS NOT NULL
        AND grace_until IS NOT NULL AND grace_until=settled_at+grace_minutes*INTERVAL '1 minute' AND zero_reason IS NULL)
        OR (settlement_kind='NO_CHARGE' AND amount_vnd=0 AND payment_id IS NULL AND grace_until IS NULL AND zero_reason IS NOT NULL))
);
CREATE TRIGGER trg_booked_initial_settlements_append_only
    BEFORE UPDATE OR DELETE ON booked_initial_settlements
    FOR EACH ROW EXECUTE FUNCTION smartpark_forbid_mutation();
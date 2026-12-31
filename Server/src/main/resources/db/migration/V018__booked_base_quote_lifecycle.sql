-- Existing configured grace values are not overwritten. New lots use 10 min.
ALTER TABLE lots ALTER COLUMN exit_grace_minutes SET DEFAULT 10;

-- Internal BASE_ONLY snapshots are not payable exit quotes. This table does
-- not authorize wallet/ledger/parking state changes or create an API.
CREATE TABLE booked_base_quotes (
    id UUID PRIMARY KEY,
    session_id UUID NOT NULL REFERENCES parking_sessions(id) ON DELETE RESTRICT,
    lot_id UUID NOT NULL REFERENCES lots(id) ON DELETE RESTRICT,
    actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    actor_portal VARCHAR(10) NOT NULL CHECK(actor_portal IN ('GO','PARTNER')),
    request_key UUID NOT NULL,
    tariff_id UUID NOT NULL REFERENCES tariffs(id) ON DELETE RESTRICT,
    tariff_version INTEGER NOT NULL CHECK(tariff_version > 0),
    vehicle_type VARCHAR(20) NOT NULL CHECK(vehicle_type IN ('MOTORBIKE','CAR','BICYCLE','EBIKE','TRUCK')),
    entry_at TIMESTAMPTZ NOT NULL,
    issued_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    block_minutes INTEGER NOT NULL CHECK(block_minutes > 0),
    block_price_vnd BIGINT NOT NULL CHECK(block_price_vnd BETWEEN 0 AND 9007199254740991),
    base_amount_vnd BIGINT NOT NULL CHECK(base_amount_vnd BETWEEN 0 AND 9007199254740991),
    grace_minutes INTEGER NOT NULL CHECK(grace_minutes >= 0),
    superseded_at TIMESTAMPTZ,
    claim_key UUID,
    claimed_at TIMESTAMPTZ,
    CHECK(issued_at >= entry_at AND expires_at = issued_at + INTERVAL '5 minutes'),
    CHECK(superseded_at IS NULL OR superseded_at >= issued_at),
    CHECK((claim_key IS NULL AND claimed_at IS NULL) OR
          (claim_key IS NOT NULL AND claimed_at IS NOT NULL AND claimed_at >= issued_at AND claimed_at < expires_at)),
    UNIQUE(session_id,actor_id,actor_portal,request_key)
);
CREATE UNIQUE INDEX uq_booked_base_quote_current ON booked_base_quotes(session_id) WHERE superseded_at IS NULL;
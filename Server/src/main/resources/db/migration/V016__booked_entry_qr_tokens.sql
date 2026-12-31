-- Dedicated, one-use booked ENTRY credentials. Existing exit SmartPass tokens remain unchanged.
CREATE TABLE entry_qr_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    lot_id UUID NOT NULL REFERENCES lots(id) ON DELETE RESTRICT,
    reservation_id UUID NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
    vehicle_type VARCHAR(20) NOT NULL CHECK (vehicle_type IN ('MOTORBIKE','CAR','BICYCLE','EBIKE','TRUCK')),
    token_hash VARCHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    issued_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    used_at TIMESTAMPTZ,
    used_session_id UUID UNIQUE REFERENCES parking_sessions(id) ON DELETE RESTRICT,
    CHECK (expires_at > issued_at AND expires_at <= issued_at + INTERVAL '60 seconds'),
    CHECK (revoked_at IS NULL OR (revoked_at >= issued_at AND used_at IS NULL)),
    CHECK ((used_at IS NULL AND used_session_id IS NULL) OR
           (used_at IS NOT NULL AND used_session_id IS NOT NULL AND used_at >= issued_at AND used_at < expires_at))
);
CREATE INDEX idx_entry_qr_reservation_expiry ON entry_qr_tokens(reservation_id,expires_at DESC);
-- Defense in depth: even multiple issued credentials cannot be consumed for one reservation.
CREATE UNIQUE INDEX uq_entry_qr_used_reservation ON entry_qr_tokens(reservation_id) WHERE used_at IS NOT NULL;
-- Refresh serializes under the reservation lock; previous unused tokens are revoked before insert.
CREATE UNIQUE INDEX uq_entry_qr_current_reservation ON entry_qr_tokens(reservation_id) WHERE used_at IS NULL AND revoked_at IS NULL;

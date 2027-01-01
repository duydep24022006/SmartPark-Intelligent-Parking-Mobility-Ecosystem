CREATE TABLE walk_in_entry_qr_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    lot_id UUID NOT NULL REFERENCES lots(id) ON DELETE RESTRICT,
    auth_session_id UUID NOT NULL REFERENCES auth_sessions(id) ON DELETE RESTRICT,
    token_hash CHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    issued_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    used_at TIMESTAMPTZ,
    used_session_id UUID UNIQUE REFERENCES parking_sessions(id) ON DELETE RESTRICT,
    CHECK (expires_at > issued_at AND expires_at <= issued_at + INTERVAL '60 seconds'),
    CHECK ((used_at IS NULL) = (used_session_id IS NULL)),
    CHECK (used_at IS NULL OR (revoked_at IS NULL AND used_at >= issued_at AND used_at < expires_at)),
    CHECK (revoked_at IS NULL OR revoked_at >= issued_at)
);
CREATE UNIQUE INDEX uq_walk_in_entry_qr_current ON walk_in_entry_qr_tokens(user_id)
    WHERE used_at IS NULL AND revoked_at IS NULL;
CREATE INDEX idx_walk_in_entry_qr_issue_rate ON walk_in_entry_qr_tokens(user_id,issued_at);

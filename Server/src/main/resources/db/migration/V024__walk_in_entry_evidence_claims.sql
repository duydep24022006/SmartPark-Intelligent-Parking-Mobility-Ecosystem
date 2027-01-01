-- Unregistered pre-entry evidence reservation; existing gate_evidence remains session-bound.
CREATE TABLE walk_in_entry_evidence_claims (
    image_id UUID PRIMARY KEY,
    lot_id UUID NOT NULL REFERENCES lots(id) ON DELETE RESTRICT,
    gate_id UUID NOT NULL,
    actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    auth_session_id UUID NOT NULL REFERENCES auth_sessions(id) ON DELETE RESTRICT,
    request_id UUID NOT NULL,
    plate_normalized VARCHAR(30),
    vehicle_type VARCHAR(20),
    byte_count INTEGER NOT NULL CHECK (byte_count BETWEEN 1 AND 524288),
    content_sha256 VARCHAR(64),
    captured_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    verified_at TIMESTAMPTZ,
    state VARCHAR(12) NOT NULL CHECK (state IN ('RESERVED','READY','ATTACHED','DELETING','DELETED')),
    lease_id UUID,
    lease_until TIMESTAMPTZ,
    attached_session_id UUID UNIQUE REFERENCES parking_sessions(id) ON DELETE RESTRICT,
    UNIQUE(lot_id,request_id),
    FOREIGN KEY(lot_id,gate_id) REFERENCES gates(lot_id,id) ON DELETE RESTRICT,
    CHECK(expires_at > captured_at AND expires_at <= captured_at + INTERVAL '15 minutes'),
    CHECK((lease_id IS NULL) = (lease_until IS NULL)),
    CHECK(state IN ('RESERVED','DELETING') OR lease_id IS NULL),
    CHECK((state='ATTACHED') = (attached_session_id IS NOT NULL)),
    CHECK(state NOT IN ('READY','ATTACHED') OR verified_at IS NOT NULL),
    CHECK(verified_at IS NULL OR (verified_at>=captured_at AND verified_at<expires_at)),
    CHECK((state='DELETED' AND plate_normalized IS NULL AND vehicle_type IS NULL AND content_sha256 IS NULL)
       OR (state<>'DELETED' AND plate_normalized IS NOT NULL AND vehicle_type IS NOT NULL
           AND content_sha256 IS NOT NULL AND content_sha256 ~ '^[0-9a-f]{64}$'))
);
CREATE INDEX idx_walk_in_entry_evidence_cleanup ON walk_in_entry_evidence_claims(state,expires_at,lease_until);
CREATE INDEX idx_walk_in_entry_evidence_upload_rate ON walk_in_entry_evidence_claims(lot_id,actor_id,captured_at);

-- Private gate evidence metadata only. Existing image/storage records remain unchanged.
ALTER TABLE parking_sessions ADD CONSTRAINT uq_evidence_entry_gate UNIQUE (id, lot_id, entry_gate_id);
ALTER TABLE parking_sessions ADD CONSTRAINT uq_evidence_exit_gate UNIQUE (id, lot_id, exit_gate_id);
ALTER TABLE images ADD CONSTRAINT uq_evidence_image_scope UNIQUE (id, lot_id, session_id);
CREATE TABLE gate_evidence (
    image_id UUID PRIMARY KEY,
    lot_id UUID NOT NULL,
    session_id UUID NOT NULL,
    gate_id UUID NOT NULL,
    direction VARCHAR(5) NOT NULL CHECK (direction IN ('ENTRY','EXIT')),
    entry_gate_id UUID GENERATED ALWAYS AS (CASE WHEN direction = 'ENTRY' THEN gate_id END) STORED,
    exit_gate_id UUID GENERATED ALWAYS AS (CASE WHEN direction = 'EXIT' THEN gate_id END) STORED,
    request_id UUID NOT NULL,
    byte_count INTEGER NOT NULL CHECK (byte_count BETWEEN 1 AND 524288),
    content_sha256 VARCHAR(64) NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
    state VARCHAR(12) NOT NULL CHECK (state IN ('RESERVED','READY','DELETING','DELETED')),
    lease_id UUID,
    lease_until TIMESTAMPTZ,
    CHECK ((lease_id IS NULL) = (lease_until IS NULL)),
    CONSTRAINT uq_gate_evidence_event UNIQUE (session_id, direction),
    CONSTRAINT uq_gate_evidence_intent UNIQUE (lot_id, request_id),
    CONSTRAINT fk_gate_evidence_image_scope FOREIGN KEY (image_id, lot_id, session_id)
        REFERENCES images(id, lot_id, session_id) ON DELETE RESTRICT,
    CONSTRAINT fk_gate_evidence_entry_session FOREIGN KEY (session_id, lot_id, entry_gate_id)
        REFERENCES parking_sessions(id, lot_id, entry_gate_id) ON DELETE RESTRICT,
    CONSTRAINT fk_gate_evidence_exit_session FOREIGN KEY (session_id, lot_id, exit_gate_id)
        REFERENCES parking_sessions(id, lot_id, exit_gate_id) ON DELETE RESTRICT,
    CONSTRAINT fk_gate_evidence_gate_scope FOREIGN KEY (lot_id, gate_id)
        REFERENCES gates(lot_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_gate_evidence_state ON gate_evidence(state, lease_until);
CREATE INDEX idx_gate_evidence_lot ON gate_evidence(lot_id);
CREATE INDEX idx_gate_evidence_ticket_session ON support_tickets(session_id) WHERE session_id IS NOT NULL;
CREATE INDEX idx_gate_evidence_ticket_payment ON support_tickets(payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX idx_gate_evidence_payment_session ON payments(session_id) WHERE session_id IS NOT NULL;
CREATE INDEX idx_gate_evidence_audit_budget ON audit_logs(created_at)
    WHERE action IN ('GATE_EVIDENCE_VIEW','GATE_EVIDENCE_VERIFY');

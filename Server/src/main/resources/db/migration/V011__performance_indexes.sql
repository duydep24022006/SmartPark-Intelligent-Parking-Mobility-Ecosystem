-- SmartPark V4.2 Performance Indexes (PERF-DB-01)
-- Adds missing B-Tree & partial indexes for high-frequency query paths (Go, Partner, Control, Finance).

-- 1. Driver parking session history & active session lookups (Go dashboard/history)
CREATE INDEX IF NOT EXISTS idx_parking_sessions_user_entry
    ON parking_sessions (user_id, entry_at DESC)
    WHERE user_id IS NOT NULL;

-- 2. Control global session monitoring filtered by status & ordered by entry_at DESC
CREATE INDEX IF NOT EXISTS idx_parking_sessions_status_entry
    ON parking_sessions (status, entry_at DESC);

-- 3. Partial index accelerating live present-vehicle counts per lot & vehicle_type
CREATE INDEX IF NOT EXISTS idx_parking_sessions_active_lot_vtype
    ON parking_sessions (lot_id, vehicle_type)
    WHERE status IN ('ACTIVE', 'AWAITING_PAYMENT', 'PAID', 'EXCEPTION');

-- 4. Driver reservations lookup ordered by newest first
CREATE INDEX IF NOT EXISTS idx_reservations_user_created
    ON reservations (user_id, created_at DESC)
    WHERE user_id IS NOT NULL;

-- 5. Finance ledger overview (ORDER BY created_at DESC LIMIT 30)
CREATE INDEX IF NOT EXISTS idx_wallet_transactions_created_desc
    ON wallet_transactions (created_at DESC);

-- 6. Control global audit feed (ORDER BY created_at DESC)
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_desc
    ON audit_logs (created_at DESC);

-- 7. Refund aggregation joined with payments during settlement reconciliation
CREATE INDEX IF NOT EXISTS idx_refunds_payment_status
    ON refunds (payment_id, status);

-- 8. Fast lookup of active lot OWNER/MANAGER/GUARD grants per lot
CREATE INDEX IF NOT EXISTS idx_user_roles_lot_role_status
    ON user_roles (lot_id, role, status)
    WHERE lot_id IS NOT NULL;

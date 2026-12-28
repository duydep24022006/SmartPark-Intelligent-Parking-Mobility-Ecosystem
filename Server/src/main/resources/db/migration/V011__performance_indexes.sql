-- SmartPark V4.2 Performance Indexes (PERF-DB-01)
-- Composite & partial indexes covering all high-frequency query paths across 10+ core tables.

-- 1. parking_sessions: driver history, global status monitor, and active occupancy counts
CREATE INDEX IF NOT EXISTS idx_parking_sessions_user_entry
    ON parking_sessions (user_id, entry_at DESC)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_parking_sessions_status_entry
    ON parking_sessions (status, entry_at DESC);

CREATE INDEX IF NOT EXISTS idx_parking_sessions_active_lot_vtype
    ON parking_sessions (lot_id, vehicle_type)
    WHERE status IN ('ACTIVE', 'AWAITING_PAYMENT', 'PAID', 'EXCEPTION');

-- 2. reservations: driver reservation history & active holds
CREATE INDEX IF NOT EXISTS idx_reservations_user_created
    ON reservations (user_id, created_at DESC)
    WHERE user_id IS NOT NULL;

-- 3. ticket_messages: latest message & count per support ticket
CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket_created
    ON ticket_messages (ticket_id, created_at DESC);

-- 4. support_tickets: user inbox, partner lot queue, and control triage
CREATE INDEX IF NOT EXISTS idx_support_tickets_user_created
    ON support_tickets (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_lot_status_created
    ON support_tickets (lot_id, status, created_at DESC)
    WHERE lot_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_tickets_status_created
    ON support_tickets (status, created_at DESC);

-- 5. notifications: user notification feed & unread lookups
CREATE INDEX IF NOT EXISTS idx_notifications_user_created
    ON notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
    ON notifications (user_id, created_at DESC)
    WHERE status = 'UNREAD';

-- 6. monthly_passes: driver active passes & lot pass lookups
CREATE INDEX IF NOT EXISTS idx_monthly_passes_user_valid
    ON monthly_passes (user_id, valid_until DESC)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_monthly_passes_lot_status_valid
    ON monthly_passes (lot_id, status, valid_until DESC);

-- 7. resident_billing_items: partner/resident billing periods & status filters
CREATE INDEX IF NOT EXISTS idx_rbi_lot_status_period
    ON resident_billing_items (lot_id, status, period_start DESC);

CREATE INDEX IF NOT EXISTS idx_rbi_monthly_pass_period
    ON resident_billing_items (monthly_pass_id, period_start DESC)
    WHERE monthly_pass_id IS NOT NULL;

-- 8. user_vouchers: driver available vouchers & expiry checks
CREATE INDEX IF NOT EXISTS idx_user_vouchers_user_status_exp
    ON user_vouchers (user_id, status, expires_at);

-- 9. refunds: settlement reconciliation join on payment_id + status
CREATE INDEX IF NOT EXISTS idx_refunds_payment_status
    ON refunds (payment_id, status);

-- 10. audit_logs & wallet_transactions & user_roles: global feeds & owner lookup
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_desc
    ON audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_created_desc
    ON wallet_transactions (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_roles_lot_role_status
    ON user_roles (lot_id, role, status)
    WHERE lot_id IS NOT NULL;

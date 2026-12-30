package com.smartpark.modules.residential.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.common.security.TokenHasher;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.residential.dto.response.GoResidentBillDto;
import com.smartpark.modules.residential.dto.response.GoResidentUnitDto;
import com.smartpark.modules.residential.dto.response.GoResidentialOverviewDto;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class GoResidentService {

    private final JdbcTemplate jdbcTemplate;
    private final TenantAuthorizationService tenantAuthorizationService;
    private final AuditService auditService;
    private final Clock clock;

    public GoResidentService(JdbcTemplate jdbcTemplate,
                             TenantAuthorizationService tenantAuthorizationService,
                             AuditService auditService,
                             Clock clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.tenantAuthorizationService = tenantAuthorizationService;
        this.auditService = auditService;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public GoResidentialOverviewDto getOverview() {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        List<GoResidentUnitDto> units = jdbcTemplate.query("""
                SELECT rp.id, rp.lot_id, l.name AS lot_name, COALESCE(ru.code, '—') AS unit_code,
                       rp.display_name, rp.status
                FROM resident_profiles rp
                JOIN lots l ON l.id = rp.lot_id
                LEFT JOIN resident_unit_memberships rum ON rum.resident_id = rp.id AND rum.valid_until IS NULL
                LEFT JOIN residential_units ru ON ru.id = rum.unit_id
                WHERE rp.user_id = ?
                ORDER BY l.name ASC
                """, (rs, i) -> new GoResidentUnitDto(
                UUID.fromString(rs.getString("id")),
                UUID.fromString(rs.getString("lot_id")),
                rs.getString("lot_name"),
                rs.getString("unit_code"),
                rs.getString("display_name"),
                rs.getString("status")
        ), principal.userId());

        List<GoResidentBillDto> bills = jdbcTemplate.query("""
                SELECT rbi.id, rbi.lot_id, l.name AS lot_name, COALESCE(v.plate_normalized, '—') AS plate,
                       rbi.period_start, rbi.period_end, rbi.amount_vnd, rbi.status
                FROM resident_billing_items rbi
                JOIN monthly_passes mp ON mp.id = rbi.monthly_pass_id
                JOIN lots l ON l.id = rbi.lot_id
                LEFT JOIN vehicles v ON v.id = mp.vehicle_id
                WHERE mp.user_id = ?
                ORDER BY rbi.period_start DESC, rbi.created_at DESC
                """, (rs, i) -> new GoResidentBillDto(
                UUID.fromString(rs.getString("id")),
                UUID.fromString(rs.getString("lot_id")),
                rs.getString("lot_name"),
                rs.getString("plate"),
                rs.getDate("period_start").toLocalDate(),
                rs.getDate("period_end").toLocalDate(),
                rs.getLong("amount_vnd"),
                rs.getString("status")
        ), principal.userId());

        return new GoResidentialOverviewDto(units, bills);
    }

    @Transactional
    public GoResidentialOverviewDto payResidentBill(UUID billId, String idempotencyKey) {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        List<Map<String, Object>> billRows = jdbcTemplate.queryForList("""
                SELECT rbi.id, rbi.lot_id, rbi.amount_vnd, rbi.status, mp.user_id
                FROM resident_billing_items rbi
                JOIN monthly_passes mp ON mp.id = rbi.monthly_pass_id
                WHERE rbi.id = ? AND mp.user_id = ?
                FOR UPDATE OF rbi
                """, billId, principal.userId());
        if (billRows.isEmpty()) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy hóa đơn cư dân thuộc tài khoản của bạn");
        }
        Map<String, Object> bill = billRows.getFirst();
        String status = (String) bill.get("status");
        UUID lotId = (UUID) bill.get("lot_id");
        long amount = ((Number) bill.get("amount_vnd")).longValue();

        if (idempotencyKey != null && idempotencyKey.length() > 64) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Idempotency-Key tối đa 64 ký tự");
        }
        // Preserve all nonblank characters. The bill and whole key are hashed together
        // so both MAIN and BONUS keys fit VARCHAR(100), without collisions from truncation.
        String rawKey = idempotencyKey != null && !idempotencyKey.isBlank() ? idempotencyKey : null;
        String entryKey = rawKey != null
                ? "go-resbill2-" + TokenHasher.sha256Hex(billId + ":" + rawKey)
                : "go-resbill2-auto-" + UUID.randomUUID();
        if (!"OPEN".equals(status)) {
            if ("PAID".equals(status) && rawKey != null
                    && hasMatchingDebit(entryKey, principal.userId(), amount)) {
                return getOverview();
            }
            throw new ApiException(ErrorCode.VERSION_CONFLICT, "Hóa đơn cư dân này không ở trạng thái chờ thanh toán");
        }

        List<Map<String, Object>> wallets = jdbcTemplate.queryForList(
                "SELECT id, main_balance, bonus_balance FROM wallets WHERE user_id = ? FOR UPDATE",
                principal.userId()
        );
        if (wallets.isEmpty()) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy ví SmartPark");
        }
        UUID walletId = (UUID) wallets.getFirst().get("id");
        long mainBalance = ((Number) wallets.getFirst().get("main_balance")).longValue();
        long bonusBalance = ((Number) wallets.getFirst().get("bonus_balance")).longValue();
        if (bonusBalance + mainBalance < amount) {
            throw new ApiException(ErrorCode.INSUFFICIENT_FUNDS, "Số dư ví không đủ để thanh toán hóa đơn cư dân " + amount + "đ");
        }

        long fromBonus = Math.min(bonusBalance, amount);
        long fromMain = amount - fromBonus;
        long nextBonus = bonusBalance - fromBonus;
        long nextMain = mainBalance - fromMain;
        Instant now = clock.instant();

        jdbcTemplate.update("UPDATE wallets SET main_balance = ?, bonus_balance = ? WHERE id = ?", nextMain, nextBonus, walletId);
        if (fromBonus > 0) {
            jdbcTemplate.update("""
                    INSERT INTO wallet_transactions (wallet_id, balance_type, type, delta, balance_after, entry_key, created_at)
                    VALUES (?, 'BONUS', 'RESIDENT_BILL_PAY', ?, ?, ?, ?)
                    """, walletId, -fromBonus, nextBonus, entryKey + "-bonus", Timestamp.from(now));
        }
        if (fromMain > 0) {
            jdbcTemplate.update("""
                    INSERT INTO wallet_transactions (wallet_id, balance_type, type, delta, balance_after, entry_key, created_at)
                    VALUES (?, 'MAIN', 'RESIDENT_BILL_PAY', ?, ?, ?, ?)
                    """, walletId, -fromMain, nextMain, entryKey, Timestamp.from(now));
        }

        jdbcTemplate.update("UPDATE resident_billing_items SET status = 'PAID' WHERE id = ?", billId);

        auditService.record(
                principal.userId(),
                lotId,
                "GO_RESIDENT_BILL_PAID",
                "RESIDENT_BILLING_ITEM",
                billId,
                Map.of("status", status),
                Map.of("status", "PAID", "amountVnd", amount),
                "Cư dân tự thanh toán hóa đơn phí gửi xe tháng qua ví SmartPark"
        );
        return getOverview();
    }

    // Legacy entry keys lost raw identity through normalization; never infer exact replay from them.
    private boolean hasMatchingDebit(String entryKey, UUID userId, long amount) {
        // A matching key is not sufficient on its own: require the original user's
        // ledger debit for the full bill amount, including a possible bonus-only payment.
        Boolean matches = jdbcTemplate.queryForObject("""
                SELECT COUNT(*) > 0 AND COALESCE(SUM(wt.delta), 0) = ?
                       AND COALESCE(BOOL_AND(wt.delta < 0), FALSE)
                FROM wallet_transactions wt
                JOIN wallets w ON w.id = wt.wallet_id
                WHERE w.user_id = ? AND wt.type = 'RESIDENT_BILL_PAY'
                  AND ((wt.entry_key = ? AND wt.balance_type = 'MAIN')
                    OR (wt.entry_key = ? AND wt.balance_type = 'BONUS'))
                """, Boolean.class, -amount, userId, entryKey, entryKey + "-bonus");
        return Boolean.TRUE.equals(matches);
    }
}

package com.smartpark.modules.wallet.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.wallet.dto.request.RepayPostpaidRequest;
import com.smartpark.modules.wallet.dto.request.UpdateWalletLimitsRequest;
import com.smartpark.modules.wallet.dto.response.WalletLimitsDto;
import com.smartpark.modules.wallet.dto.response.GoDashboardResponse;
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
public class GoWalletExtensionsService {

    private final JdbcTemplate jdbcTemplate;
    private final TenantAuthorizationService tenantAuthorizationService;
    private final AuditService auditService;
    private final GoCustomerService goCustomerService;
    private final Clock clock;

    public GoWalletExtensionsService(JdbcTemplate jdbcTemplate,
                                     TenantAuthorizationService tenantAuthorizationService,
                                     AuditService auditService,
                                     GoCustomerService goCustomerService,
                                     Clock clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.tenantAuthorizationService = tenantAuthorizationService;
        this.auditService = auditService;
        this.goCustomerService = goCustomerService;
        this.clock = clock;
    }

    @Transactional
    public GoDashboardResponse repayPostpaid(RepayPostpaidRequest request, String idempotencyKey) {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        List<Map<String, Object>> rows = jdbcTemplate.queryForList("""
                SELECT id, main_balance, credit_used, credit_status
                FROM wallets WHERE user_id = ? FOR UPDATE
                """, principal.userId());
        if (rows.isEmpty()) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy ví SmartPark của tài khoản");
        }
        Map<String, Object> wallet = rows.getFirst();
        UUID walletId = (UUID) wallet.get("id");
        long mainBalance = ((Number) wallet.get("main_balance")).longValue();
        long creditUsed = ((Number) wallet.get("credit_used")).longValue();
        String creditStatus = (String) wallet.get("credit_status");

        String normalizedKey = normalizeKey(idempotencyKey);
        String mainEntryKey = normalizedKey != null
                ? "go-repay-main-" + principal.userId() + "-" + normalizedKey
                : "go-repay-main-" + UUID.randomUUID();
        if (normalizedKey != null && entryKeyExists(mainEntryKey)) {
            return goCustomerService.dashboardForMutation();
        }

        if (creditUsed <= 0) {
            throw new ApiException(ErrorCode.VERSION_CONFLICT, "Tài khoản hiện không có dư nợ ví trả sau cần thanh toán");
        }
        long payAmount = Math.min(request.amount(), creditUsed);
        if (mainBalance < payAmount) {
            throw new ApiException(ErrorCode.INSUFFICIENT_FUNDS, "Số dư ví chính không đủ để trả nợ " + payAmount + "đ");
        }

        long nextMain = mainBalance - payAmount;
        long nextDebt = creditUsed - payAmount;
        String nextStatus = (nextDebt == 0 && "OVERDUE".equals(creditStatus)) ? "ACTIVE" : creditStatus;
        Instant now = clock.instant();

        jdbcTemplate.update("""
                UPDATE wallets
                SET main_balance = ?, credit_used = ?, credit_status = ?,
                    credit_due_at = CASE WHEN ? = 0 THEN NULL ELSE credit_due_at END
                WHERE id = ?
                """, nextMain, nextDebt, nextStatus, nextDebt, walletId);

        jdbcTemplate.update("""
                INSERT INTO wallet_transactions (wallet_id, balance_type, type, delta, balance_after, entry_key, created_at)
                VALUES (?, 'MAIN', 'POSTPAID_REPAY', ?, ?, ?, ?)
                """, walletId, -payAmount, nextMain, mainEntryKey, Timestamp.from(now));

        String creditEntryKey = normalizedKey != null
                ? "go-repay-credit-" + principal.userId() + "-" + normalizedKey
                : "go-repay-credit-" + UUID.randomUUID();
        jdbcTemplate.update("""
                INSERT INTO wallet_transactions (wallet_id, balance_type, type, delta, balance_after, entry_key, created_at)
                VALUES (?, 'CREDIT', 'POSTPAID_REPAY', ?, ?, ?, ?)
                """, walletId, -payAmount, nextDebt, creditEntryKey, Timestamp.from(now));

        auditService.record(
                principal.userId(),
                null,
                "GO_POSTPAID_REPAID",
                "WALLET",
                walletId,
                Map.of("mainBalance", mainBalance, "creditUsed", creditUsed, "creditStatus", creditStatus),
                Map.of("mainBalance", nextMain, "creditUsed", nextDebt, "creditStatus", nextStatus),
                "Khách hàng thanh toán dư nợ ví trả sau " + payAmount + "đ"
        );
        return goCustomerService.dashboardForMutation();
    }

    @Transactional(readOnly = true)
    public WalletLimitsDto getLimits() {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        List<WalletLimitsDto> rows = jdbcTemplate.query("""
                SELECT id, one_tap_limit, daily_limit, low_balance_threshold, one_tap_enabled
                FROM wallets WHERE user_id = ?
                """, (rs, i) -> new WalletLimitsDto(
                UUID.fromString(rs.getString("id")),
                rs.getLong("one_tap_limit"),
                rs.getLong("daily_limit"),
                rs.getLong("low_balance_threshold"),
                rs.getBoolean("one_tap_enabled")
        ), principal.userId());
        if (rows.isEmpty()) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy ví SmartPark của tài khoản");
        }
        return rows.getFirst();
    }

    @Transactional
    public WalletLimitsDto updateLimits(UpdateWalletLimitsRequest request) {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        if (request.oneTapLimit() > request.dailyLimit()) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Hạn mức 1 chạm không được vượt quá hạn mức ngày");
        }
        List<Map<String, Object>> rows = jdbcTemplate.queryForList("""
                SELECT id, one_tap_limit, daily_limit, low_balance_threshold, one_tap_enabled
                FROM wallets WHERE user_id = ? FOR UPDATE
                """, principal.userId());
        if (rows.isEmpty()) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy ví SmartPark của tài khoản");
        }
        Map<String, Object> old = rows.getFirst();
        UUID walletId = (UUID) old.get("id");
        jdbcTemplate.update("""
                UPDATE wallets SET one_tap_limit = ?, daily_limit = ?, low_balance_threshold = ?
                WHERE id = ?
                """, request.oneTapLimit(), request.dailyLimit(), request.lowBalanceThreshold(), walletId);

        auditService.record(
                principal.userId(),
                null,
                "GO_WALLET_LIMITS_UPDATED",
                "WALLET",
                walletId,
                Map.of("oneTapLimit", old.get("one_tap_limit"), "dailyLimit", old.get("daily_limit"),
                        "lowBalanceThreshold", old.get("low_balance_threshold")),
                Map.of("oneTapLimit", request.oneTapLimit(), "dailyLimit", request.dailyLimit(),
                        "lowBalanceThreshold", request.lowBalanceThreshold()),
                "Khách hàng cập nhật hạn mức ví thông minh"
        );
        return new WalletLimitsDto(
                walletId,
                request.oneTapLimit(),
                request.dailyLimit(),
                request.lowBalanceThreshold(),
                Boolean.TRUE.equals(old.get("one_tap_enabled"))
        );
    }

    private String normalizeKey(String key) {
        if (key == null || key.isBlank()) return null;
        String clean = key.trim().replaceAll("[^A-Za-z0-9._:-]", "");
        if (clean.isEmpty()) return null;
        return clean.length() > 40 ? clean.substring(0, 40) : clean;
    }

    private boolean entryKeyExists(String entryKey) {
        Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM wallet_transactions WHERE entry_key = ?",
                Integer.class, entryKey
        );
        return count != null && count > 0;
    }
}

package com.smartpark.modules.finance.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.finance.dto.response.AssistedTopupHistoryItemDto;
import com.smartpark.modules.finance.dto.response.PartnerFinanceOverviewDto;
import com.smartpark.modules.finance.dto.response.PartnerSettlementSummaryDto;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.util.List;
import java.util.UUID;

/** Read-only Partner finance and historical assisted top-up records. */
@Service
public class PartnerFinanceService {

    private final JdbcTemplate jdbcTemplate;
    private final TenantAuthorizationService tenantAuthorizationService;

    public PartnerFinanceService(JdbcTemplate jdbcTemplate,
                                 TenantAuthorizationService tenantAuthorizationService) {
        this.jdbcTemplate = jdbcTemplate;
        this.tenantAuthorizationService = tenantAuthorizationService;
    }

    @Transactional(readOnly = true)
    public PartnerFinanceOverviewDto getLotFinanceOverview(UUID lotId) {
        tenantAuthorizationService.requirePartnerLotAccess(lotId, RoleName.OWNER, RoleName.MANAGER);

        long parkingRev = queryLong(
                "SELECT COALESCE(SUM(total_fee), 0) FROM parking_sessions WHERE lot_id = ? AND status IN ('PAID', 'COMPLETED')",
                lotId
        );
        long residentRev = queryLong(
                "SELECT COALESCE(SUM(amount_vnd), 0) FROM resident_billing_items WHERE lot_id = ? AND status = 'PAID'",
                lotId
        );
        long assistedCash = queryLong(
                "SELECT COALESCE(SUM(amount), 0) FROM payments WHERE lot_id = ? AND purpose = 'ASSISTED_TOPUP' AND status = 'PAID'",
                lotId
        );

        List<PartnerSettlementSummaryDto> settlements = jdbcTemplate.query("""
                SELECT id, period_start, period_end, gross_online_amount, commission_amount, net_payout_amount,
                       status, transfer_ref, paid_at
                FROM settlements
                WHERE lot_id = ?
                ORDER BY period_end DESC, created_at DESC
                LIMIT 12
                """, (rs, rowNum) -> {
            Timestamp paidTs = rs.getTimestamp("paid_at");
            return new PartnerSettlementSummaryDto(
                    (UUID) rs.getObject("id"),
                    rs.getTimestamp("period_start").toInstant(),
                    rs.getTimestamp("period_end").toInstant(),
                    rs.getLong("gross_online_amount"),
                    rs.getLong("commission_amount"),
                    rs.getLong("net_payout_amount"),
                    rs.getString("status"),
                    rs.getString("transfer_ref"),
                    paidTs != null ? paidTs.toInstant() : null
            );
        }, lotId);

        long paidSettlement = settlements.stream()
                .filter(s -> "PAID".equals(s.status()))
                .mapToLong(PartnerSettlementSummaryDto::netPayoutAmount)
                .sum();
        long settledGross = settlements.stream()
                .mapToLong(PartnerSettlementSummaryDto::grossAmount)
                .sum();
        long pendingGross = Math.max(0L, (parkingRev + residentRev) - settledGross);
        long openSettlementNet = settlements.stream()
                .filter(s -> !"PAID".equals(s.status()))
                .mapToLong(PartnerSettlementSummaryDto::netPayoutAmount)
                .sum();
        long pendingSettlement = openSettlementNet + Math.round(pendingGross * 0.98);

        List<AssistedTopupHistoryItemDto> recentTopups = jdbcTemplate.query("""
                SELECT p.id AS payment_id, p.created_at, tu.smart_id AS recipient_smart_id,
                       tu.full_name AS recipient_name, p.amount,
                       COALESCE(op.full_name, 'Thu ngân tại bãi') AS operator_name,
                       COALESCE(t.code, 'TOPUP') AS order_code
                FROM payments p
                JOIN topup_orders t ON t.id = p.topup_order_id
                JOIN users tu ON tu.id = t.target_user_id
                LEFT JOIN users op ON op.id = t.payer_user_id
                WHERE p.lot_id = ? AND p.purpose = 'ASSISTED_TOPUP' AND p.status = 'PAID'
                ORDER BY p.created_at DESC
                LIMIT 15
                """, (rs, rowNum) -> new AssistedTopupHistoryItemDto(
                (UUID) rs.getObject("payment_id"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getString("recipient_smart_id"),
                rs.getString("recipient_name"),
                rs.getLong("amount"),
                rs.getString("operator_name"),
                rs.getString("order_code")
        ), lotId);

        return new PartnerFinanceOverviewDto(
                lotId,
                parkingRev,
                residentRev,
                assistedCash,
                pendingSettlement,
                paidSettlement,
                settlements,
                recentTopups
        );
    }

    /** Compatibility tombstone: authorize scope, but never credit a wallet or replay a mutation. */
    public void rejectRetiredAssistedTopup(UUID lotId) {
        tenantAuthorizationService.requirePartnerLotAccess(lotId, RoleName.OWNER, RoleName.MANAGER, RoleName.GUARD);
        throw new ApiException(ErrorCode.ASSISTED_TOPUP_RETIRED);
    }

    private long queryLong(String sql, Object... args) {
        Long val = jdbcTemplate.queryForObject(sql, Long.class, args);
        return val == null ? 0L : val;
    }
}

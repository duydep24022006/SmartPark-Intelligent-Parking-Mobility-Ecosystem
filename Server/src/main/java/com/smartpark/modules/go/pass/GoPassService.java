package com.smartpark.modules.go.pass;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.go.pass.dto.request.PurchasePassRequest;
import com.smartpark.modules.go.pass.dto.response.AvailablePassPlanDto;
import com.smartpark.modules.go.pass.dto.response.GoPassesOverviewDto;
import com.smartpark.modules.go.pass.dto.response.MyMonthlyPassDto;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class GoPassService {

    private final JdbcTemplate jdbcTemplate;
    private final TenantAuthorizationService tenantAuthorizationService;
    private final AuditService auditService;
    private final Clock clock;

    public GoPassService(JdbcTemplate jdbcTemplate,
                         TenantAuthorizationService tenantAuthorizationService,
                         AuditService auditService,
                         Clock clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.tenantAuthorizationService = tenantAuthorizationService;
        this.auditService = auditService;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public GoPassesOverviewDto getOverview() {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        List<MyMonthlyPassDto> myPasses = jdbcTemplate.query("""
                SELECT mp.id, mp.plan_id, pp.name AS plan_name, mp.lot_id, l.name AS lot_name,
                       mp.vehicle_id, COALESCE(v.plate_normalized, '—') AS plate, pp.vehicle_type,
                       mp.valid_from, mp.valid_until, mp.status
                FROM monthly_passes mp
                JOIN pass_plans pp ON pp.id = mp.plan_id
                JOIN lots l ON l.id = mp.lot_id
                LEFT JOIN vehicles v ON v.id = mp.vehicle_id
                WHERE mp.user_id = ?
                ORDER BY mp.valid_until DESC
                """, (rs, i) -> new MyMonthlyPassDto(
                UUID.fromString(rs.getString("id")),
                UUID.fromString(rs.getString("plan_id")),
                rs.getString("plan_name"),
                UUID.fromString(rs.getString("lot_id")),
                rs.getString("lot_name"),
                rs.getString("vehicle_id") == null ? null : UUID.fromString(rs.getString("vehicle_id")),
                rs.getString("plate"),
                rs.getString("vehicle_type"),
                rs.getTimestamp("valid_from").toInstant(),
                rs.getTimestamp("valid_until").toInstant(),
                rs.getString("status")
        ), principal.userId());

        List<AvailablePassPlanDto> plans = jdbcTemplate.query("""
                SELECT pp.id, pp.lot_id, l.name AS lot_name, pp.name, pp.vehicle_type, pp.price, pp.valid_days
                FROM pass_plans pp
                JOIN lots l ON l.id = pp.lot_id
                WHERE pp.active = TRUE AND l.status = 'ACTIVE'
                ORDER BY l.name ASC, pp.price ASC
                """, (rs, i) -> new AvailablePassPlanDto(
                UUID.fromString(rs.getString("id")),
                UUID.fromString(rs.getString("lot_id")),
                rs.getString("lot_name"),
                rs.getString("name"),
                rs.getString("vehicle_type"),
                rs.getLong("price"),
                rs.getInt("valid_days")
        ));
        return new GoPassesOverviewDto(myPasses, plans);
    }

    @Transactional
    public GoPassesOverviewDto purchasePass(PurchasePassRequest request, String idempotencyKey) {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        List<Map<String, Object>> planRows = jdbcTemplate.queryForList("""
                SELECT pp.id, pp.lot_id, pp.name, pp.vehicle_type, pp.price, pp.valid_days, pp.active, l.status AS lot_status
                FROM pass_plans pp
                JOIN lots l ON l.id = pp.lot_id
                WHERE pp.id = ?
                """, request.planId());
        if (planRows.isEmpty()) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy gói vé tháng đã chọn");
        }
        Map<String, Object> plan = planRows.getFirst();
        if (!Boolean.TRUE.equals(plan.get("active")) || !"ACTIVE".equals(plan.get("lot_status"))) {
            throw new ApiException(ErrorCode.VERSION_CONFLICT, "Gói vé tháng hoặc bãi xe hiện đang tạm ngưng bán");
        }
        UUID lotId = (UUID) plan.get("lot_id");
        String planVehicleType = (String) plan.get("vehicle_type");
        long price = ((Number) plan.get("price")).longValue();
        int validDays = ((Number) plan.get("valid_days")).intValue();

        List<Map<String, Object>> vehicleRows = jdbcTemplate.queryForList("""
                SELECT id, plate_normalized, vehicle_type
                FROM vehicles WHERE id = ? AND owner_user_id = ? AND deleted_at IS NULL
                """, request.vehicleId(), principal.userId());
        if (vehicleRows.isEmpty()) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy phương tiện thuộc tài khoản của bạn");
        }
        String vehicleType = (String) vehicleRows.getFirst().get("vehicle_type");
        String plate = (String) vehicleRows.getFirst().get("plate_normalized");
        if (!planVehicleType.equalsIgnoreCase(vehicleType)) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Loại phương tiện (" + vehicleType + ") không khớp với gói vé (" + planVehicleType + ")");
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

        String normalizedKey = normalizeKey(idempotencyKey);
        String entryKey = normalizedKey != null
                ? "go-pass-" + principal.userId() + "-" + normalizedKey
                : "go-pass-" + UUID.randomUUID();
        if (normalizedKey != null && (entryKeyExists(entryKey) || entryKeyExists(entryKey + "-bonus"))) {
            return getOverview();
        }

        Instant now = clock.instant();
        Integer existingActive = jdbcTemplate.queryForObject("""
                SELECT COUNT(*) FROM monthly_passes
                WHERE vehicle_id = ? AND lot_id = ? AND status = 'ACTIVE' AND valid_until > ?
                """, Integer.class, request.vehicleId(), lotId, Timestamp.from(now));
        if (existingActive != null && existingActive > 0) {
            throw new ApiException(ErrorCode.VERSION_CONFLICT, "Xe " + plate + " đã có vé tháng đang hiệu lực tại bãi xe này");
        }

        if (bonusBalance + mainBalance < price) {
            throw new ApiException(ErrorCode.INSUFFICIENT_FUNDS, "Số dư ví không đủ để mua gói vé tháng " + price + "đ");
        }

        long fromBonus = Math.min(bonusBalance, price);
        long fromMain = price - fromBonus;
        long nextBonus = bonusBalance - fromBonus;
        long nextMain = mainBalance - fromMain;

        jdbcTemplate.update("UPDATE wallets SET main_balance = ?, bonus_balance = ? WHERE id = ?", nextMain, nextBonus, walletId);
        if (fromBonus > 0) {
            jdbcTemplate.update("""
                    INSERT INTO wallet_transactions (wallet_id, balance_type, type, delta, balance_after, entry_key, created_at)
                    VALUES (?, 'BONUS', 'PASS_PURCHASE', ?, ?, ?, ?)
                    """, walletId, -fromBonus, nextBonus, entryKey + "-bonus", Timestamp.from(now));
        }
        if (fromMain > 0) {
            jdbcTemplate.update("""
                    INSERT INTO wallet_transactions (wallet_id, balance_type, type, delta, balance_after, entry_key, created_at)
                    VALUES (?, 'MAIN', 'PASS_PURCHASE', ?, ?, ?, ?)
                    """, walletId, -fromMain, nextMain, entryKey, Timestamp.from(now));
        }

        UUID passId = UUID.randomUUID();
        Instant validUntil = now.plus(validDays, ChronoUnit.DAYS);
        jdbcTemplate.update("""
                INSERT INTO monthly_passes (id, plan_id, user_id, vehicle_id, lot_id, valid_from, valid_until, status)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
                """, passId, request.planId(), principal.userId(), request.vehicleId(), lotId,
                Timestamp.from(now), Timestamp.from(validUntil));

        auditService.record(
                principal.userId(),
                lotId,
                "GO_MONTHLY_PASS_PURCHASED",
                "MONTHLY_PASS",
                passId,
                Map.of("mainBalance", mainBalance, "bonusBalance", bonusBalance),
                Map.of("planName", plan.get("name"), "plate", plate, "price", price, "validDays", validDays),
                "Khách mua gói vé tháng " + plan.get("name") + " cho xe " + plate
        );
        return getOverview();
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

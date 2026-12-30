package com.smartpark.modules.support.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.support.dto.request.CreateGoSupportTicketRequest;
import com.smartpark.modules.support.dto.response.GoLoyaltyOverviewDto;
import com.smartpark.modules.support.dto.response.GoNotificationDto;
import com.smartpark.modules.support.dto.response.GoPromotionDto;
import com.smartpark.modules.support.dto.response.GoSupportTicketDto;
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
public class GoSupportService {

    private final JdbcTemplate jdbcTemplate;
    private final TenantAuthorizationService tenantAuthorizationService;
    private final AuditService auditService;
    private final Clock clock;

    public GoSupportService(JdbcTemplate jdbcTemplate,
                            TenantAuthorizationService tenantAuthorizationService,
                            AuditService auditService,
                            Clock clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.tenantAuthorizationService = tenantAuthorizationService;
        this.auditService = auditService;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<GoSupportTicketDto> listTickets() {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        return jdbcTemplate.query("""
                SELECT st.id, st.lot_id, COALESCE(l.name, 'Hỗ trợ hệ thống') AS lot_name,
                       st.subject, st.status, st.escalated_to_system, st.created_at,
                       (SELECT tm.body FROM ticket_messages tm WHERE tm.ticket_id = st.id ORDER BY tm.created_at DESC LIMIT 1) AS latest_message
                FROM support_tickets st
                LEFT JOIN lots l ON l.id = st.lot_id
                WHERE st.user_id = ?
                ORDER BY st.created_at DESC
                LIMIT 30
                """, (rs, i) -> new GoSupportTicketDto(
                UUID.fromString(rs.getString("id")),
                rs.getString("lot_id") == null ? null : UUID.fromString(rs.getString("lot_id")),
                rs.getString("lot_name"),
                rs.getString("subject"),
                rs.getString("status"),
                rs.getBoolean("escalated_to_system"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getString("latest_message")
        ), principal.userId());
    }

    @Transactional
    public GoSupportTicketDto createTicket(CreateGoSupportTicketRequest request) {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        if (request.lotId() != null) {
            Integer lotExists = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM lots WHERE id = ?", Integer.class, request.lotId());
            if (lotExists == null || lotExists == 0) {
                throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy bãi xe được gắn với yêu cầu hỗ trợ");
            }
        }
        if (request.sessionId() != null) {
            Integer sessOwned = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM parking_sessions WHERE id = ? AND user_id = ? AND lot_id = COALESCE(CAST(? AS uuid), lot_id)",
                    Integer.class, request.sessionId(), principal.userId(), request.lotId());
            if (sessOwned == null || sessOwned == 0) {
                throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy phiên gửi xe thuộc tài khoản của bạn tại bãi đã chọn");
            }
        }

        UUID ticketId = UUID.randomUUID();
        Instant now = clock.instant();
        jdbcTemplate.update("""
                INSERT INTO support_tickets (id, created_at, user_id, lot_id, session_id, subject, status, escalated_to_system)
                VALUES (?, ?, ?, ?, ?, ?, 'OPEN', TRUE)
                """, ticketId, Timestamp.from(now), principal.userId(), request.lotId(), request.sessionId(), request.subject().trim());

        jdbcTemplate.update("""
                INSERT INTO ticket_messages (ticket_id, sender_id, body, created_at)
                VALUES (?, ?, ?, ?)
                """, ticketId, principal.userId(), request.message().trim(), Timestamp.from(now));

        auditService.record(
                principal.userId(),
                request.lotId(),
                "GO_SUPPORT_TICKET_CREATED",
                "SUPPORT_TICKET",
                ticketId,
                null,
                Map.of("subject", request.subject().trim(), "status", "OPEN"),
                "Khách hàng SmartPark Go gửi yêu cầu hỗ trợ/khiếu nại"
        );

        return listTickets().stream()
                .filter(t -> t.id().equals(ticketId))
                .findFirst()
                .orElseThrow();
    }

    @Transactional(readOnly = true)
    public GoLoyaltyOverviewDto getLoyaltyOverview() {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        List<Map<String, Object>> accounts = jdbcTemplate.queryForList(
                "SELECT tier, points_balance, lifetime_points FROM loyalty_accounts WHERE user_id = ?",
                principal.userId()
        );
        String tier = "MEMBER";
        int points = 0;
        int lifetime = 0;
        if (!accounts.isEmpty()) {
            tier = (String) accounts.getFirst().get("tier");
            points = ((Number) accounts.getFirst().get("points_balance")).intValue();
            lifetime = ((Number) accounts.getFirst().get("lifetime_points")).intValue();
        }

        List<GoPromotionDto> promos = jdbcTemplate.query("""
                SELECT id, code, COALESCE(title, code) AS title, scope, discount_type, discount_value, max_discount, valid_until
                FROM promotions
                WHERE active = TRUE AND valid_until > ?
                ORDER BY valid_until ASC
                LIMIT 20
                """, (rs, i) -> {
            Object maxObj = rs.getObject("max_discount");
            Long maxDiscount = maxObj == null ? null : ((Number) maxObj).longValue();
            return new GoPromotionDto(
                    UUID.fromString(rs.getString("id")),
                    rs.getString("code"),
                    rs.getString("title"),
                    rs.getString("scope"),
                    rs.getString("discount_type"),
                    rs.getLong("discount_value"),
                    maxDiscount,
                    rs.getTimestamp("valid_until").toInstant()
            );
        }, Timestamp.from(clock.instant()));

        return new GoLoyaltyOverviewDto(tier, points, lifetime, promos);
    }

    @Transactional(readOnly = true)
    public List<GoNotificationDto> listNotifications() {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        return jdbcTemplate.query("""
                SELECT id, type, body, status, created_at, read_at
                FROM notifications
                WHERE user_id = ?
                ORDER BY created_at DESC
                LIMIT 30
                """, (rs, i) -> new GoNotificationDto(
                UUID.fromString(rs.getString("id")),
                rs.getString("type"),
                rs.getString("body"),
                rs.getString("status"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("read_at") == null ? null : rs.getTimestamp("read_at").toInstant()
        ), principal.userId());
    }

    @Transactional
    public GoNotificationDto markNotificationRead(UUID notificationId) {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        int updated = jdbcTemplate.update("""
                UPDATE notifications
                SET status = 'READ', read_at = COALESCE(read_at, ?)
                WHERE id = ? AND user_id = ?
                """, Timestamp.from(clock.instant()), notificationId, principal.userId());
        if (updated == 0) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy thông báo thuộc tài khoản của bạn");
        }
        return listNotifications().stream()
                .filter(n -> n.id().equals(notificationId))
                .findFirst()
                .orElseThrow();
    }
}

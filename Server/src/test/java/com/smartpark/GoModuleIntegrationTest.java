package com.smartpark;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.io.IOException;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Real PostgreSQL 14 integration tests for SmartPark Go customer APIs (/api/v1/me/*):
 * - Idempotent wallet top-up + server-calculated bonus balance
 * - Persistent Auto-Pay toggle (one_tap_enabled)
 * - Persistent Find My Car parking note + cross-user isolation
 * - Per-vehicle-type reservation lock, duplicate active reservation guard, and cancellation releasing capacity_holds
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class GoModuleIntegrationTest {

    private static EmbeddedPostgres embeddedPostgres;

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private ObjectMapper objectMapper;

    private UUID driverAId;
    private UUID driverBId;
    private UUID lotId;
    private UUID vehicleAId;
    private UUID sessionAId;

    @BeforeAll
    static void startPostgres() throws IOException {
        embeddedPostgres = EmbeddedPostgres.builder().start();
    }

    @AfterAll
    static void stopPostgres() throws IOException {
        if (embeddedPostgres != null) {
            embeddedPostgres.close();
        }
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> embeddedPostgres.getJdbcUrl("postgres", "postgres"));
        registry.add("spring.datasource.username", () -> "postgres");
        registry.add("spring.datasource.password", () -> "postgres");
        registry.add("smartpark.seed.enabled", () -> "false");
    }

    @BeforeEach
    void seedFixture() {
        jdbcTemplate.execute("""
                TRUNCATE TABLE ticket_messages, support_tickets, notifications, loyalty_accounts, promotions,
                               resident_billing_items, monthly_passes, pass_plans, resident_unit_memberships,
                               resident_profiles, residential_units,
                               smartpass_qr_tokens, capacity_holds, reservations, parking_sessions,
                               wallet_transactions, wallets, vehicles, tariffs, gates, lot_capacities,
                               lot_capabilities, lots, audit_logs, auth_sessions, user_roles, users
                RESTART IDENTITY CASCADE
                """);

        String hash = passwordEncoder.encode("SmartPark@2026");
        driverAId = UUID.randomUUID();
        driverBId = UUID.randomUUID();
        lotId = UUID.randomUUID();
        vehicleAId = UUID.randomUUID();
        UUID gateId = UUID.randomUUID();
        UUID tariffId = UUID.randomUUID();
        sessionAId = UUID.randomUUID();

        jdbcTemplate.update("""
                INSERT INTO users (id, smart_id, email, phone, password_hash, full_name, status)
                VALUES (?, 'SP-DRV-1001', 'driver.a@smartpark.local', '0911000001', ?, 'Nguyễn Minh An', 'ACTIVE'),
                       (?, 'SP-DRV-1002', 'driver.b@smartpark.local', '0911000002', ?, 'Trần Thị Bình', 'ACTIVE')
                """, driverAId, hash, driverBId, hash);

        jdbcTemplate.update("""
                INSERT INTO user_roles (user_id, lot_id, role, status)
                VALUES (?, NULL, 'DRIVER', 'ACTIVE'),
                       (?, NULL, 'DRIVER', 'ACTIVE')
                """, driverAId, driverBId);

        jdbcTemplate.update("""
                INSERT INTO wallets (user_id, main_balance, bonus_balance, one_tap_enabled, credit_enabled, credit_limit, credit_used, credit_status)
                VALUES (?, 50000, 0, FALSE, TRUE, 500000, 0, 'ACTIVE'),
                       (?, 50000, 0, FALSE, FALSE, 0, 0, 'INACTIVE')
                """, driverAId, driverBId);

        jdbcTemplate.update("""
                INSERT INTO lots (id, name, address, latitude, longitude, lot_type, operating_mode, ui_preset, status)
                VALUES (?, 'SmartPark Cầu Giấy', '100 Cầu Giấy', 21.031, 105.799, 'COMMERCIAL', 'AUTOMATED', 'STANDARD', 'ACTIVE')
                """, lotId);

        jdbcTemplate.update("""
                INSERT INTO lot_capacities (lot_id, vehicle_type, capacity, reservation_quota)
                VALUES (?, 'MOTORBIKE', 20, 10), (?, 'CAR', 10, 5)
                """, lotId, lotId);

        jdbcTemplate.update("""
                INSERT INTO gates (id, lot_id, code, direction, status)
                VALUES (?, ?, 'IN-01', 'ENTRY', 'ACTIVE')
                """, gateId, lotId);

        jdbcTemplate.update("""
                INSERT INTO tariffs (id, lot_id, vehicle_type, version, status)
                VALUES (?, ?, 'MOTORBIKE', 1, 'PUBLISHED')
                """, tariffId, lotId);

        jdbcTemplate.update("""
                INSERT INTO vehicles (id, owner_user_id, plate_normalized, vehicle_type, is_verified, theft_locked)
                VALUES (?, ?, '29B188888', 'MOTORBIKE', TRUE, FALSE)
                """, vehicleAId, driverAId);

        jdbcTemplate.update("""
                INSERT INTO parking_sessions (id, lot_id, user_id, vehicle_id, plate_normalized, entry_gate_id, tariff_id, status, total_fee, vehicle_type)
                VALUES (?, ?, ?, ?, '29B188888', ?, ?, 'ACTIVE', 15000, 'MOTORBIKE')
                """, sessionAId, lotId, driverAId, vehicleAId, gateId, tariffId);
    }

    @Test
    void idempotentTopupAndAutoPayPersistToDatabase() throws Exception {
        String tokenA = loginGo("driver.a@smartpark.local");

        // Top-up 100k twice with the same Idempotency-Key -> only credited once (+100k main, +2k bonus)
        for (int i = 0; i < 2; i++) {
            mockMvc.perform(post("/api/v1/me/wallet/topup")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                            .header("Idempotency-Key", "topup-go-test-001")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("amount", 100_000, "channel", "VIETQR"))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.wallet.mainBalance").value(150_000))
                    .andExpect(jsonPath("$.wallet.bonusBalance").value(2_000));
        }

        // Toggle Auto-Pay ON -> persisted in DB
        mockMvc.perform(patch("/api/v1/me/wallet/auto-pay")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("enabled", true))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.wallet.oneTapEnabled").value(true));

        Boolean dbFlag = jdbcTemplate.queryForObject(
                "SELECT one_tap_enabled FROM wallets WHERE user_id = ?", Boolean.class, driverAId);
        assertThat(dbFlag).isTrue();
    }

    @Test
    void parkingNoteAndReservationLifecycleEnforceOwnershipAndCapacityHolds() throws Exception {
        String tokenA = loginGo("driver.a@smartpark.local");
        String tokenB = loginGo("driver.b@smartpark.local");

        // Owner updates Find My Car note -> persisted
        mockMvc.perform(patch("/api/v1/me/sessions/" + sessionAId + "/note")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("note", "Hầm B2 • Cột C08"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sessions[0].parkingNote").value("Hầm B2 • Cột C08"));

        // Another driver cannot edit Driver A's note
        mockMvc.perform(patch("/api/v1/me/sessions/" + sessionAId + "/note")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("note", "Hack"))))
                .andExpect(status().isNotFound());

        // Create reservation
        MvcResult created = mockMvc.perform(post("/api/v1/me/reservations")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "lotId", lotId.toString(),
                                "vehicleId", vehicleAId.toString(),
                                "arrivalInMinutes", 30))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reservations[0].status").value("CONFIRMED"))
                .andReturn();

        JsonNode createdBody = objectMapper.readTree(created.getResponse().getContentAsString());
        String reservationId = createdBody.get("reservations").get(0).get("id").asText();

        // Duplicate confirmed reservation for same vehicle -> 409
        mockMvc.perform(post("/api/v1/me/reservations")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "lotId", lotId.toString(),
                                "vehicleId", vehicleAId.toString(),
                                "arrivalInMinutes", 45))))
                .andExpect(status().isConflict());

        // Driver B cannot cancel Driver A's reservation
        mockMvc.perform(delete("/api/v1/me/reservations/" + reservationId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isNotFound());

        // Driver A cancels reservation -> status CANCELLED and capacity_holds RELEASED
        mockMvc.perform(delete("/api/v1/me/reservations/" + reservationId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reservations[0].status").value("CANCELLED"));

        String holdStatus = jdbcTemplate.queryForObject(
                "SELECT status FROM capacity_holds WHERE reservation_id = ?",
                String.class, UUID.fromString(reservationId));
        assertThat(holdStatus).isEqualTo("RELEASED");
    }

    @Test
    void bonusFirstPaymentPostpaidRepayAndWalletLimitsWorkAtomically() throws Exception {
        String tokenA = loginGo("driver.a@smartpark.local");
        // Set bonus = 5_000, main = 200_000, overdue debt = 40_000
        jdbcTemplate.update("""
                UPDATE wallets
                SET main_balance = 200000, bonus_balance = 5000, credit_used = 40000, credit_status = 'OVERDUE'
                WHERE user_id = ?
                """, driverAId);

        // Pay session 15_000 -> deducts 5_000 from bonus first, 10_000 from main (D01 policy)
        mockMvc.perform(post("/api/v1/me/sessions/" + sessionAId + "/pay")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .header("Idempotency-Key", "pay-bonus-first-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.wallet.bonusBalance").value(0))
                .andExpect(jsonPath("$.wallet.mainBalance").value(190000))
                .andExpect(jsonPath("$.sessions[0].status").value("PAID"));

        // Repay full overdue debt 40_000 twice with same Idempotency-Key -> only deducted once & status restores ACTIVE
        for (int i = 0; i < 2; i++) {
            mockMvc.perform(post("/api/v1/me/wallet/repay-postpaid")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                            .header("Idempotency-Key", "repay-idem-1")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("amount", 40_000))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.wallet.mainBalance").value(150000))
                    .andExpect(jsonPath("$.wallet.creditUsed").value(0))
                    .andExpect(jsonPath("$.wallet.creditStatus").value("ACTIVE"));
        }

        // Wallet limits: oneTap > daily -> 422; valid limits -> 200 persisted
        mockMvc.perform(patch("/api/v1/me/wallet/limits")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "oneTapLimit", 300_000,
                                "dailyLimit", 200_000,
                                "lowBalanceThreshold", 30_000))))
                .andExpect(status().isUnprocessableEntity());

        mockMvc.perform(patch("/api/v1/me/wallet/limits")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "oneTapLimit", 150_000,
                                "dailyLimit", 600_000,
                                "lowBalanceThreshold", 40_000))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.oneTapLimit").value(150_000))
                .andExpect(jsonPath("$.dailyLimit").value(600_000));
    }

    @Test
    void monthlyPassPurchaseAndResidentBillPaymentEnforceOwnershipAndIdempotency() throws Exception {
        String tokenA = loginGo("driver.a@smartpark.local");
        String tokenB = loginGo("driver.b@smartpark.local");
        jdbcTemplate.update("UPDATE wallets SET main_balance = 500000 WHERE user_id = ?", driverAId);

        UUID planId = UUID.randomUUID();
        jdbcTemplate.update("""
                INSERT INTO pass_plans (id, lot_id, name, vehicle_type, price, valid_days, active)
                VALUES (?, ?, 'Vé tháng Xe máy Tiêu chuẩn', 'MOTORBIKE', 120000, 30, TRUE)
                """, planId, lotId);

        // Purchase monthly pass with Idempotency-Key (replay safe)
        for (int i = 0; i < 2; i++) {
            mockMvc.perform(post("/api/v1/me/passes/purchase")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                            .header("Idempotency-Key", "buy-pass-001")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "planId", planId.toString(),
                                    "vehicleId", vehicleAId.toString()))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.myPasses.length()").value(1))
                    .andExpect(jsonPath("$.myPasses[0].status").value("ACTIVE"));
        }

        // Buying a second active pass for same vehicle & lot with new key -> 409 conflict
        mockMvc.perform(post("/api/v1/me/passes/purchase")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .header("Idempotency-Key", "buy-pass-002")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "planId", planId.toString(),
                                "vehicleId", vehicleAId.toString()))))
                .andExpect(status().isConflict());

        // Seed an OPEN resident bill linked to Driver A's pass
        UUID passId = jdbcTemplate.queryForObject(
                "SELECT id FROM monthly_passes WHERE user_id = ? LIMIT 1", UUID.class, driverAId);
        UUID billId = UUID.randomUUID();
        jdbcTemplate.update("""
                INSERT INTO resident_billing_items (id, lot_id, monthly_pass_id, period_start, period_end, amount_vnd, status)
                VALUES (?, ?, ?, '2026-12-01', '2026-12-31', 100000, 'OPEN')
                """, billId, lotId, passId);

        // Driver B cannot pay Driver A's resident bill -> 404
        mockMvc.perform(post("/api/v1/me/residential/bills/" + billId + "/pay")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isNotFound());

        // Driver A pays bill -> PAID
        mockMvc.perform(post("/api/v1/me/residential/bills/" + billId + "/pay")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .header("Idempotency-Key", "pay-bill-001"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bills[0].status").value("PAID"));
    }

    @Test
    void supportTicketsLoyaltyNotificationsProfileAndPasswordChangeWorkEndToEnd() throws Exception {
        String tokenA1 = loginGo("driver.a@smartpark.local");
        String tokenA2 = loginGo("driver.a@smartpark.local");

        UUID notifId = UUID.randomUUID();
        jdbcTemplate.update("""
                INSERT INTO notifications (id, user_id, type, body, status, dedup_key)
                VALUES (?, ?, 'SYSTEM', 'Chào mừng đến SmartPark Go', 'UNREAD', 'notif-test-1')
                """, notifId, driverAId);

        jdbcTemplate.update("""
                INSERT INTO loyalty_accounts (user_id, tier, points_balance, lifetime_points)
                VALUES (?, 'GOLD', 350, 1200)
                """, driverAId);

        // Create & list support ticket
        mockMvc.perform(post("/api/v1/me/tickets")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA1)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "lotId", lotId.toString(),
                                "sessionId", sessionAId.toString(),
                                "subject", "Kiểm tra lại phí phiên gửi xe",
                                "message", "Nhờ hỗ trợ kiểm tra giúp phí gửi xe vào sáng nay tại bãi Cầu Giấy."))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("OPEN"))
                .andExpect(jsonPath("$.escalatedToSystem").value(true));

        // Loyalty overview & mark notification read
        mockMvc.perform(get("/api/v1/me/loyalty")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tier").value("GOLD"))
                .andExpect(jsonPath("$.pointsBalance").value(350));

        mockMvc.perform(patch("/api/v1/me/notifications/" + notifId + "/read")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("READ"));

        // Update profile name
        mockMvc.perform(patch("/api/v1/me/profile")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA1)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("fullName", "Nguyễn Minh An (Đã cập nhật)"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.fullName").value("Nguyễn Minh An (Đã cập nhật)"));

        // Change password -> revokes other session tokenA2 while keeping tokenA1 valid
        mockMvc.perform(post("/api/v1/me/change-password")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA1)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "currentPassword", "SmartPark@2026",
                                "newPassword", "NewSecret@2026"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PASSWORD_UPDATED"))
                .andExpect(jsonPath("$.revokedOtherSessions").value(1));

        // Old other session tokenA2 is immediately rejected (401)
        mockMvc.perform(get("/api/v1/me/profile")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA2))
                .andExpect(status().isUnauthorized());

        // Login with new password succeeds
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "portal", "GO",
                                "identifier", "driver.a@smartpark.local",
                                "password", "NewSecret@2026",
                                "deviceLabel", "JUnit NewPw"))))
                .andExpect(status().isOk());
    }

    private String loginGo(String email) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "portal", "GO",
                                "identifier", email,
                                "password", "SmartPark@2026",
                                "deviceLabel", "JUnit Go"))))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(result.getResponse().getContentAsString()).get("accessToken").asText();
    }
}

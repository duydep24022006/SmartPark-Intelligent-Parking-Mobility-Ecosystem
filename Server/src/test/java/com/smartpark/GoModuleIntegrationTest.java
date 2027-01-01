package com.smartpark;

import com.smartpark.common.domain.CapacitySnapshot;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.modules.parking.service.ParkingOccupancyQueryPort;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.List;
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
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.MvcResult;

import java.io.IOException;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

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
    void topupSerializesConcurrentRetries() throws Exception {
        String token = loginGo("driver.a@smartpark.local");
        CyclicBarrier start = new CyclicBarrier(2);
        Callable<Integer> retry = () -> {
            start.await(10, TimeUnit.SECONDS);
            return submitTopup(token, "parallel", 100_000).andReturn().getResponse().getStatus();
        };
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(retry);
            var second = executor.submit(retry);
            assertThat(first.get()).isEqualTo(200);
            assertThat(second.get()).isEqualTo(200);
        }
        assertThat(jdbcTemplate.queryForList("SELECT delta FROM wallet_transactions", Long.class))
                .containsExactlyInAnyOrder(100_000L, 2_000L);
    }

    @Test
    void topupProtectsLegacyEntries() throws Exception {
        String token = loginGo("driver.a@smartpark.local");
        String prefix = "z".repeat(48);
        jdbcTemplate.update("""
                INSERT INTO wallet_transactions (wallet_id, balance_type, type, delta, balance_after, entry_key)
                SELECT id, 'MAIN', 'TOPUP', 10000, 50000, legacy.key
                FROM wallets CROSS JOIN (VALUES (?), (?)) AS legacy(key) WHERE user_id = ?
                """, "go-topup-" + driverAId + "-" + prefix, "go-topup-" + driverAId + "-short", driverAId);
        submitTopup(token, "short", 10_000).andExpect(status().isConflict());
        submitTopup(token, prefix, 10_000).andExpect(status().isConflict());
        submitTopup(token, "sh/ort", 10_000).andExpect(status().isConflict());
        submitTopup(token, prefix + "old", 10_000).andExpect(status().isConflict());
        submitTopup(token, prefix + "old", 20_000).andExpect(status().isConflict());
        assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM wallet_transactions", Integer.class))
                .isEqualTo(2);
    }

    @Test
    void topupValidatesKeyAndScopesItToDriver() throws Exception {
        String token = loginGo("driver.a@smartpark.local");
        String key = "a".repeat(64);
        submitTopup(token, key + "b", 100_000).andExpect(status().isUnprocessableEntity());
        submitTopup(token, key, 100_000).andExpect(status().isOk());
        submitTopup(token, key, 100_000).andExpect(status().isOk());
        submitTopup(loginGo("driver.b@smartpark.local"), key, 10_000).andExpect(status().isOk())
                .andExpect(jsonPath("$.wallet.mainBalance").value(60_000));
        mockMvc.perform(post("/api/v1/me/wallet/topup")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("amount", 100_000, "channel", "OTHER"))))
                .andExpect(status().isConflict());
    }

    @Test
    void topupPreservesOpaqueKeysAndChecksLegacyRandomEntries() throws Exception {
        String token = loginGo("driver.a@smartpark.local");
        String key = "a".repeat(48) + "/ +%=?" + "x".repeat(10);
        submitTopup(token, key, 10_000).andExpect(status().isOk());
        submitTopup(token, key, 10_000).andExpect(status().isOk());
        submitTopup(token, key, 20_000).andExpect(status().isConflict());
        submitTopup(token, key.replace("/", "!"), 10_000).andExpect(status().isOk())
                .andExpect(jsonPath("$.wallet.mainBalance").value(70_000));
        submitTopup(token, "///", 10_000).andExpect(status().isOk());
        submitTopup(token, "///", 10_000).andExpect(status().isOk());
        jdbcTemplate.update("""
                INSERT INTO wallet_transactions (wallet_id, balance_type, type, delta, balance_after, entry_key)
                SELECT id, 'MAIN', 'TOPUP', 10000, 80000, ? FROM wallets WHERE user_id = ?
                """, "topup-" + UUID.randomUUID(), driverAId);
        submitTopup(token, "???", 10_000).andExpect(status().isConflict());
        assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM wallet_transactions", Integer.class))
                .isEqualTo(4);
    }

    @Test
    void topupAllowsMissingAndBlankKeys() throws Exception {
        String token = loginGo("driver.a@smartpark.local");
        mockMvc.perform(post("/api/v1/me/wallet/topup")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("amount", 10_000))))
                .andExpect(status().isOk());
        submitTopup(token, "   ", 10_000).andExpect(status().isOk())
                .andExpect(jsonPath("$.wallet.mainBalance").value(70_000));
    }

    @Test
    void topupRejectsChangedAmount() throws Exception {
        String token = loginGo("driver.a@smartpark.local");
        submitTopup(token, "same", 100_000).andExpect(status().isOk());
        submitTopup(token, "same", 200_000).andExpect(status().isConflict());
    }

    @Test
    void topupUsesEntireKey() throws Exception {
        String token = loginGo("driver.a@smartpark.local");
        String prefix = "x".repeat(48);
        submitTopup(token, prefix + "a", 100_000).andExpect(status().isOk());
        submitTopup(token, prefix + "b", 100_000).andExpect(status().isOk())
                .andExpect(jsonPath("$.wallet.mainBalance").value(250_000))
                .andExpect(jsonPath("$.wallet.bonusBalance").value(4_000));
        submitTopup(token, prefix + "a", 100_000).andExpect(status().isOk());
        assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM wallet_transactions", Integer.class))
                .isEqualTo(4);
    }

    private ResultActions submitTopup(String token, String key, int amount)
            throws Exception {
        return mockMvc.perform(post("/api/v1/me/wallet/topup")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("amount", amount))));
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

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {true, false})
    void concurrentReservationsKeepOneLiveHoldPerVehicle(boolean explicitVehicle) throws Exception {
        String token = loginGo("driver.a@smartpark.local");
        String body = objectMapper.writeValueAsString(explicitVehicle
                ? Map.of("lotId", lotId, "vehicleId", vehicleAId) : Map.of("lotId", lotId));
        Callable<Integer> reserve = () -> mockMvc.perform(post("/api/v1/me/reservations")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andReturn().getResponse().getStatus();

        // Hold capacity until both requests are blocked in PostgreSQL, even on fast machines.
        try (var pool = Executors.newFixedThreadPool(2);
             var connection = jdbcTemplate.getDataSource().getConnection();
             var lock = connection.prepareStatement(
                     "SELECT capacity FROM lot_capacities WHERE lot_id = ? FOR UPDATE")) {
            connection.setAutoCommit(false);
            lock.setObject(1, lotId);
            lock.execute();
            var first = pool.submit(reserve);
            var second = pool.submit(reserve);
            try {
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                int waiting;
                do {
                    waiting = jdbcTemplate.queryForObject("""
                            SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'
                            AND (query ILIKE '%FROM lot_capacities%' OR query ILIKE '%FROM vehicles%')
                            """, Integer.class);
                    if (waiting == 2) break;
                    Thread.sleep(20);
                } while (System.nanoTime() < deadline);
                assertThat(waiting).isEqualTo(2);
            } finally {
                connection.rollback();
            }
            assertThat(List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(200, 409);
        }
        assertReservationRows(1);
    }

    @Test
    void rollbackRestoresBothReservationAndHold(@Autowired TransactionTemplate tx)
            throws Exception {
        String token = loginGo("driver.a@smartpark.local");
        var request = post("/api/v1/me/reservations")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("lotId", lotId, "vehicleId", vehicleAId)));
        tx.executeWithoutResult(transaction -> {
            try {
                mockMvc.perform(request).andExpect(status().isOk());
            } catch (Exception failure) {
                throw new AssertionError(failure);
            }
            assertReservationRows(1);
            transaction.setRollbackOnly();
        });
        assertReservationRows(0);
    }

    private void assertReservationRows(int expected) {
        assertThat(jdbcTemplate.queryForObject("SELECT count(*) FROM reservations WHERE vehicle_id = ?",
                Integer.class, vehicleAId)).isEqualTo(expected);
        assertThat(jdbcTemplate.queryForObject("SELECT count(*) FROM capacity_holds WHERE lot_id = ?",
                Integer.class, lotId)).isEqualTo(expected);
    }

    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    private java.time.Clock clock;

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {false, true})
    void deadlineReleasesOnce(boolean checkedIn) throws Exception {
        String token = loginGo("driver.a@smartpark.local");
        var now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        org.mockito.Mockito.doReturn(now).when(clock).instant();
        jdbcTemplate.update("UPDATE lot_capacities SET capacity = 2, reservation_quota = 1 WHERE lot_id = ? AND vehicle_type = 'MOTORBIKE'", lotId);
        mockMvc.perform(post("/api/v1/me/reservations")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("lotId", lotId, "vehicleId", vehicleAId, "arrivalInMinutes", 60))))
                .andExpect(status().isOk());
        UUID id = jdbcTemplate.queryForObject("""
                SELECT id FROM reservations WHERE vehicle_id = ? AND hold_until = arrival_at + interval '30 minutes'
                AND arrival_at = ?
                """, UUID.class, vehicleAId, java.sql.Timestamp.from(now.plusSeconds(3600)));
        var deadline = now.plusSeconds(1);
        jdbcTemplate.update("UPDATE reservations SET arrival_at = ?, hold_until = ? WHERE id = ?",
                java.sql.Timestamp.from(deadline.minusSeconds(1800)), java.sql.Timestamp.from(deadline), id);
        jdbcTemplate.update("UPDATE capacity_holds SET expires_at = ? WHERE reservation_id = ?",
                java.sql.Timestamp.from(deadline), id);
        if (checkedIn) {
            jdbcTemplate.update("UPDATE reservations SET status = 'CHECKED_IN' WHERE id = ?", id);
            jdbcTemplate.update("UPDATE capacity_holds SET status = 'CONSUMED' WHERE reservation_id = ?", id);
            org.mockito.Mockito.doReturn(deadline.plusSeconds(1)).when(clock).instant();
            mockMvc.perform(get("/api/v1/me/dashboard").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.reservations[0].status").value("CHECKED_IN"));
            assertThat(jdbcTemplate.queryForObject("SELECT status FROM capacity_holds WHERE reservation_id = ?",
                    String.class, id)).isEqualTo("CONSUMED");
            return;
        }
        String version = null;
        for (int seconds : new int[]{-1, 0, 1}) {
            org.mockito.Mockito.doReturn(deadline.plusSeconds(seconds)).when(clock).instant();
            if (seconds == 0) {
                // A mutation response sees effective expiration without changing either stored row.
                String before = jdbcTemplate.queryForObject("""
                        SELECT r.xmin::text || ':' || h.xmin::text
                        FROM reservations r JOIN capacity_holds h ON h.reservation_id = r.id
                        WHERE r.id = ? AND r.status = 'CONFIRMED' AND h.status = 'HELD'
                        """, String.class, id);
                mockMvc.perform(patch("/api/v1/me/wallet/auto-pay")
                                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(Map.of("enabled", true))))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.reservations[0].status").value("EXPIRED"));
                assertThat(jdbcTemplate.queryForObject("SELECT status FROM capacity_holds WHERE reservation_id = ?",
                        String.class, id)).isEqualTo("HELD");
                assertThat(jdbcTemplate.queryForObject("""
                        SELECT r.xmin::text || ':' || h.xmin::text
                        FROM reservations r JOIN capacity_holds h ON h.reservation_id = r.id
                        WHERE r.id = ? AND r.status = 'CONFIRMED' AND h.status = 'HELD'
                        """, String.class, id)).isEqualTo(before);
            }
            checkCapacity(seconds < 0 ? 1 : 0, seconds < 0 ? 0 : 1);
            mockMvc.perform(get("/api/v1/me/dashboard").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.reservations[0].status")
                            .value(seconds < 0 ? "CONFIRMED" : "EXPIRED"));
            if (seconds < 0) continue;
            String current = jdbcTemplate.queryForObject("""
                    SELECT h.xmin::text FROM capacity_holds h JOIN reservations r ON r.id = h.reservation_id
                    WHERE r.id = ? AND r.status = 'EXPIRED' AND h.status = 'EXPIRED'
                    """, String.class, id);
            if (version != null) assertThat(current).isEqualTo(version);
            version = current;
        }
        mockMvc.perform(delete("/api/v1/me/reservations/" + id)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isConflict());
    }

    @Test
    void expiredHoldReleasesLastSlotAndAllowsRebooking() throws Exception {
        String token = loginGo("driver.a@smartpark.local");
        jdbcTemplate.update("UPDATE lot_capacities SET capacity = 2, reservation_quota = 1 WHERE lot_id = ? AND vehicle_type = 'MOTORBIKE'", lotId);
        String body = objectMapper.writeValueAsString(Map.of("lotId", lotId, "vehicleId", vehicleAId));
        for (int i = 0; i < 2; i++) {
            checkCapacity(0, 1);
            mockMvc.perform(post("/api/v1/me/reservations")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isOk());
            checkCapacity(1, 0);
            if (i == 0) {
                jdbcTemplate.update("""
                        UPDATE reservations SET arrival_at = now() - interval '31 minutes',
                        hold_until = now() - interval '1 minute' WHERE vehicle_id = ?
                        """, vehicleAId);
                jdbcTemplate.update("UPDATE capacity_holds SET expires_at = now() - interval '1 minute' WHERE lot_id = ?", lotId);
            }
        }
    }

    @Autowired
    private ParkingOccupancyQueryPort occupancy;

    private void checkCapacity(int held, int available) {
        var counts = occupancy.findOccupancyByLot(lotId).get(VehicleType.MOTORBIKE);
        assertThat(counts.present()).isOne();
        assertThat(counts.held()).isEqualTo(held);
        assertThat(CapacitySnapshot.remaining(2, counts.present(), counts.held()))
                .isEqualTo(available);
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

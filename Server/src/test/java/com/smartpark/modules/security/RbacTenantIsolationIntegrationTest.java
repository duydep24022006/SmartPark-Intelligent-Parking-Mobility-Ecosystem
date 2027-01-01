package com.smartpark.modules.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartpark.common.domain.PortalType;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.SmartParkPrincipal;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** FR-M1-18 / BE-03 / BR31-09: HTTP authorization and read/write tenant invariants against PostgreSQL. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class RbacTenantIsolationIntegrationTest {
    private static EmbeddedPostgres postgres;
    private final UUID lotA = UUID.randomUUID(), lotB = UUID.randomUUID();
    private final UUID ownerA = UUID.randomUUID(), ownerB = UUID.randomUUID();
    private final UUID guardA = UUID.randomUUID(), managerA = UUID.randomUUID();
    private final UUID driverA = UUID.randomUUID(), driverB = UUID.randomUUID();
    private final UUID accountant = UUID.randomUUID();
    private final UUID gateA = UUID.randomUUID(), gateB = UUID.randomUUID();
    private final UUID deviceA = UUID.randomUUID(), deviceB = UUID.randomUUID(), miswired = UUID.randomUUID();
    private final UUID grantB = UUID.randomUUID(), grantGuard = UUID.randomUUID();
    private final UUID notificationB = UUID.randomUUID(), ticketA = UUID.randomUUID(), ticketB = UUID.randomUUID();
    private final UUID sessionA = UUID.randomUUID(), sessionB = UUID.randomUUID();
    private final UUID billB = UUID.randomUUID(), mislinkedBill = UUID.randomUUID();

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper mapper;

    @BeforeAll
    static void startPostgres() throws IOException {
        postgres = EmbeddedPostgres.builder().setServerConfig("unix_socket_directories", "").start();
    }

    @AfterAll
    static void stopPostgres() throws IOException {
        if (postgres != null) postgres.close();
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("spring.datasource.username", () -> "postgres");
        registry.add("spring.datasource.password", () -> "postgres");
        registry.add("smartpark.seed.enabled", () -> "false");
    }

    @BeforeEach
    void fixture() {
        jdbc.execute("TRUNCATE TABLE users, lots, idempotency_records RESTART IDENTITY CASCADE");
        insertUser(ownerA, "SP-R-OWN-A", "0900000101");
        insertUser(ownerB, "SP-R-OWN-B", "0900000102");
        insertUser(guardA, "SP-R-GUARD", "0900000103");
        insertUser(managerA, "SP-R-MGR-A", "0900000104");
        insertUser(driverA, "SP-R-DRV-A", "0900000105");
        insertUser(driverB, "SP-R-DRV-B", "0900000106");
        insertUser(accountant, "SP-R-ACC", "0900000107");
        jdbc.update("""
                INSERT INTO lots (id, name, address, latitude, longitude, lot_type, operating_mode, ui_preset, status)
                VALUES (?, 'Synthetic lot A', 'Test A', 21, 105, 'RESIDENTIAL', 'MANUAL', 'STANDARD', 'ACTIVE'),
                       (?, 'Synthetic lot B', 'Test B', 21, 106, 'RESIDENTIAL', 'MANUAL', 'STANDARD', 'ACTIVE')
                """, lotA, lotB);
        jdbc.update("""
                INSERT INTO user_roles (id, user_id, lot_id, role, status)
                VALUES (?, ?, ?, 'OWNER', 'ACTIVE'), (?, ?, ?, 'OWNER', 'ACTIVE'),
                       (?, ?, ?, 'GUARD', 'ACTIVE'), (?, ?, ?, 'MANAGER', 'ACTIVE'),
                       (?, ?, NULL, 'DRIVER', 'ACTIVE'), (?, ?, NULL, 'DRIVER', 'ACTIVE'),
                       (?, ?, NULL, 'SYS_ACCOUNTANT', 'ACTIVE')
                """, UUID.randomUUID(), ownerA, lotA, grantB, ownerB, lotB,
                grantGuard, guardA, lotA, UUID.randomUUID(), managerA, lotA,
                UUID.randomUUID(), driverA, UUID.randomUUID(), driverB, UUID.randomUUID(), accountant);
        jdbc.update("INSERT INTO wallets (user_id, main_balance) VALUES (?, 100000), (?, 100000)", driverA, driverB);
        jdbc.update("""
                INSERT INTO gates (id, lot_id, code, direction, status)
                VALUES (?, ?, 'GATE-A', 'BOTH', 'ACTIVE'), (?, ?, 'GATE-B-PRIVATE', 'BOTH', 'ACTIVE')
                """, gateA, lotA, gateB, lotB);
        // The schema permits a legacy inconsistent device->gate relationship. It must never expose another lot.
        jdbc.update("""
                INSERT INTO devices (id, lot_id, gate_id, name, connection_type, api_key_hash, status)
                VALUES (?, ?, ?, 'A device', 'RTSP', 'synthetic-hash-a', 'ACTIVE'),
                       (?, ?, ?, 'B device', 'RTSP', 'synthetic-hash-b', 'ACTIVE'),
                       (?, ?, ?, 'A mislinked device', 'RTSP', 'synthetic-hash-mislinked', 'ACTIVE')
                """, deviceA, lotA, gateA, deviceB, lotB, gateB, miswired, lotA, gateB);
        UUID tariffA = UUID.randomUUID(), tariffB = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO tariffs (id, lot_id, vehicle_type, version, status)
                VALUES (?, ?, 'MOTORBIKE', 1, 'PUBLISHED'), (?, ?, 'MOTORBIKE', 1, 'PUBLISHED')
                """, tariffA, lotA, tariffB, lotB);
        jdbc.update("""
                INSERT INTO parking_sessions (id, lot_id, user_id, plate_normalized, entry_gate_id, tariff_id, status, vehicle_type)
                VALUES (?, ?, ?, '29TEST001', ?, ?, 'ACTIVE', 'MOTORBIKE'),
                       (?, ?, ?, '29TEST002', ?, ?, 'ACTIVE', 'MOTORBIKE')
                """, sessionA, lotA, driverA, gateA, tariffA, sessionB, lotB, driverB, gateB, tariffB);
        jdbc.update("""
                INSERT INTO support_tickets (id, user_id, lot_id, session_id, subject, status)
                VALUES (?, ?, ?, ?, 'Synthetic ticket A', 'OPEN'), (?, ?, ?, ?, 'Synthetic ticket B', 'OPEN')
                """, ticketA, driverA, lotA, sessionA, ticketB, driverB, lotB, sessionB);
        jdbc.update("""
                INSERT INTO notifications (id, user_id, type, body, status, dedup_key)
                VALUES (?, ?, 'TEST', 'Synthetic notification B', 'UNREAD', 'rbac-note-b')
                """, notificationB, driverB);
        UUID unitB = UUID.randomUUID(), residentB = UUID.randomUUID(), linkB = UUID.randomUUID();
        UUID planB = UUID.randomUUID(), passB = UUID.randomUUID();
        jdbc.update("INSERT INTO residential_units (id, lot_id, code) VALUES (?, ?, 'UNIT-B-PRIVATE')", unitB, lotB);
        jdbc.update("INSERT INTO resident_profiles (id, lot_id, display_name) VALUES (?, ?, 'Synthetic resident B')", residentB, lotB);
        jdbc.update("""
                INSERT INTO resident_vehicle_links (id, lot_id, resident_id, unit_id, plate_normalized, vehicle_type)
                VALUES (?, ?, ?, ?, '29PRIVATEB', 'MOTORBIKE')
                """, linkB, lotB, residentB, unitB);
        jdbc.update("""
                INSERT INTO pass_plans (id, lot_id, name, vehicle_type, price, valid_days)
                VALUES (?, ?, 'Synthetic plan B', 'MOTORBIKE', 30000, 30)
                """, planB, lotB);
        jdbc.update("""
                INSERT INTO monthly_passes (id, plan_id, lot_id, valid_from, valid_until, status, resident_vehicle_link_id)
                VALUES (?, ?, ?, now(), now() + interval '30 days', 'ACTIVE', ?)
                """, passB, planB, lotB, linkB);
        // A legacy inconsistent bill->pass relationship is permitted by the existing schema.
        jdbc.update("""
                INSERT INTO resident_billing_items (id, lot_id, monthly_pass_id, period_start, period_end, amount_vnd, status)
                VALUES (?, ?, ?, '2026-11-01', '2026-11-30', 30000, 'OPEN'),
                       (?, ?, ?, '2026-12-01', '2026-12-31', 30000, 'OPEN')
                """, billB, lotB, passB, mislinkedBill, lotA, passB);
    }

    private void insertUser(UUID id, String smartId, String phone) {
        jdbc.update("INSERT INTO users (id, smart_id, phone, full_name, password_hash, status) VALUES (?, ?, ?, ?, 'not-a-login-hash', 'ACTIVE')",
                id, smartId, phone, "Synthetic " + smartId);
    }

    private UsernamePasswordAuthenticationToken actor(UUID user, PortalType portal, RoleName role, UUID lot) {
        var p = new SmartParkPrincipal(user, "SYNTHETIC", portal, UUID.randomUUID(),
                List.of(new SmartParkPrincipal.RoleGrant(role, lot)));
        return new UsernamePasswordAuthenticationToken(p, null, List.of(new SimpleGrantedAuthority("ROLE_" + role.name())));
    }

    private UsernamePasswordAuthenticationToken ownerA() { return actor(ownerA, PortalType.PARTNER, RoleName.OWNER, lotA); }
    private UsernamePasswordAuthenticationToken ownerB() { return actor(ownerB, PortalType.PARTNER, RoleName.OWNER, lotB); }
    private UsernamePasswordAuthenticationToken guardA() { return actor(guardA, PortalType.PARTNER, RoleName.GUARD, lotA); }
    private UsernamePasswordAuthenticationToken managerA() { return actor(managerA, PortalType.PARTNER, RoleName.MANAGER, lotA); }
    private UsernamePasswordAuthenticationToken driverA() { return actor(driverA, PortalType.GO, RoleName.DRIVER, null); }

    @Test
    void guardCannotReadAggregateFinanceButOwnerAndManagerCan() throws Exception {
        var url = "/api/v1/partner/lots/{lotId}/finance";
        mvc.perform(get(url, lotA).with(authentication(ownerA()))).andExpect(status().isOk());
        mvc.perform(get(url, lotA).with(authentication(managerA()))).andExpect(status().isOk());
        mvc.perform(get(url, lotA).with(authentication(guardA()))).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
    }

    @Test
    void guardCannotPerformRetiredAssistedTopup() throws Exception {
        mvc.perform(post("/api/v1/partner/lots/{lotId}/finance/assisted-topup", lotA)
                .with(authentication(guardA())).header("Idempotency-Key", "rbac-guard-topup")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"recipientSmartId\":\"SP-R-DRV-A\",\"amount\":20000}"))
                .andExpect(status().isGone()).andExpect(jsonPath("$.code").value("ASSISTED_TOPUP_RETIRED"));
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE user_id=?", Long.class, driverA)).isEqualTo(100000);
    }

    @Test
    void crossLotAndWrongPortalCannotReadFinance() throws Exception {
        var url = "/api/v1/partner/lots/{lotId}/finance";
        mvc.perform(get(url, lotB).with(authentication(ownerA()))).andExpect(status().isForbidden());
        mvc.perform(get(url, lotA).with(authentication(driverA()))).andExpect(status().isForbidden());
        mvc.perform(get(url, lotA)).andExpect(status().isUnauthorized());
    }

    @Test
    void guardCannotListLotComplaintsButMayRaiseOwnSupportRequest() throws Exception {
        var url = "/api/v1/partner/lots/{lotId}/support";
        mvc.perform(get(url, lotA).with(authentication(ownerA())))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].subject").value("Synthetic ticket A"));
        mvc.perform(get(url, lotA).with(authentication(managerA()))).andExpect(status().isOk());
        mvc.perform(get(url, lotA).with(authentication(guardA()))).andExpect(status().isForbidden());
        mvc.perform(post(url, lotA).with(authentication(guardA())).contentType(MediaType.APPLICATION_JSON)
                .content("{\"subject\":\"Synthetic guard report\",\"message\":\"Synthetic incident detail\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.subject").value("Synthetic guard report"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM support_tickets WHERE user_id=? AND lot_id=?", Long.class, guardA, lotA)).isEqualTo(1);
    }

    @Test
    void mismatchedDeviceGateCannotRevealAnotherLotGateCode() throws Exception {
        var result = mvc.perform(get("/api/v1/partner/lots/{lotId}/devices", lotA).with(authentication(ownerA())))
                .andExpect(status().isOk()).andReturn();
        var devices = mapper.readTree(result.getResponse().getContentAsString()).path("devices");
        assertThat(devices.size()).isEqualTo(2);
        for (var device : devices) {
            assertThat(device.path("gateCode").asText()).isNotEqualTo("GATE-B-PRIVATE");
        }
        mvc.perform(get("/api/v1/partner/lots/{lotId}/devices", lotB).with(authentication(ownerB())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.devices[0].gateCode").value("GATE-B-PRIVATE"));
    }

    @Test
    void deviceActionsRejectForeignObjectAndUnauthorizedRoleWithoutMutation() throws Exception {
        var action = "/api/v1/partner/lots/{lotId}/devices/{deviceId}/action";
        var body = "{\"action\":\"SET_MAINTENANCE\",\"reason\":\"Synthetic RBAC check\"}";
        mvc.perform(post(action, lotA, deviceB).with(authentication(ownerA())).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isNotFound());
        mvc.perform(post(action, lotA, deviceA).with(authentication(guardA())).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("SELECT status FROM devices WHERE id=?", String.class, deviceB)).isEqualTo("ACTIVE");
        assertThat(jdbc.queryForObject("SELECT status FROM devices WHERE id=?", String.class, deviceA)).isEqualTo("ACTIVE");
    }

    @Test
    void staffMutationRejectsForeignGrantAndManagerWithoutMutation() throws Exception {
        var url = "/api/v1/partner/lots/{lotId}/staff/{roleGrantId}";
        var body = "{\"status\":\"SUSPENDED\"}";
        mvc.perform(patch(url, lotA, grantB).with(authentication(ownerA())).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isNotFound());
        mvc.perform(patch(url, lotA, grantGuard).with(authentication(managerA())).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("SELECT status FROM user_roles WHERE id=?", String.class, grantB)).isEqualTo("ACTIVE");
        assertThat(jdbc.queryForObject("SELECT status FROM user_roles WHERE id=?", String.class, grantGuard)).isEqualTo("ACTIVE");
    }

    @Test
    void anotherDriverCannotReadOrMarkPrivateNotification() throws Exception {
        mvc.perform(get("/api/v1/me/notifications").with(authentication(driverA())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(patch("/api/v1/me/notifications/{notificationId}/read", notificationB).with(authentication(driverA())))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT status FROM notifications WHERE id=?", String.class, notificationB)).isEqualTo("UNREAD");
        assertThat(jdbc.queryForObject("SELECT read_at IS NULL FROM notifications WHERE id=?", Boolean.class, notificationB)).isTrue();
    }

    @Test
    void driverCannotLinkOwnedSessionToDifferentLot() throws Exception {
        var body = mapper.writeValueAsString(Map.of("lotId", lotB, "sessionId", sessionA,
                "subject", "Synthetic wrong lot", "message", "Synthetic ticket data"));
        mvc.perform(post("/api/v1/me/tickets").with(authentication(driverA())).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM support_tickets WHERE user_id=? AND lot_id=?", Long.class, driverA, lotB)).isZero();
    }

    @Test
    void ticketRejectsAnotherUsersSessionAndAcceptsOwnSessionAtCorrectLot() throws Exception {
        var foreign = mapper.writeValueAsString(Map.of("lotId", lotB, "sessionId", sessionB,
                "subject", "Synthetic foreign session", "message", "Synthetic ticket data"));
        mvc.perform(post("/api/v1/me/tickets").with(authentication(driverA())).contentType(MediaType.APPLICATION_JSON).content(foreign))
                .andExpect(status().isNotFound());
        var own = mapper.writeValueAsString(Map.of("lotId", lotA, "sessionId", sessionA,
                "subject", "Synthetic own session", "message", "Synthetic ticket data"));
        mvc.perform(post("/api/v1/me/tickets").with(authentication(driverA())).contentType(MediaType.APPLICATION_JSON).content(own))
                .andExpect(status().isOk()).andExpect(jsonPath("$.subject").value("Synthetic own session"));
    }

    @Test
    void corruptedBillLinkDoesNotExposeOtherLotRoom() throws Exception {
        mvc.perform(get("/api/v1/partner/lots/{lotId}/residents", lotA).with(authentication(ownerA())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get("/api/v1/partner/lots/{lotId}/residents", lotB).with(authentication(ownerB())))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].roomCode").value("UNIT-B-PRIVATE"));
    }

    @Test
    void residentFeeMutationRejectsForeignAndMislinkedBillsWithoutMutation() throws Exception {
        var url = "/api/v1/partner/lots/{lotId}/residents/billing/{billingItemId}/collect";
        mvc.perform(post(url, lotA, billB).with(authentication(ownerA()))).andExpect(status().isNotFound());
        mvc.perform(post(url, lotA, mislinkedBill).with(authentication(ownerA()))).andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT status FROM resident_billing_items WHERE id=?", String.class, billB)).isEqualTo("OPEN");
        assertThat(jdbc.queryForObject("SELECT status FROM resident_billing_items WHERE id=?", String.class, mislinkedBill)).isEqualTo("OPEN");
    }

    @Test
    void systemOnlyTicketMayOmitLotWhileStillCheckingSessionOwner() throws Exception {
        var request = mapper.writeValueAsString(Map.of("sessionId", sessionA,
                "subject", "Synthetic system request", "message", "Synthetic support data"));
        mvc.perform(post("/api/v1/me/tickets").with(authentication(driverA())).contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isOk()).andExpect(jsonPath("$.subject").value("Synthetic system request"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM support_tickets WHERE user_id=? AND lot_id IS NULL AND session_id=?", Long.class, driverA, sessionA)).isEqualTo(1);
    }

    @Test
    void correctlyLinkedResidentBillCanStillBeCollectedByItsLotOwner() throws Exception {
        mvc.perform(post("/api/v1/partner/lots/{lotId}/residents/billing/{billingItemId}/collect", lotB, billB)
                .with(authentication(ownerB())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PAID"));
        assertThat(jdbc.queryForObject("SELECT status FROM resident_billing_items WHERE id=?", String.class, billB)).isEqualTo("PAID");
        assertThat(jdbc.queryForObject("SELECT status FROM resident_billing_items WHERE id=?", String.class, mislinkedBill)).isEqualTo("OPEN");
    }

    @Test
    void accountantCannotReadSecuritySessions() throws Exception {
        var acc = actor(accountant, PortalType.CONTROL, RoleName.SYS_ACCOUNTANT, null);
        mvc.perform(get("/api/v1/super-admin/security/sessions").with(authentication(acc))).andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/super-admin/security/sessions").with(authentication(ownerA()))).andExpect(status().isForbidden());
    }
}

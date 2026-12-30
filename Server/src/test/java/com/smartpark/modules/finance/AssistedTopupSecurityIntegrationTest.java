package com.smartpark.modules.finance;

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
import org.springframework.test.web.servlet.ResultActions;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** BE-03 / BE-09: real PostgreSQL, service tenant guard, and financial replay invariants. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AssistedTopupSecurityIntegrationTest {
    private static EmbeddedPostgres postgres;
    private static final UUID LOT_A = UUID.fromString("12345678-0000-4000-8000-000000000001");
    private static final UUID LOT_B = UUID.fromString("12345678-0000-4000-8000-000000000002");
    private final UUID ownerA = UUID.randomUUID();
    private final UUID ownerB = UUID.randomUUID();
    private final UUID driverA = UUID.randomUUID();
    private final UUID driverB = UUID.randomUUID();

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
        user(ownerA, "SP-T-OWNER-A");
        user(ownerB, "SP-T-OWNER-B");
        user(driverA, "SP-T-DRIVER-A");
        user(driverB, "SP-T-DRIVER-B");
        jdbc.update("""
                INSERT INTO lots (id, name, address, latitude, longitude, lot_type, operating_mode, ui_preset, status)
                VALUES (?, 'Test A', 'Test address A', 21.0, 105.0, 'COMMERCIAL', 'MANUAL', 'STANDARD', 'ACTIVE'),
                       (?, 'Test B', 'Test address B', 21.0, 105.0, 'COMMERCIAL', 'MANUAL', 'STANDARD', 'ACTIVE')
                """, LOT_A, LOT_B);
        jdbc.update("""
                INSERT INTO user_roles (user_id, lot_id, role, status)
                VALUES (?, ?, 'OWNER', 'ACTIVE'), (?, ?, 'OWNER', 'ACTIVE'),
                       (?, NULL, 'DRIVER', 'ACTIVE'), (?, NULL, 'DRIVER', 'ACTIVE')
                """, ownerA, LOT_A, ownerB, LOT_B, driverA, driverB);
        jdbc.update("INSERT INTO wallets (user_id, main_balance) VALUES (?, 100000), (?, 100000)", driverA, driverB);
    }

    private void user(UUID id, String smartId) {
        jdbc.update("""
                INSERT INTO users (id, smart_id, phone, full_name, password_hash, status)
                VALUES (?, ?, ?, 'Synthetic test user', 'not-a-login-hash', 'ACTIVE')
                """, id, smartId, smartId);
    }

    private UsernamePasswordAuthenticationToken principal(UUID id, PortalType portal, RoleName role, UUID lotId) {
        var p = new SmartParkPrincipal(id, "SYNTHETIC", portal, UUID.randomUUID(),
                List.of(new SmartParkPrincipal.RoleGrant(role, lotId)));
        return new UsernamePasswordAuthenticationToken(p, null,
                List.of(new SimpleGrantedAuthority("ROLE_" + role.name())));
    }

    private ResultActions topup(UsernamePasswordAuthenticationToken actor, UUID lot, String key,
                                String recipient, long amount) throws Exception {
        return mvc.perform(post("/api/v1/partner/lots/{lotId}/finance/assisted-topup", lot)
                .with(authentication(actor))
                .header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(Map.of("recipientSmartId", recipient, "amount", amount))));
    }

    private long balance(UUID driver) {
        return jdbc.queryForObject("SELECT main_balance FROM wallets WHERE user_id = ?", Long.class, driver);
    }

    private long ledgerCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM wallet_transactions", Long.class);
    }

    @Test
    void changedAmountRequiresConflictWithoutAnotherCredit() throws Exception {
        var owner = principal(ownerA, PortalType.PARTNER, RoleName.OWNER, LOT_A);
        topup(owner, LOT_A, "same-amount-key", "SP-T-DRIVER-A", 20000)
                .andExpect(status().isOk());
        topup(owner, LOT_A, "same-amount-key", "SP-T-DRIVER-A", 30000)
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_CONFLICT"));
        assertThat(balance(driverA)).isEqualTo(120000);
        assertThat(ledgerCount()).isEqualTo(1);
    }

    @Test
    void changedRecipientRequiresConflictWithoutDisclosingOriginalReceipt() throws Exception {
        var owner = principal(ownerA, PortalType.PARTNER, RoleName.OWNER, LOT_A);
        topup(owner, LOT_A, "same-recipient-key", "SP-T-DRIVER-A", 20000)
                .andExpect(status().isOk());
        topup(owner, LOT_A, "same-recipient-key", "SP-T-DRIVER-B", 20000)
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_CONFLICT"));
        assertThat(balance(driverA)).isEqualTo(120000);
        assertThat(balance(driverB)).isEqualTo(100000);
        assertThat(ledgerCount()).isEqualTo(1);
    }

    @Test
    void differentLotsWithSameUuidPrefixHaveIndependentKeys() throws Exception {
        var a = principal(ownerA, PortalType.PARTNER, RoleName.OWNER, LOT_A);
        var b = principal(ownerB, PortalType.PARTNER, RoleName.OWNER, LOT_B);
        topup(a, LOT_A, "same-client-key", "SP-T-DRIVER-A", 20000)
                .andExpect(status().isOk());
        topup(b, LOT_B, "same-client-key", "SP-T-DRIVER-B", 20000)
                .andExpect(status().isOk()).andExpect(jsonPath("$.idempotentReplay").value(false));
        assertThat(balance(driverA)).isEqualTo(120000);
        assertThat(balance(driverB)).isEqualTo(120000);
        assertThat(ledgerCount()).isEqualTo(2);
    }

    @Test
    void maximumAcceptedHeaderKeyFitsPaymentAndLedgerWithoutTruncation() throws Exception {
        var owner = principal(ownerA, PortalType.PARTNER, RoleName.OWNER, LOT_A);
        String key = "a".repeat(80);
        topup(owner, LOT_A, key, "SP-T-DRIVER-A", 20000)
                .andExpect(status().isOk());
        topup(owner, LOT_A, key, "SP-T-DRIVER-A", 20000)
                .andExpect(status().isOk()).andExpect(jsonPath("$.idempotentReplay").value(true));
        assertThat(balance(driverA)).isEqualTo(120000);
        assertThat(ledgerCount()).isEqualTo(1);
    }

    @Test
    void replayReturnsOriginalReceiptBalanceAfterAnotherTopup() throws Exception {
        var owner = principal(ownerA, PortalType.PARTNER, RoleName.OWNER, LOT_A);
        topup(owner, LOT_A, "original", "SP-T-DRIVER-A", 20000)
                .andExpect(status().isOk()).andExpect(jsonPath("$.newMainBalance").value(120000));
        topup(owner, LOT_A, "later", "SP-T-DRIVER-A", 30000)
                .andExpect(status().isOk()).andExpect(jsonPath("$.newMainBalance").value(150000));
        topup(owner, LOT_A, "original", "SP-T-DRIVER-A", 20000)
                .andExpect(status().isOk()).andExpect(jsonPath("$.newMainBalance").value(120000))
                .andExpect(jsonPath("$.idempotentReplay").value(true));
        assertThat(balance(driverA)).isEqualTo(150000);
        assertThat(ledgerCount()).isEqualTo(2);
    }

    @Test
    void legacyPaymentKeyRemainsReplayableWithoutAnotherCredit() throws Exception {
        UUID shift = UUID.randomUUID();
        UUID order = UUID.randomUUID();
        UUID payment = UUID.randomUUID();
        String legacy = "ASSISTED:12345678:legacy-key";
        jdbc.update("INSERT INTO shifts (id, lot_id, guard_id, opening_cash, status) VALUES (?, ?, ?, 0, 'OPEN')", shift, LOT_A, ownerA);
        jdbc.update("""
                INSERT INTO topup_orders (id, code, target_user_id, payer_user_id, service_type, provider, amount, status, expires_at, paid_at)
                VALUES (?, 'LEGACY-TEST', ?, ?, 'ASSISTED_TOPUP', 'CASH', 20000, 'SUCCESS', now() + interval '15 minutes', now())
                """, order, driverA, ownerA);
        jdbc.update("""
                INSERT INTO payments (id, lot_id, user_id, shift_id, topup_order_id, purpose, amount, provider, auth_method, status, idempotency_key, paid_at)
                VALUES (?, ?, ?, ?, ?, 'ASSISTED_TOPUP', 20000, 'CASH', 'CASH', 'PAID', ?, now())
                """, payment, LOT_A, driverA, shift, order, legacy);
        jdbc.update("UPDATE wallets SET main_balance = 120000 WHERE user_id = ?", driverA);
        jdbc.update("""
                INSERT INTO wallet_transactions (wallet_id, payment_id, topup_order_id, balance_type, type, delta, balance_after, entry_key)
                SELECT id, ?, ?, 'MAIN', 'TOPUP', 20000, 120000, ? FROM wallets WHERE user_id = ?
                """, payment, order, "LEDGER:" + legacy, driverA);
        var owner = principal(ownerA, PortalType.PARTNER, RoleName.OWNER, LOT_A);
        topup(owner, LOT_A, "legacy-key", "SP-T-DRIVER-A", 20000)
                .andExpect(status().isOk()).andExpect(jsonPath("$.paymentId").value(payment.toString()))
                .andExpect(jsonPath("$.idempotentReplay").value(true));
        assertThat(balance(driverA)).isEqualTo(120000);
        assertThat(ledgerCount()).isEqualTo(1);
    }

    @Test
    void wrongLotAndWrongPortalCannotCreditWallet() throws Exception {
        var owner = principal(ownerA, PortalType.PARTNER, RoleName.OWNER, LOT_A);
        var driver = principal(driverA, PortalType.GO, RoleName.DRIVER, null);
        topup(owner, LOT_B, "outside-lot", "SP-T-DRIVER-A", 20000)
                .andExpect(status().isForbidden());
        topup(driver, LOT_A, "outside-portal", "SP-T-DRIVER-A", 20000)
                .andExpect(status().isForbidden());
        assertThat(balance(driverA)).isEqualTo(100000);
        assertThat(ledgerCount()).isZero();
    }

    @Test
    void concurrentIdenticalRetriesCreditOnlyOnce() throws Exception {
        var owner = principal(ownerA, PortalType.PARTNER, RoleName.OWNER, LOT_A);
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> { start.await(); return topup(owner, LOT_A, "race-key", "SP-T-DRIVER-A", 20000)
                    .andReturn().getResponse(); });
            var second = pool.submit(() -> { start.await(); return topup(owner, LOT_A, "race-key", "SP-T-DRIVER-A", 20000)
                    .andReturn().getResponse(); });
            start.countDown();
            var resultA = first.get(30, TimeUnit.SECONDS);
            var resultB = second.get(30, TimeUnit.SECONDS);
            assertThat(resultA.getStatus()).isEqualTo(200);
            assertThat(resultB.getStatus()).isEqualTo(200);
            var bodyA = mapper.readTree(resultA.getContentAsString());
            var bodyB = mapper.readTree(resultB.getContentAsString());
            assertThat(bodyA.path("paymentId").asText()).isNotBlank().isEqualTo(bodyB.path("paymentId").asText());
            assertThat(bodyA.path("idempotentReplay").asBoolean()).isNotEqualTo(bodyB.path("idempotentReplay").asBoolean());
        }
        assertThat(balance(driverA)).isEqualTo(120000);
        assertThat(ledgerCount()).isEqualTo(1);
    }
}

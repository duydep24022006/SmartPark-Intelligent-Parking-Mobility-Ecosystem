package com.smartpark.modules.residential;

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
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** SRS BR31-05 / BE-09: replay of a resident bill must not depend on which wallet balance was debited. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class GoResidentPaymentSecurityIntegrationTest {
    private static EmbeddedPostgres postgres;
    private final UUID driverA = UUID.randomUUID();
    private final UUID driverB = UUID.randomUUID();
    private final UUID lot = UUID.randomUUID();
    private final UUID bill = UUID.randomUUID();

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;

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
        jdbc.update("""
                INSERT INTO users (id, smart_id, phone, full_name, password_hash, status)
                VALUES (?, 'SP-R-DRV-A', '0900000001', 'Synthetic driver A', 'not-a-login-hash', 'ACTIVE'),
                       (?, 'SP-R-DRV-B', '0900000002', 'Synthetic driver B', 'not-a-login-hash', 'ACTIVE')
                """, driverA, driverB);
        jdbc.update("INSERT INTO user_roles (user_id, role, status) VALUES (?, 'DRIVER', 'ACTIVE'), (?, 'DRIVER', 'ACTIVE')", driverA, driverB);
        jdbc.update("INSERT INTO wallets (user_id, main_balance, bonus_balance) VALUES (?, 100000, 60000), (?, 100000, 0)", driverA, driverB);
        jdbc.update("""
                INSERT INTO lots (id, name, address, latitude, longitude, status)
                VALUES (?, 'Test residential lot', 'Synthetic address', 21.0, 105.0, 'ACTIVE')
                """, lot);
        UUID plan = UUID.randomUUID();
        UUID vehicle = UUID.randomUUID();
        UUID pass = UUID.randomUUID();
        jdbc.update("INSERT INTO vehicles (id, owner_user_id, plate_normalized, vehicle_type) VALUES (?, ?, '29TEST001', 'MOTORBIKE')", vehicle, driverA);
        jdbc.update("INSERT INTO pass_plans (id, lot_id, name, vehicle_type, price, valid_days, active) VALUES (?, ?, 'Test plan', 'MOTORBIKE', 30000, 30, TRUE)", plan, lot);
        jdbc.update("""
                INSERT INTO monthly_passes (id, plan_id, user_id, vehicle_id, lot_id, valid_from, valid_until, status)
                VALUES (?, ?, ?, ?, ?, now(), now() + interval '30 days', 'ACTIVE')
                """, pass, plan, driverA, vehicle, lot);
        jdbc.update("""
                INSERT INTO resident_billing_items (id, lot_id, monthly_pass_id, period_start, period_end, amount_vnd, status)
                VALUES (?, ?, ?, '2026-12-01', '2026-12-31', 30000, 'OPEN')
                """, bill, lot, pass);
    }

    private ResultActions pay(UUID userId, String key) throws Exception {
        return mvc.perform(post("/api/v1/me/residential/bills/{billId}/pay", bill)
                .with(authentication(driver(userId))).header("Idempotency-Key", key));
    }

    private UsernamePasswordAuthenticationToken driver(UUID userId) {
        var principal = new SmartParkPrincipal(userId, "SYNTHETIC", PortalType.GO, UUID.randomUUID(),
                List.of(new SmartParkPrincipal.RoleGrant(RoleName.DRIVER, null)));
        return new UsernamePasswordAuthenticationToken(principal, null,
                List.of(new SimpleGrantedAuthority("ROLE_DRIVER")));
    }

    @Test
    void bonusOnlyPaymentReplayUsesSameReceiptWithoutDoubleDebit() throws Exception {
        pay(driverA, "bill-bonus").andExpect(status().isOk()).andExpect(jsonPath("$.bills[0].status").value("PAID"));
        pay(driverA, "bill-bonus").andExpect(status().isOk()).andExpect(jsonPath("$.bills[0].status").value("PAID"));
        assertThat(jdbc.queryForObject("SELECT bonus_balance FROM wallets WHERE user_id = ?", Long.class, driverA)).isEqualTo(30000);
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE user_id = ?", Long.class, driverA)).isEqualTo(100000);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM wallet_transactions", Long.class)).isEqualTo(1);
        pay(driverA, "different-key").andExpect(status().isConflict());
        pay(driverA, "bill-bonus-bonus").andExpect(status().isConflict());
    }

    @Test
    void anotherDriverCannotPayOrReplayBill() throws Exception {
        pay(driverB, "bill-bonus").andExpect(status().isNotFound());
        pay(driverA, "bill-bonus").andExpect(status().isOk());
        pay(driverB, "bill-bonus").andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE user_id = ?", Long.class, driverB)).isEqualTo(100000);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM wallet_transactions", Long.class)).isEqualTo(1);
    }

    @Test
    void distinct64CharKeysSharingPrefixDoNotReplayOneAnother() throws Exception {
        String prefix = "a".repeat(63);
        String original = prefix + "1";
        pay(driverA, original).andExpect(status().isOk());
        pay(driverA, original).andExpect(status().isOk()).andExpect(jsonPath("$.bills[0].status").value("PAID"));
        pay(driverA, prefix + "2").andExpect(status().isConflict());
        assertBonusOnlyDebit();
    }

    @Test
    void punctuationIsOpaqueRatherThanFiltered() throws Exception {
        pay(driverA, "opaque+key").andExpect(status().isOk());
        pay(driverA, "opaque+key").andExpect(status().isOk());
        pay(driverA, "opaquekey").andExpect(status().isConflict());
        assertBonusOnlyDebit();
    }

    @Test
    void moreThan64CharactersRejectedBeforeAnyDebit() throws Exception {
        pay(driverA, "a".repeat(65)).andExpect(status().isUnprocessableEntity());
        assertThat(jdbc.queryForObject("SELECT status FROM resident_billing_items WHERE id = ?", String.class, bill)).isEqualTo("OPEN");
        assertThat(jdbc.queryForObject("SELECT bonus_balance FROM wallets WHERE user_id = ?", Long.class, driverA)).isEqualTo(60000);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM wallet_transactions", Long.class)).isZero();
    }

    @Test
    void legacyCanonicalKeyWithoutRawProofFailsClosed() throws Exception {
        seedLegacy("legacy-safe", driverA, 30000);
        pay(driverA, "legacy-safe").andExpect(status().isConflict());
        mvc.perform(get("/api/v1/me/residential").with(authentication(driver(driverA))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.bills[0].status").value("PAID"));
        pay(driverA, "another-key").andExpect(status().isConflict());
        assertBonusOnlyDebit();
    }

    @Test
    void truncatedLegacyKeyCannotBeVerifiedEvenAtPrefixLength() throws Exception {
        String legacyPrefix = "z".repeat(36);
        seedLegacy(legacyPrefix, driverA, 30000);
        pay(driverA, legacyPrefix + "original").andExpect(status().isConflict());
        pay(driverA, legacyPrefix).andExpect(status().isConflict());
        mvc.perform(get("/api/v1/me/residential").with(authentication(driver(driverA))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.bills[0].status").value("PAID"));
        assertBonusOnlyDebit();
    }

    @Test
    void legacyFilteredShortAliasCannotBeVerified() throws Exception {
        seedLegacy("legacysafe", driverA, 30000);
        pay(driverA, "legacy+safe").andExpect(status().isConflict());
        // A different raw key may normalize to this same canonical stored key.
        pay(driverA, "legacysafe").andExpect(status().isConflict());
        assertBonusOnlyDebit();
    }

    @Test
    void legacyLedgerForWrongAmountCannotProveIntent() throws Exception {
        seedLegacy("legacy-safe", driverA, 20000);
        pay(driverA, "legacy-safe").andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT bonus_balance FROM wallets WHERE user_id = ?", Long.class, driverA)).isEqualTo(40000);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM wallet_transactions", Long.class)).isEqualTo(1);
    }

    @Test
    void legacyLedgerForAnotherWalletCannotProveIntent() throws Exception {
        seedLegacy("legacy-safe", driverB, 30000);
        pay(driverA, "legacy-safe").andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT bonus_balance FROM wallets WHERE user_id = ?", Long.class, driverA)).isEqualTo(60000);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM wallet_transactions", Long.class)).isEqualTo(1);
    }

    @Test
    void mixedBalanceExactRetryKeepsBothOriginalLedgerRows() throws Exception {
        jdbc.update("UPDATE wallets SET bonus_balance = 10000 WHERE user_id = ?", driverA);
        pay(driverA, "mixed+key").andExpect(status().isOk());
        pay(driverA, "mixed+key").andExpect(status().isOk());
        pay(driverA, "mixedkey").andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE user_id = ?", Long.class, driverA)).isEqualTo(80000);
        assertThat(jdbc.queryForObject("SELECT bonus_balance FROM wallets WHERE user_id = ?", Long.class, driverA)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM wallet_transactions", Long.class)).isEqualTo(2);
    }

    @Test
    void concurrentIdenticalOpaqueRetriesDebitOnlyOnce() throws Exception {
        String key = "opaque+key-" + "x".repeat(53);
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Integer> request = () -> {
                ready.countDown();
                if (!start.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("start timeout");
                return pay(driverA, key).andReturn().getResponse().getStatus();
            };
            var first = pool.submit(request);
            var second = pool.submit(request);
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            assertThat(first.get(30, TimeUnit.SECONDS)).isEqualTo(200);
            assertThat(second.get(30, TimeUnit.SECONDS)).isEqualTo(200);
        }
        assertBonusOnlyDebit();
    }

    private void assertBonusOnlyDebit() {
        assertThat(jdbc.queryForObject("SELECT bonus_balance FROM wallets WHERE user_id = ?", Long.class, driverA)).isEqualTo(30000);
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE user_id = ?", Long.class, driverA)).isEqualTo(100000);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM wallet_transactions", Long.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT status FROM resident_billing_items WHERE id = ?", String.class, bill)).isEqualTo("PAID");
    }

    private void seedLegacy(String key, UUID walletOwner, long debit) {
        // Synthetic historical records, with no original raw-key hash.
        jdbc.update("UPDATE wallets SET bonus_balance = ? WHERE user_id = ?", 60000 - debit, walletOwner);
        jdbc.update("""
                INSERT INTO wallet_transactions (wallet_id, balance_type, type, delta, balance_after, entry_key)
                SELECT id, 'BONUS', 'RESIDENT_BILL_PAY', ?, ?, ? FROM wallets WHERE user_id = ?
                """, -debit, 60000 - debit, "go-resbill-" + bill + "-" + key + "-bonus", walletOwner);
        jdbc.update("UPDATE resident_billing_items SET status = 'PAID' WHERE id = ?", bill);
    }
}

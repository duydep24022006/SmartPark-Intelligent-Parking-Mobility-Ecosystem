package com.smartpark.modules.wallet;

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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class VnpayIntegrationTest {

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
        registry.add("smartpark.vnpay.secret", () -> SECRET);
        registry.add("smartpark.vnpay.merchant", () -> "TEST0001");
        registry.add("smartpark.vnpay.return-url", () -> "https://example.invalid/return");
        registry.add("smartpark.seed.enabled", () -> "false");
    }

    @BeforeEach
    void seedFixture() {
        jdbcTemplate.execute("""
                TRUNCATE TABLE payment_webhooks, payment_channel_configs, topup_packages, idempotency_records, ticket_messages, support_tickets, notifications, loyalty_accounts, promotions,
                               resident_billing_items, monthly_passes, pass_plans, resident_unit_memberships,
                               resident_profiles, residential_units,
                               smartpass_qr_tokens, capacity_holds, reservations, parking_sessions,
                               wallet_transactions, wallets, vehicles, tariffs, gates, lot_capacities,
                               lot_capabilities, lots, audit_logs, auth_sessions, user_roles, users
                RESTART IDENTITY CASCADE
                """);

        String hash = passwordEncoder.encode(PASSWORD);
        driverAId = UUID.randomUUID();
        driverBId = UUID.randomUUID();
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
        jdbcTemplate.update("insert into payment_channel_configs(provider,display_name,config_encrypted) values ('VNPAY','Sandbox',?)", new byte[]{1});
        jdbcTemplate.update("insert into topup_packages(id,amount,bonus_amount) values (?,100000,5000)", pack);
    }

    private static final String SECRET = UUID.randomUUID().toString();
    private static final String PASSWORD = UUID.randomUUID() + "A!7";
    private static final String BASE = "/api/v1/me/wallet/topups";
    private static final String PUBLIC = "/api/v1/public/vnpay/";
    private final UUID pack = UUID.randomUUID();
    private String auth;

    private JsonNode json(ResultActions result) throws Exception {
        return objectMapper.readTree(result.andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private String login(String driver) throws Exception {
        return "Bearer " + json(mockMvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of("portal","GO","identifier","driver."+driver+"@smartpark.local",
                        "password",PASSWORD,"deviceLabel","JUnit"))))).get("accessToken").asText();
    }

    private ResultActions create(UUID key, UUID id) throws Exception {
        return mockMvc.perform(post(BASE+"/orders").header(HttpHeaders.AUTHORIZATION,auth)
                .header("Idempotency-Key",key).contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of("provider","VNPAY","packageId",id))));
    }

    private String state(UUID id) throws Exception {
        return json(mockMvc.perform(get(BASE+"/orders/"+id).header(HttpHeaders.AUTHORIZATION,auth))).get("status").asText();
    }

    private String sign(String data) throws Exception {
        var mac = javax.crypto.Mac.getInstance("HmacSHA512");
        mac.init(new javax.crypto.spec.SecretKeySpec(SECRET.getBytes(),"HmacSHA512"));
        return java.util.HexFormat.of().formatHex(mac.doFinal(data.getBytes()));
    }

    private String callback(UUID id, String route, String code, String extra) throws Exception {
        var fields = new java.util.TreeMap<String,String>();
        fields.put("vnp_TxnRef",jdbcTemplate.queryForObject("select code from topup_orders where id=?",String.class,id));
        fields.put("vnp_Amount","10000000");
        fields.put("vnp_TmnCode","TEST0001");
        fields.put("vnp_ResponseCode",code);
        fields.put("vnp_TransactionStatus",code.equals("00")?"00":"02");
        fields.put("vnp_TransactionNo","12345678");
        if (extra.contains("=")) fields.put(extra.split("=")[0],extra.split("=")[1]);
        var request = get(PUBLIC+route);
        fields.forEach((k,v)->request.param(k,v));
        var hash = sign(String.join("&",fields.entrySet().stream().map(Object::toString).toList()));
        return json(mockMvc.perform(request.param("vnp_SecureHash",extra.equals("fake")?"0".repeat(128):hash))).get("RspCode").asText();
    }

    @Test
    void verifiedOnlyOnce() throws Exception {
        auth=login("a");
        assertThat(json(mockMvc.perform(get(BASE+"/catalog").header(HttpHeaders.AUTHORIZATION,auth)))
                .at("/packages/0/bonusAmount").asLong()).isEqualTo(5000);
        UUID key=UUID.randomUUID();
        var order=json(create(key,pack));
        var parts=order.get("checkoutUrl").asText().split("[?]")[1].split("&vnp_SecureHash=");
        assertThat(sign(parts[0]).equals(parts[1])).isTrue();
        UUID id=UUID.fromString(order.get("orderId").asText());
        assertThat(json(create(key,pack)).get("orderId")).isEqualTo(order.get("orderId"));
        create(key,UUID.randomUUID()).andExpect(status().isConflict());
        mockMvc.perform(get(BASE+"/orders/"+id)).andExpect(status().isUnauthorized());
        mockMvc.perform(get(BASE+"/orders/"+id).header(HttpHeaders.AUTHORIZATION,login("b"))).andExpect(status().isNotFound());
        assertThat(callback(id,"return","00","")).isEqualTo("00");
        for(String bad : java.util.List.of("fake","vnp_TmnCode=OTHER123","vnp_Amount=1","vnp_CurrCode=USD","vnp_TxnRef=unknown")) {
            assertThat(callback(id,"ipn","00",bad)).isNotEqualTo("00");
        }
        assertThat(state(id)).isEqualTo("PENDING");
        assertThat(countEntries()).isZero();
        try(var pool=Executors.newFixedThreadPool(2)) {
            var barrier=new CyclicBarrier(2);
            Callable<String> ipn=()->{barrier.await(5,TimeUnit.SECONDS); return callback(id,"ipn","00","");};
            var first=pool.submit(ipn);
            var second=pool.submit(ipn);
            assertThat(java.util.List.of(first.get(),second.get())).containsExactlyInAnyOrder("00","02");
        }
        assertThat(state(id)).isEqualTo("SUCCESS");
        assertThat(callback(id,"ipn","00","")).isEqualTo("02");
        UUID other=UUID.fromString(json(create(UUID.randomUUID(),pack)).get("orderId").asText());
        assertThat(callback(other,"ipn","00","")).isNotEqualTo("00");
        assertThat(countEntries()).isEqualTo(2);
        assertThat(jdbcTemplate.queryForObject("select main_balance=150000 and bonus_balance=5000 from wallets where user_id=?",Boolean.class,driverAId)).isTrue();
    }

    private int countEntries() {
        return jdbcTemplate.queryForObject("select count(*) from wallet_transactions",Integer.class);
    }

    @Test
    void failuresNeverCredit() throws Exception {
        auth=login("a");
        for(var code:java.util.List.of("24","11","99","00")) {
            UUID id=UUID.fromString(json(create(UUID.randomUUID(),pack)).get("orderId").asText());
            if(code.equals("00")) {
                jdbcTemplate.update("update topup_orders set expires_at=now() where id=?",id);
                assertThat(state(id)).isEqualTo("EXPIRED");
            }
            callback(id,"ipn",code,"");
            assertThat(state(id)).isEqualTo(switch(code) {
                case "24" -> "CANCELLED";
                case "11" -> "EXPIRED";
                case "00" -> "DISPUTED";
                default -> "FAILED";
            });
        }
        jdbcTemplate.update("update payment_channel_configs set enabled=false");
        create(UUID.randomUUID(),pack).andExpect(status().isServiceUnavailable());
        assertThat(countEntries()).isZero();
    }

    @Test
    void concurrentCreationAndOwnerBinding() throws Exception {
        auth=login("a");
        UUID key=UUID.randomUUID();
        UUID id;
        try(var pool=Executors.newFixedThreadPool(2)) {
            var barrier=new CyclicBarrier(2);
            Callable<UUID> submit=()->{
                barrier.await(5,TimeUnit.SECONDS);
                return UUID.fromString(json(create(key,pack)).get("orderId").asText());
            };
            var first=pool.submit(submit);
            var second=pool.submit(submit);
            id=first.get();
            assertThat(second.get()).isEqualTo(id);
        }
        assertThat(jdbcTemplate.queryForObject("select count(*) from topup_orders",Integer.class)).isOne();
        jdbcTemplate.update("update topup_orders set target_user_id=?,payer_user_id=? where id=?",driverBId,driverBId,id);
        assertThat(callback(id,"ipn","00","")).isEqualTo("01");
        assertThat(countEntries()).isZero();
    }

    @Test
    void rollbackAfterLedgerConflict() throws Exception {
        auth=login("a");
        UUID id=UUID.fromString(json(create(UUID.randomUUID(),pack)).get("orderId").asText());
        jdbcTemplate.update("""
                insert into wallet_transactions(wallet_id,balance_type,type,delta,balance_after,entry_key)
                select id,'MAIN','TOPUP',1,50000,? from wallets where user_id=?
                ""","VNPAY:"+id+":MAIN",driverAId);
        assertThat(callback(id,"ipn","00","")).isEqualTo("99");
        assertThat(state(id)).isEqualTo("PENDING");
        assertThat(jdbcTemplate.queryForObject("select count(*) from payments",Integer.class)).isZero();
        assertThat(jdbcTemplate.queryForObject("select main_balance=50000 and bonus_balance=0 from wallets where user_id=?",Boolean.class,driverAId)).isTrue();
    }

    @Test
    void invalidStatusDoesNotCredit() throws Exception {
        auth=login("a");
        UUID id=UUID.fromString(json(create(UUID.randomUUID(),pack)).get("orderId").asText());
        assertThat(callback(id,"return","00","fake")).isEqualTo("97");

        callback(id,"ipn","00","vnp_TransactionStatus=02");
        assertThat(state(id)).isEqualTo("FAILED");
        assertThat(countEntries()).isZero();
    }

    @Test
    void channelClosureStopsSalesButHonorsIssuedCheckout() throws Exception {
        auth=login("a");
        UUID id=UUID.fromString(json(create(UUID.randomUUID(),pack)).get("orderId").asText());
        jdbcTemplate.update("update payment_channel_configs set enabled=false");
        create(UUID.randomUUID(),pack).andExpect(status().isServiceUnavailable());
        assertThat(json(mockMvc.perform(get(BASE+"/catalog").header(HttpHeaders.AUTHORIZATION,auth)))
                .get("channels").size()).isZero();
        assertThat(callback(id,"ipn","00","fake")).isEqualTo("97");
        assertThat(callback(id,"ipn","00","")).isEqualTo("00");
        assertThat(state(id)).isEqualTo("SUCCESS");
        assertThat(jdbcTemplate.queryForList("""
                select type from wallet_transactions where topup_order_id=? order by balance_type
                """,String.class,id)).containsExactly("TOPUP_BONUS","TOPUP");
        assertThat(jdbcTemplate.queryForObject("select count(*) from payments where topup_order_id=? and status='PAID'",Integer.class,id)).isOne();
        assertThat(jdbcTemplate.queryForObject("select count(*) from audit_logs where action='VNPAY_IPN'",Integer.class)).isOne();
        assertThat(jdbcTemplate.queryForObject("select count(*) from notifications where type='WALLET_TOPUP_COMPLETED'",Integer.class)).isOne();
        var response=mockMvc.perform(get(BASE+"/orders/"+id).header(HttpHeaders.AUTHORIZATION,auth))
                .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(response.getHeader("Cache-Control")).contains("no-store");
        assertThat(response.getContentAsString()).doesNotContain("vnp_SecureHash");
    }
}

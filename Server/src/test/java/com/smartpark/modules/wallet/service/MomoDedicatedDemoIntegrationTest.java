package com.smartpark.modules.wallet.service;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.PortalType;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.wallet.dto.request.MomoIpnRequest;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.http.MediaType;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.io.IOException;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.*;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** Isolated disposable PostgreSQL, synthetic authenticated principal, fake gateway only. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class MomoDedicatedDemoIntegrationTest {
    private static EmbeddedPostgres postgres;
    private static final String URL="https://test-payment.momo.vn/v2/gateway/pay?mock=1";
    @Autowired JdbcTemplate db;
    @Autowired MockMvc mockMvc;
    @Autowired ObjectMapper mapper;
    @Autowired MomoTopupService momo;
    @Autowired MomoSettlementService settlement;
    @Autowired TopupService legacy;
    @MockitoBean MomoSandbox gateway;
    @MockitoBean TenantAuthorizationService auth;
    private static final UUID USER=UUID.randomUUID();
    private static final String MARKER=UUID.randomUUID().toString().replace("-","").repeat(2);
    private static final String DATABASE="smartpark_momo_demo_fixture";
    private UUID user,neutral,momoOnly,vnpOnly;

    @BeforeAll static void start() throws Exception {
        postgres=EmbeddedPostgres.builder().setServerConfig("unix_socket_directories", "").start();
        try(var c=postgres.getPostgresDatabase().getConnection(); var q=c.createStatement()) {
            q.execute("create database smartpark_momo_demo_fixture");
        }
    }
    @AfterAll static void stop() throws IOException { if(postgres!=null) postgres.close(); }
    @DynamicPropertySource static void props(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",()->postgres.getJdbcUrl("postgres",DATABASE));
        r.add("spring.datasource.username",()->"postgres"); r.add("spring.datasource.password",()->"postgres");
        r.add("smartpark.vnpay.merchant",()->"TEST0001"); r.add("smartpark.vnpay.secret",UUID.randomUUID()::toString);
        r.add("smartpark.vnpay.return-url",()->"https://example.invalid/return"); r.add("smartpark.seed.enabled",()->false);
        r.add("smartpark.momo.sandbox.dedicated-demo.database",()->DATABASE);
        r.add("smartpark.momo.sandbox.dedicated-demo.marker",()->MARKER);
        r.add("smartpark.momo.sandbox.dedicated-demo.user-ids",USER::toString);
    }
    @BeforeEach void fixture() {
        db.execute("create table if not exists smartpark_momo_demo_guard(marker text not null)");
        db.execute("truncate smartpark_momo_demo_guard");
        db.update("insert into smartpark_momo_demo_guard values (?)",MARKER);
        db.execute("truncate table users, payment_channel_configs, topup_packages, idempotency_records, payment_webhooks restart identity cascade");
        user=USER; neutral=UUID.randomUUID(); momoOnly=UUID.randomUUID(); vnpOnly=UUID.randomUUID();
        db.update("insert into users(id,smart_id,email,phone,password_hash,full_name,status) values (?,'SP-LOCAL-TEST','momo-fixture@example.invalid','0000000000',?,'Synthetic fixture','ACTIVE')",user,UUID.randomUUID().toString());
        db.update("insert into wallets(user_id,main_balance,bonus_balance) values (?,50000,0)",user);
        db.update("insert into payment_channel_configs(provider,display_name,config_encrypted) values ('MOMO','MoMo mock',?),('VNPAY','VNPAY mock',?)",new byte[]{1},new byte[]{1});
        db.update("insert into topup_packages(id,amount,bonus_amount,provider) values (?,100000,5000,null),(?,1000,0,'MOMO'),(?,200000,0,'VNPAY')",neutral,momoOnly,vnpOnly);
        when(auth.requireGoUser()).thenReturn(new SmartParkPrincipal(user,"SP-LOCAL-TEST",PortalType.GO,UUID.randomUUID(),List.of()));
        when(gateway.enabled()).thenReturn(true); when(gateway.dedicatedDemo()).thenReturn(true); when(gateway.configurationFingerprint()).thenReturn("fixture-config");
        when(gateway.verified(any())).thenReturn(true);
        when(gateway.checkout(anyString(),anyLong())).thenAnswer(inv->{
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            assertThat(db.queryForObject("select count(*) from topup_orders where id=? and status='PENDING'",Long.class,UUID.fromString(inv.getArgument(0)))).isEqualTo(1L);
            return URL;
        });
    }
    private long balance() {return db.queryForObject("select main_balance from wallets where user_id=?",Long.class,user);}
    private long count(String table) {
        return switch(table) {
            case "orders" -> db.queryForObject("select count(*) from topup_orders",Long.class);
            case "payments" -> db.queryForObject("select count(*) from payments",Long.class);
            case "ledger" -> db.queryForObject("select count(*) from wallet_transactions",Long.class);
            default -> throw new IllegalArgumentException();
        };
    }
    private MomoIpnRequest result(UUID id,int result,long txn,long amount) {
        var j=JsonNodeFactory.instance; String code=id.toString();
        return new MomoIpnRequest("LOCAL_MOCK",code,code,j.numberNode(amount),"SmartPark Sandbox "+code,"momo_wallet",j.numberNode(txn),j.numberNode(result),"Mock","webApp",j.numberNode(123456789L),"","0".repeat(64));
    }
    @Test void dedicatedMarkerAndManifestGuardEveryStage() {
        assertThat(legacy.catalog().channels()).extracting(c->c.provider()).contains("MOMO");
        db.execute("truncate smartpark_momo_demo_guard");
        assertThat(legacy.catalog().channels()).extracting(c->c.provider()).doesNotContain("MOMO");
        assertThatThrownBy(()->momo.create("blocked",neutral)).isInstanceOf(ApiException.class);
        assertThat(count("orders")).isZero();
        db.update("insert into smartpark_momo_demo_guard values (?)",MARKER);
        var order=momo.create("allowed",neutral);
        assertThat(momo.create("allowed",neutral).orderId()).isEqualTo(order.orderId());
        var foreign=UUID.randomUUID();
        db.update("insert into users(id,smart_id,email,phone,password_hash,full_name) values (?,'SP-OTHER','other@example.invalid','0000000001','synthetic','Other')",foreign);
        assertThat(legacy.catalog().channels()).extracting(c->c.provider()).doesNotContain("MOMO");
        assertThatThrownBy(()->settlement.confirm(result(order.orderId(),0,1234,100000))).isInstanceOf(ApiException.class);
        assertThat(balance()).isEqualTo(50000); assertThat(count("payments")).isZero();
        db.update("delete from users where id=?",foreign);
        settlement.confirm(result(order.orderId(),0,1234,100000));
        settlement.confirm(result(order.orderId(),0,1234,100000));
        assertThat(balance()).isEqualTo(150000); assertThat(count("payments")).isEqualTo(1); assertThat(count("ledger")).isEqualTo(2);
    }
    @Test void boundedNewIntentsAndReplay() {
        UUID first=momo.create("first",neutral).orderId();
        for(int i=0;i<9;i++) momo.create("fixture"+i,neutral);
        assertThatThrownBy(()->momo.create("eleventh",neutral)).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(ErrorCode.RATE_LIMITED));
        assertThat(momo.create("first",neutral).orderId()).isEqualTo(first);
        assertThat(count("orders")).isEqualTo(10); assertThat(count("payments")).isZero();
    }
}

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
class MomoTopupIntegrationTest {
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
    private UUID user,neutral,momoOnly,vnpOnly;

    @BeforeAll static void start() throws IOException { postgres=EmbeddedPostgres.builder().setServerConfig("unix_socket_directories", "").start(); }
    @AfterAll static void stop() throws IOException { if(postgres!=null) postgres.close(); }
    @DynamicPropertySource static void props(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",()->postgres.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres"); r.add("spring.datasource.password",()->"postgres");
        r.add("smartpark.vnpay.merchant",()->"TEST0001"); r.add("smartpark.vnpay.secret",UUID.randomUUID()::toString);
        r.add("smartpark.vnpay.return-url",()->"https://example.invalid/return"); r.add("smartpark.seed.enabled",()->false);
    }
    @BeforeEach void fixture() {
        db.execute("truncate table users, payment_channel_configs, topup_packages, idempotency_records, payment_webhooks restart identity cascade");
        user=UUID.randomUUID(); neutral=UUID.randomUUID(); momoOnly=UUID.randomUUID(); vnpOnly=UUID.randomUUID();
        db.update("insert into users(id,smart_id,email,phone,password_hash,full_name,status) values (?,'SP-LOCAL-TEST','momo-fixture@example.invalid','0000000000',?,'Synthetic fixture','ACTIVE')",user,UUID.randomUUID().toString());
        db.update("insert into wallets(user_id,main_balance,bonus_balance) values (?,50000,0)",user);
        db.update("insert into payment_channel_configs(provider,display_name,config_encrypted) values ('MOMO','MoMo mock',?),('VNPAY','VNPAY mock',?)",new byte[]{1},new byte[]{1});
        db.update("insert into topup_packages(id,amount,bonus_amount,provider) values (?,100000,5000,null),(?,1000,0,'MOMO'),(?,200000,0,'VNPAY')",neutral,momoOnly,vnpOnly);
        when(auth.requireGoUser()).thenReturn(new SmartParkPrincipal(user,"SP-LOCAL-TEST",PortalType.GO,UUID.randomUUID(),List.of()));
        when(gateway.enabled()).thenReturn(true); when(gateway.configurationFingerprint()).thenReturn("fixture-config");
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
    @Test void catalogEligibilityAndDisabledChannel() {
        var catalog=legacy.catalog();
        assertThat(catalog.channels()).extracting(c->c.provider()).containsExactly("VNPAY","MOMO");
        assertThat(catalog.packages()).filteredOn(p->p.packageId().equals(neutral)).singleElement().satisfies(p->assertThat(p.eligibleProviders()).containsExactly("VNPAY","MOMO"));
        assertThat(catalog.packages()).filteredOn(p->p.packageId().equals(momoOnly)).singleElement().satisfies(p->assertThat(p.eligibleProviders()).containsExactly("MOMO"));
        assertThat(catalog.packages()).filteredOn(p->p.packageId().equals(vnpOnly)).singleElement().satisfies(p->assertThat(p.eligibleProviders()).containsExactly("VNPAY"));
        when(gateway.enabled()).thenReturn(false);
        assertThat(legacy.catalog().channels()).extracting(c->c.provider()).containsExactly("VNPAY");
        assertThatThrownBy(()->momo.create("disabled",neutral)).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(ErrorCode.DEPENDENCY_UNAVAILABLE));
        assertThat(count("orders")).isZero();
    }
    @Test void durableReservationRetryAndCrossProviderConflict() {
        var first=momo.create("same",neutral); var second=momo.create("same",neutral);
        assertThat(first.orderId()).isEqualTo(second.orderId()); assertThat(first.status()).isEqualTo("PENDING");
        assertThat(legacy.status(first.orderId()).provider()).isEqualTo("MOMO");
        assertThat(count("orders")).isEqualTo(1); assertThat(count("payments")).isZero(); assertThat(balance()).isEqualTo(50000);
        assertThatThrownBy(()->momo.create("same",momoOnly)).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(ErrorCode.IDEMPOTENCY_CONFLICT));
        assertThatThrownBy(()->legacy.create("same",neutral,"127.0.0.1")).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(ErrorCode.IDEMPOTENCY_CONFLICT));
        var old=legacy.create("legacy",neutral,"127.0.0.1"); assertThat(old.provider()).isEqualTo("VNPAY");
        assertThatThrownBy(()->momo.create("legacy",neutral)).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(ErrorCode.IDEMPOTENCY_CONFLICT));
        assertThatThrownBy(()->momo.create("wrong-package",vnpOnly)).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(ErrorCode.VALIDATION_ERROR));
        assertThat(count("orders")).isEqualTo(2);
    }
    @Test void timeoutRetainsPendingAndStableIntent() {
        doThrow(new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE)).doReturn(URL).when(gateway).checkout(anyString(),anyLong());
        assertThatThrownBy(()->momo.create("timeout",neutral)).isInstanceOf(ApiException.class);
        UUID id=db.queryForObject("select id from topup_orders",UUID.class);
        assertThat(momo.create("timeout",neutral).orderId()).isEqualTo(id);
        assertThat(balance()).isEqualTo(50000); assertThat(count("payments")).isZero();
    }
    @Test void finalResultExactlyOnceAndLateSuccessDisputed() {
        var first=momo.create("settle",neutral); settlement.confirm(result(first.orderId(),7000,0,100000));
        settlement.confirm(result(first.orderId(),9000,1234,100000));
        assertThat(legacy.status(first.orderId()).status()).isEqualTo("PENDING"); assertThat(balance()).isEqualTo(50000);
        var valid=result(first.orderId(),0,1234,100000); settlement.confirm(valid); settlement.confirm(valid);
        assertThat(legacy.status(first.orderId()).status()).isEqualTo("SUCCESS"); assertThat(balance()).isEqualTo(150000);
        assertThat(db.queryForObject("select bonus_balance from wallets where user_id=?",Long.class,user)).isEqualTo(5000);
        assertThat(count("payments")).isEqualTo(1); assertThat(count("ledger")).isEqualTo(2);
        var late=momo.create("late",neutral); db.update("update topup_orders set expires_at=now()-interval '1 second' where id=?",late.orderId());
        settlement.confirm(result(late.orderId(),0,4321,100000));
        assertThat(legacy.status(late.orderId()).status()).isEqualTo("DISPUTED"); assertThat(balance()).isEqualTo(150000);
        assertThat(count("payments")).isEqualTo(1);
    }
    @Test void concurrentSameKeyMakesOneReservationAndSettlement() throws Exception {
        try(var pool=Executors.newFixedThreadPool(2)) {
            var barrier=new CyclicBarrier(2);
            Callable<UUID> run=()->{barrier.await(5,TimeUnit.SECONDS);return momo.create("parallel",neutral).orderId();};
            var a=pool.submit(run);var b=pool.submit(run); UUID id=a.get(10,TimeUnit.SECONDS); assertThat(b.get(10,TimeUnit.SECONDS)).isEqualTo(id);
            var ipn=result(id,0,5678,100000);var ipnBarrier=new CyclicBarrier(2);
            Callable<Void> settle=()->{ipnBarrier.await(5,TimeUnit.SECONDS);settlement.confirm(ipn);return null;};
            var c=pool.submit(settle);var d=pool.submit(settle);c.get(10,TimeUnit.SECONDS);d.get(10,TimeUnit.SECONDS);
            assertThat(count("orders")).isEqualTo(1);assertThat(count("payments")).isEqualTo(1);assertThat(count("ledger")).isEqualTo(2);
            assertThat(balance()).isEqualTo(150000);
        }
    }
    @Test void concurrentDifferentProviderSameKeyCannotCreateTwoOrders() throws Exception {
        try(var pool=Executors.newFixedThreadPool(2)) {
            var barrier=new CyclicBarrier(2);
            Callable<String> a=()->{barrier.await(5,TimeUnit.SECONDS);try {return momo.create("shared",neutral).provider();}
                catch(ApiException e){return e.errorCode().name();}};
            Callable<String> b=()->{barrier.await(5,TimeUnit.SECONDS);try {return legacy.create("shared",neutral,"127.0.0.1").provider();}
                catch(ApiException e){return e.errorCode().name();}};
            var fa=pool.submit(a);var fb=pool.submit(b);var outputs=List.of(fa.get(10,TimeUnit.SECONDS),fb.get(10,TimeUnit.SECONDS));
            assertThat(outputs).contains("IDEMPOTENCY_CONFLICT");
            assertThat(outputs.stream().filter(x->x.equals("MOMO") || x.equals("VNPAY")).count()).isEqualTo(1);
            assertThat(count("orders")).isEqualTo(1);assertThat(count("payments")).isZero();assertThat(balance()).isEqualTo(50000);
        }
    }
    @Test void ordinaryLocalIpnRouteReturnsEmpty204AfterCommit() throws Exception {
        var order=momo.create("http-fixture",neutral);
        var fixture=result(order.orderId(),0,8765,100000);
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/v1/public/momo/ipn")
                .contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsBytes(fixture)))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNoContent())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().string(""));
        assertThat(legacy.status(order.orderId()).status()).isEqualTo("SUCCESS");
        assertThat(count("payments")).isEqualTo(1);
    }
    @Test void wrongAmountAndDuplicateProviderTransactionDoNotCreditSecondOrder() {
        var first=momo.create("first",neutral); var second=momo.create("second",neutral);
        assertThatThrownBy(()->settlement.confirm(result(first.orderId(),0,3456,100001))).isInstanceOf(ApiException.class);
        settlement.confirm(result(first.orderId(),0,3456,100000));
        assertThatThrownBy(()->settlement.confirm(result(second.orderId(),0,3456,100000))).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(legacy.status(second.orderId()).status()).isEqualTo("PENDING");assertThat(count("payments")).isEqualTo(1);assertThat(balance()).isEqualTo(150000);
    }
}

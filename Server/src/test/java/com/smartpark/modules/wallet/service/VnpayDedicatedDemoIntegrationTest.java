package com.smartpark.modules.wallet.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.net.URI;
import java.net.URLEncoder;
import java.util.*;
import java.util.concurrent.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;

/** Dedicated prod/staging-demo profile; disposable PG, synthetic login and signed local IPN only. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"prod","staging","staging-demo"})
class VnpayDedicatedDemoIntegrationTest {
    private static EmbeddedPostgres pg;
    private static final String DB="smartpark_vnpay_demo_fixture", ORIGIN="https://vnpay-demo.example.invalid";
    private static final UUID OWNER=UUID.randomUUID();
    private static final String MARKER=hex(), KEY=hex(), MERCHANT="TEST0001", SECRET=hex(), PASSWORD=UUID.randomUUID()+"A!7";
    private static String hex(){return UUID.randomUUID().toString().replace("-","")+UUID.randomUUID().toString().replace("-","");}
    private static final String BASE="/api/v1/me/wallet/topups", PUBLIC="/api/v1/public/vnpay/";
    @Autowired MockMvc mvc; @Autowired JdbcTemplate db; @Autowired ObjectMapper mapper; @Autowired PasswordEncoder encoder; @Autowired VnpaySandbox gateway;
    private UUID pkg; private String token;
    @BeforeAll static void start() throws Exception {
        pg=EmbeddedPostgres.builder().start();
        try(var c=pg.getPostgresDatabase().getConnection();var q=c.createStatement()){q.execute("create database "+DB);}
    }
    @AfterAll static void close() throws Exception {if(pg!=null)pg.close();}
    @DynamicPropertySource static void props(DynamicPropertyRegistry r){
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres",DB));r.add("spring.datasource.username",()->"postgres");r.add("spring.datasource.password",()->"postgres");
        r.add("SMARTPARK_STAGING_ACCESS_TOKEN",()->KEY);r.add("SMARTPARK_JWT_SECRET",VnpayDedicatedDemoIntegrationTest::hex);r.add("SMARTPARK_PIN_PEPPER",VnpayDedicatedDemoIntegrationTest::hex);r.add("SMARTPARK_TOTP_ENCRYPTION_KEY",VnpayDedicatedDemoIntegrationTest::hex);
        r.add("SMARTPARK_CORS_ALLOWED_ORIGINS",()->ORIGIN);r.add("smartpark.seed.enabled",()->false);r.add("SMARTPARK_BOOTSTRAP_ADMIN_ENABLED",()->false);r.add("SMARTPARK_EMAIL_OTP_ENABLED",()->false);r.add("smartpark.gate-evidence.enabled",()->false);
        r.add("smartpark.vnpay.sandbox.enabled",()->true);r.add("smartpark.vnpay.sandbox.checkout-url",()->"https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html");r.add("smartpark.vnpay.merchant",()->MERCHANT);r.add("smartpark.vnpay.secret",()->SECRET);r.add("smartpark.vnpay.return-url",()->ORIGIN+"/topup");
        r.add("smartpark.vnpay.sandbox.dedicated-demo.enabled",()->true);r.add("smartpark.vnpay.sandbox.dedicated-demo.origin",()->ORIGIN);
        r.add("smartpark.vnpay.sandbox.dedicated-demo.database",()->DB);r.add("smartpark.vnpay.sandbox.dedicated-demo.marker",()->MARKER);r.add("smartpark.vnpay.sandbox.dedicated-demo.user-ids",OWNER::toString);
    }
    @BeforeEach void seed() throws Exception {
        db.execute("create table if not exists public.smartpark_vnpay_demo_guard(marker text not null)");db.execute("truncate public.smartpark_vnpay_demo_guard");db.update("insert into public.smartpark_vnpay_demo_guard values (?)",MARKER);
        db.execute("truncate table users,payment_channel_configs,topup_packages,idempotency_records,payment_webhooks restart identity cascade");
        user(OWNER);pkg=pack(100000,5000);
        db.update("insert into payment_channel_configs(provider,display_name,config_encrypted) values ('VNPAY','Synthetic VNPAY Sandbox',?)",new byte[]{1});
        token=login(OWNER);
    }
    void user(UUID id){
        db.update("insert into users(id,smart_id,email,password_hash,full_name,status) values (?,?,?,?,?,'ACTIVE')",id,"T-"+id.toString().substring(0,12),id+"@example.invalid",encoder.encode(PASSWORD),"Synthetic driver");
        db.update("insert into user_roles(user_id,role,status) values (?,'DRIVER','ACTIVE')",id);
        db.update("insert into wallets(user_id,main_balance,bonus_balance) values (?,50000,0)",id);
    }
    String login(UUID id)throws Exception{return "Bearer "+json(mvc.perform(post("/api/v1/auth/login").header("X-SmartPark-Staging-Key",KEY).contentType("application/json").content(mapper.writeValueAsBytes(Map.of("portal","GO","identifier",id+"@example.invalid","password",PASSWORD,"deviceLabel","Synthetic fixture")))).andExpect(status().isOk()).andReturn()).path("accessToken").asText();}
    UUID pack(long amount,long bonus){UUID id=UUID.randomUUID();db.update("insert into topup_packages(id,amount,bonus_amount) values (?,?,?)",id,amount,bonus);return id;}
    JsonNode json(MvcResult r)throws Exception{return mapper.readTree(r.getResponse().getContentAsString());}
    JsonNode catalog(String bearer)throws Exception{return json(mvc.perform(get(BASE+"/catalog").header("X-SmartPark-Staging-Key",KEY).header("Authorization",bearer)).andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store")).andReturn());}
    JsonNode order(String key,UUID p,int code)throws Exception{return json(mvc.perform(post(BASE+"/orders").header("X-SmartPark-Staging-Key",KEY).header("Authorization",token).header("Idempotency-Key",key).contentType("application/json").content(mapper.writeValueAsBytes(Map.of("provider","VNPAY","packageId",p)))).andExpect(status().is(code)).andExpect(header().string("Cache-Control","no-store")).andReturn());}
    UUID create(String key)throws Exception{return UUID.fromString(order(key,pkg,200).path("orderId").asText());}
    String sign(Map<String,String> fields)throws Exception{var sorted=new TreeMap<>(fields);String joined=String.join("&",sorted.entrySet().stream().filter(e->!e.getValue().isEmpty()).map(e->e.getKey()+"="+URLEncoder.encode(e.getValue(),UTF_8)).toList());var mac=Mac.getInstance("HmacSHA512");mac.init(new SecretKeySpec(SECRET.getBytes(UTF_8),"HmacSHA512"));return HexFormat.of().formatHex(mac.doFinal(joined.getBytes(UTF_8)));}
    String callback(UUID id,String route,String amount,String txn,boolean valid)throws Exception{
        var f=new TreeMap<String,String>();f.put("vnp_TxnRef",db.queryForObject("select code from topup_orders where id=?",String.class,id));f.put("vnp_Amount",amount);f.put("vnp_TmnCode",MERCHANT);f.put("vnp_ResponseCode","00");f.put("vnp_TransactionStatus","00");f.put("vnp_TransactionNo",txn);
        MockHttpServletRequestBuilder req=get(PUBLIC+route).header("X-SmartPark-Staging-Key",KEY);f.forEach(req::param);
        return json(mvc.perform(req.param("vnp_SecureHash",valid?sign(f):"0".repeat(128))).andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store")).andReturn()).path("RspCode").asText();
    }
    long count(String table){return db.queryForObject("select count(*) from "+table,Long.class);} // fixture-only fixed table names
    long balance(){return db.queryForObject("select main_balance from wallets where user_id=?",Long.class,OWNER);}
    @Test void signedCheckoutOnlyDedicatedAndExactlyOneCredit()throws Exception{
        assertThat(catalog(token).path("channels").path(0).path("provider").asText()).isEqualTo("VNPAY");
        var first=order("first",pkg,200);UUID id=UUID.fromString(first.path("orderId").asText());
        mvc.perform(get(BASE+"/orders/"+id).header("X-SmartPark-Staging-Key",KEY).header("Authorization",token))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"));
        URI url=URI.create(first.path("checkoutUrl").asText());assertThat(url.getScheme()).isEqualTo("https");assertThat(url.getHost()).isEqualTo("sandbox.vnpaytest.vn");assertThat(url.getPath()).isEqualTo("/paymentv2/vpcpay.html");
        assertThat(url.getRawQuery()).contains("vnp_Amount=10000000","vnp_SecureHash=");assertThat(url.getQuery()).contains("vnp_ReturnUrl="+ORIGIN+"/topup");
        assertThat(order("first",pkg,200).path("orderId").asText()).isEqualTo(id.toString());assertThat(count("topup_orders")).isOne();
        assertThat(callback(id,"return","10000000","12345678",true)).isEqualTo("00");assertThat(balance()).isEqualTo(50000);assertThat(count("payments")).isZero();
        assertThat(callback(id,"ipn","10000000","12345678",false)).isEqualTo("97");assertThat(callback(id,"ipn","1","12345678",true)).isEqualTo("04");
        db.execute("truncate public.smartpark_vnpay_demo_guard");assertThat(catalog(token).path("channels").size()).isZero();order("marker-blocked",pkg,503);assertThat(callback(id,"ipn","10000000","12345678",true)).isNotEqualTo("00");assertThat(balance()).isEqualTo(50000);
        db.update("insert into public.smartpark_vnpay_demo_guard values (?)",MARKER);
        assertThat(new VnpayDemoIsolation(gateway,db,"smartpark_vnpay_demo_wrong",MARKER,OWNER.toString()).permits(OWNER)).isFalse();
        assertThat(new VnpayDemoIsolation(gateway,db,DB,MARKER,OWNER+","+OWNER).permits(OWNER)).isFalse();
        db.update("update user_roles set status='SUSPENDED' where user_id=?",OWNER);assertThat(callback(id,"ipn","10000000","12345678",true)).isNotEqualTo("00");assertThat(balance()).isEqualTo(50000);db.update("update user_roles set status='ACTIVE' where user_id=?",OWNER);
        try(var pool=Executors.newFixedThreadPool(2)){var barrier=new CyclicBarrier(2);Callable<String> call=()->{barrier.await(5,TimeUnit.SECONDS);return callback(id,"ipn","10000000","12345678",true);};var a=pool.submit(call);var b=pool.submit(call);assertThat(List.of(a.get(15,TimeUnit.SECONDS),b.get(15,TimeUnit.SECONDS))).containsExactlyInAnyOrder("00","02");}
        assertThat(callback(id,"ipn","10000000","12345678",true)).isEqualTo("02");assertThat(balance()).isEqualTo(150000);assertThat(count("payments")).isOne();assertThat(count("wallet_transactions")).isEqualTo(2);assertThat(db.queryForObject("select bonus_balance from wallets where user_id=?",Long.class,OWNER)).isEqualTo(5000);
    }
    @Test void importedAccountDisablesCatalogCreateAndSettlement()throws Exception{
        UUID id=create("before-outsider");UUID outsider=UUID.randomUUID();user(outsider);
        assertThat(catalog(token).path("channels").size()).isZero();
        assertThat(catalog(login(outsider)).path("channels").size()).isZero();
        order("manifest-blocked",pkg,503);assertThat(callback(id,"ipn","10000000","12345678",true)).isNotEqualTo("00");
        assertThat(balance()).isEqualTo(50000);assertThat(count("payments")).isZero();assertThat(count("wallet_transactions")).isZero();
        // Keep the synthetic outsider and their audit records for this fixture, then the next test truncates the disposable DB.
    }
    @Test void dedicatedRateBoundaryAndReplay()throws Exception{
        UUID first=create("first");for(int i=0;i<9;i++)create("new-"+i);
        order("eleventh",pkg,429);assertThat(order("first",pkg,200).path("orderId").asText()).isEqualTo(first.toString());assertThat(count("topup_orders")).isEqualTo(10);assertThat(count("payments")).isZero();
    }
    @Test void fingerprintAndAmountBoundaryFailClosed()throws Exception{
        assertThat(order("min",pack(10000,0),200).path("checkoutUrl").asText()).contains("vnp_Amount=1000000&");
        assertThat(order("max",pack(50000000,0),200).path("checkoutUrl").asText()).contains("vnp_Amount=5000000000&");
        order("under",pack(9999,0),422);order("over",pack(50000001,0),422);
        UUID id=create("fingerprint");db.update("update idempotency_records set response_body='{}'::jsonb where result_ref=?",id.toString());order("fingerprint",pkg,503);assertThat(callback(id,"ipn","10000000","22345678",true)).isNotEqualTo("00");
        UUID corrupt=create("amount");db.update("update topup_orders set amount=? where id=?",Long.MAX_VALUE,corrupt);assertThat(callback(corrupt,"ipn","10000000","32345678",true)).isEqualTo("04");assertThat(count("payments")).isZero();assertThat(balance()).isEqualTo(50000);
        mvc.perform(get(PUBLIC+"ipn")).andExpect(status().isForbidden());
    }
}

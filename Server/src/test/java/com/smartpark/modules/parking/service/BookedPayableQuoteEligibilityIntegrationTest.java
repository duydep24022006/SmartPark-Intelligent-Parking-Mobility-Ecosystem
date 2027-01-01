package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.*;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.parking.TariffNumericLimits;
import com.smartpark.modules.audit.service.AuditService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import static com.smartpark.modules.parking.service.BookedPayableQuoteEligibilityService.Channel.*;
import static com.smartpark.modules.parking.service.BookedPayableQuoteEligibilityService.Reason.*;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import javax.sql.DataSource;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class BookedPayableQuoteEligibilityIntegrationTest {
    static EmbeddedPostgres pg;
    static DataSource ds;
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager manager; @Autowired TenantAuthorizationService auth; @Autowired AuditService audit;
    static final Instant QUOTE=Instant.parse("2026-12-30T02:00:00Z"), ENTRY=QUOTE.minusSeconds(3600);
    UUID lot,other,driver,guard,foreign,vehicle,reservation,gate,tariff,session,wallet;
    BookedBaseQuoteService service; BookedPayableQuoteEligibilityService eligibility; BookedPricingPolicyService policy;
    static UUID oldLot; AtomicReference<Instant> time;
    @BeforeAll static void start()throws Exception{pg=EmbeddedPostgres.builder().start();ds=pg.getPostgresDatabase();
        Flyway.configure().dataSource(ds).target("18").load().migrate();JdbcTemplate jdbc=new JdbcTemplate(ds);
        oldLot=UUID.randomUUID();jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,'Legacy lot','Demo',0,0)",oldLot);
    }
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r){
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres");r.add("spring.datasource.password",()->"postgres");
        r.add("smartpark.seed.enabled",()->"false");
    }
    @AfterAll static void stop()throws Exception{if(pg!=null)pg.close();}
    @AfterEach void clear(){SecurityContextHolder.clearContext();}
    @BeforeEach void seed(){
        lot=UUID.randomUUID();other=UUID.randomUUID();driver=UUID.randomUUID();guard=UUID.randomUUID();foreign=UUID.randomUUID();vehicle=UUID.randomUUID();
        reservation=UUID.randomUUID();gate=UUID.randomUUID();tariff=UUID.randomUUID();session=UUID.randomUUID();wallet=UUID.randomUUID();
        for(UUID id:List.of(driver,guard,foreign))jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,'Synthetic fee actor','synthetic')",id,id+"@example.invalid","F-"+id.toString().substring(0,12));
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0),(?,?,?,0,0)",lot,"Fee "+lot,lot.toString(),other,"Fee "+other,other.toString());
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'IN','ENTRY')",gate,lot);
        jdbc.update("INSERT INTO wallets(id,user_id,main_balance) VALUES(?,?,100000)",wallet,driver);
        String plate="F"+vehicle.toString().replace("-","").substring(0,10).toUpperCase(Locale.ROOT);
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",vehicle,driver,plate);
        jdbc.update("INSERT INTO reservations(id,lot_id,user_id,vehicle_id,arrival_at,hold_until,status,vehicle_type) VALUES(?,?,?,?,?,?,'CHECKED_IN','CAR')",reservation,lot,driver,vehicle,Timestamp.from(ENTRY),Timestamp.from(ENTRY.plusSeconds(120)));
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',1,'PUBLISHED',?)",tariff,lot,Timestamp.from(ENTRY.minusSeconds(60)));
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,1234)",tariff);
        jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,user_id,plate_normalized,entry_gate_id,tariff_id,reservation_id,
                    status,entry_at,vehicle_type,pricing_status,pricing_tariff_version)
                VALUES(?,?,?,?,?,?,?,'ACTIVE',?,'CAR','PENDING_CALCULATION',1)
                """,session,lot,driver,plate,gate,tariff,reservation,Timestamp.from(ENTRY));
        var catalog=new ParkingTariffCatalog(jdbc);
        time=new AtomicReference<>(QUOTE);Clock clock=new Clock(){public ZoneId getZone(){return ZoneOffset.UTC;}public Clock withZone(ZoneId z){return this;}public Instant instant(){return time.get();}};

        var preview=new BookedFeePreviewService(jdbc,manager,auth,catalog,new ParkingTariffQuoteService(catalog),clock);
        service=new BookedBaseQuoteService(jdbc,manager,auth,preview,clock);
        eligibility=new BookedPayableQuoteEligibilityService(jdbc,manager,auth,preview,clock);
        policy=new BookedPricingPolicyService(jdbc,manager,auth,audit,clock);
        jdbc.update("INSERT INTO lot_capabilities(lot_id,capability,enabled) VALUES(?,'WALLET_PAYMENT',true),(?,'CASH_PAYMENT',true)",lot,lot);
        principal(guard,RoleName.GUARD,lot);
    }
    void principal(UUID user,RoleName role,UUID scope){
        var p=new SmartParkPrincipal(user,"SYNTHETIC",role.portalType(),UUID.randomUUID(),List.of(new SmartParkPrincipal.RoleGrant(role,scope)));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(p,null,List.of()));
    }
    int count(String sql,Object...args){return jdbc.queryForObject(sql,Integer.class,args);}
    void reject(org.assertj.core.api.ThrowableAssert.ThrowingCallable action,ErrorCode code){
        assertThatThrownBy(action).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(code));
    }
    void untouched(){
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='ACTIVE' AND pricing_status='PENDING_CALCULATION' AND total_fee=0 AND paid_at IS NULL AND pricing_finalized_at IS NULL",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isZero();
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE id=?",Long.class,wallet)).isEqualTo(100000L);
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isZero();
    }
    BookedBaseQuoteService.BaseQuote affirmAndIssue(){
        principal(guard,RoleName.OWNER,lot);policy.set(lot,BookedPricingPolicyService.Policy.PLAIN_TARIFF_ONLY,0,"Synthetic explicit absence of external benefits");
        principal(guard,RoleName.GUARD,lot);return service.issueForPartner(lot,session,UUID.randomUUID());
    }
    BookedPayableQuoteEligibilityService.Assessment assess(BookedBaseQuoteService.BaseQuote q){return eligibility.assessForPartner(lot,session,q.id(),WALLET);}
    void blocked(BookedBaseQuoteService.BaseQuote q,BookedPayableQuoteEligibilityService.Reason why){
        var result=assess(q);assertThat(result.reason()).isEqualTo(why);assertThat(result.price()).isNull();assertThat(result.paymentAuthorized()).isFalse();
    }
    @Test void migrationDefaultUnknownAndAuditedScopedAffirmation(){
        assertThat(jdbc.queryForObject("SELECT booked_pricing_policy FROM lots WHERE id=?",String.class,oldLot)).isEqualTo("UNKNOWN");
        var unknown=service.issueForPartner(lot,session,UUID.randomUUID());blocked(unknown,POLICY_UNKNOWN);
        reject(()->policy.set(lot,BookedPricingPolicyService.Policy.PLAIN_TARIFF_ONLY,0,"Not authorized"),ErrorCode.FORBIDDEN);
        principal(guard,RoleName.OWNER,lot);reject(()->policy.set(other,BookedPricingPolicyService.Policy.PLAIN_TARIFF_ONLY,0,"Wrong lot"),ErrorCode.FORBIDDEN);
        reject(()->policy.set(lot,BookedPricingPolicyService.Policy.PLAIN_TARIFF_ONLY,0,""),ErrorCode.VALIDATION_ERROR);
        var configured=policy.set(lot,BookedPricingPolicyService.Policy.PLAIN_TARIFF_ONLY,0,"No outside pricing benefits");assertThat(configured.version()).isEqualTo(1);
        reject(()->policy.set(lot,BookedPricingPolicyService.Policy.UNKNOWN,0,"Stale update"),ErrorCode.VERSION_CONFLICT);
        blocked(unknown,POLICY_OR_CONFIG_CHANGED);
        assertThat(count("SELECT count(*) FROM audit_logs WHERE actor_id=? AND lot_id=? AND action='BOOKED_PRICING_POLICY_CONFIRMED'",guard,lot)).isEqualTo(1);
        var current=service.issueForPartner(lot,session,UUID.randomUUID());assertThat(assess(current).reason()).isEqualTo(ELIGIBLE_SIMPLE_PRICE);
        policy.set(lot,BookedPricingPolicyService.Policy.UNKNOWN,1,"Withdraw affirmation");blocked(current,POLICY_UNKNOWN);untouched();
    }
    @Test void walletExactCashRoundedSeparatelyAndConfigurationChangesRequireNewQuote(){
        var q=affirmAndIssue();var w=assess(q);assertThat(w.reason()).isEqualTo(ELIGIBLE_SIMPLE_PRICE);assertThat(w.paymentAuthorized()).isFalse();
        assertThat(w.price().parkingAmountVnd()).isEqualTo(2468);assertThat(w.price().payableAmountVnd()).isEqualTo(2468);assertThat(w.price().cashRoundingVnd()).isZero();
        assertThat(w.price().expiresAt()).isEqualTo(q.expiresAt());assertThat(w.price().tariffId()).isEqualTo(tariff);assertThat(w.price().graceMinutes()).isEqualTo(10);
        var cash=eligibility.assessForPartner(lot,session,q.id(),CASH);assertThat(cash.price().parkingAmountVnd()).isEqualTo(2468);
        assertThat(cash.price().cashRoundingVnd()).isEqualTo(532);assertThat(cash.price().payableAmountVnd()).isEqualTo(3000);
        jdbc.update("UPDATE lots SET cash_rounding_step=500 WHERE id=?",lot);blocked(q,POLICY_OR_CONFIG_CHANGED);
        var next=service.issueForPartner(lot,session,UUID.randomUUID());assertThat(eligibility.assessForPartner(lot,session,next.id(),CASH).price().payableAmountVnd()).isEqualTo(2500);
        jdbc.update("UPDATE lots SET exit_grace_minutes=20 WHERE id=?",lot);blocked(next,GRACE_CHANGED);
        var third=service.issueForPartner(lot,session,UUID.randomUUID());jdbc.update("UPDATE lot_capabilities SET enabled=false WHERE lot_id=? AND capability='WALLET_PAYMENT'",lot);blocked(third,CHANNEL_UNAVAILABLE);untouched();
    }
    @Test void matchingBorrowedPlateMonthlyPassAndComboRemainBenefits(){
        var q=affirmAndIssue();UUID plan=UUID.randomUUID(),pass=UUID.randomUUID();
        jdbc.update("INSERT INTO pass_plans(id,lot_id,name,vehicle_type,price,valid_days) VALUES(?,?,'Demo','CAR',10000,30)",plan,lot);
        jdbc.update("INSERT INTO monthly_passes(id,plan_id,user_id,vehicle_id,lot_id,valid_from,valid_until) VALUES(?,?,?,?,?,?,?)",pass,plan,foreign,vehicle,lot,Timestamp.from(ENTRY.minusSeconds(1)),Timestamp.from(QUOTE.plusSeconds(3600)));
        blocked(q,MONTHLY_PASS);jdbc.update("UPDATE monthly_passes SET valid_from=?,valid_until=? WHERE id=?",Timestamp.from(ENTRY.minusSeconds(3600)),Timestamp.from(ENTRY.minusSeconds(1)),pass);
        UUID cp=UUID.randomUUID();jdbc.update("INSERT INTO combo_plans(id,lot_id,name,vehicle_type,total_turns,max_hours_per_turn,price,valid_days) VALUES(?,?,'Demo','CAR',5,3,1000,30)",cp,lot);
        jdbc.update("INSERT INTO user_combos(user_id,plan_id,remaining_turns,expires_at) VALUES(?,?,2,?)",driver,cp,Timestamp.from(QUOTE.plusSeconds(3600)));
        blocked(q,COMBO);untouched();
    }
    @Test void modeledAddonAndPromotionOrVoucherBlockDespitePlainAffirmation(){
        var q=affirmAndIssue();UUID catalog=UUID.randomUUID(),addon=UUID.randomUUID();
        jdbc.update("INSERT INTO addon_catalog(id,lot_id,name,category,price,unit) VALUES(?,?,'Demo','OTHER',1000,'EACH')",catalog,lot);
        jdbc.update("INSERT INTO parking_addons(id,session_id,catalog_id,price,quantity) VALUES(?,?,?,?,1)",addon,session,catalog,1000L);blocked(q,ADDON);
        jdbc.update("DELETE FROM parking_addons WHERE id=?",addon);
        UUID promo=UUID.randomUUID();jdbc.update("INSERT INTO promotions(id,lot_id,scope,title,code,discount_type,discount_value,valid_from,valid_until) VALUES(?,?,'LOT','Demo',?,'FIXED_VND',500,?,?)",promo,lot,promo.toString(),Timestamp.from(ENTRY.minusSeconds(1)),Timestamp.from(QUOTE.plusSeconds(3600)));
        blocked(q,PROMOTION_OR_VOUCHER);jdbc.update("UPDATE promotions SET active=false WHERE id=?",promo);
        jdbc.update("INSERT INTO user_vouchers(user_id,promotion_id,expires_at) VALUES(?,?,?)",driver,promo,Timestamp.from(QUOTE.plusSeconds(3600)));blocked(q,PROMOTION_OR_VOUCHER);untouched();
    }
    @Test void residentCorporateAndPriorPaymentCannotBeIgnored(){
        var q=affirmAndIssue();UUID resident=UUID.randomUUID();
        jdbc.update("INSERT INTO resident_profiles(id,lot_id,user_id,display_name) VALUES(?,?,?,'Demo')",resident,lot,driver);blocked(q,RESIDENT_OR_VISITOR);
        jdbc.update("DELETE FROM resident_profiles WHERE id=?",resident);UUID contract=UUID.randomUUID();
        jdbc.update("INSERT INTO corporate_contracts(id,lot_id,company_name,vehicle_limit,monthly_fee,start_date,end_date) VALUES(?,?,'Demo',2,1000,'2026-12-01','2027-01-31')",contract,lot);
        jdbc.update("INSERT INTO corporate_vehicles(contract_id,vehicle_id,plate_normalized,valid_from) SELECT ?,id,plate_normalized,'2026-12-01' FROM vehicles WHERE id=?",contract,vehicle);blocked(q,CORPORATE);
        jdbc.update("DELETE FROM corporate_vehicles WHERE contract_id=?",contract);
        jdbc.update("INSERT INTO payments(lot_id,user_id,session_id,purpose,amount,provider,auth_method,status,idempotency_key) VALUES(?,?,?,'PARKING',1,'WALLET','PIN','PENDING',?)",lot,driver,session,UUID.randomUUID().toString());blocked(q,PRIOR_PAYMENT);
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isZero();
    }
    @Test void zeroExpiryActorScopeAndCashOverflowStayNonpayable(){
        jdbc.update("UPDATE tariff_rules SET price=0 WHERE tariff_id=?",tariff);var q=affirmAndIssue();assertThat(assess(q).price().payableAmountVnd()).isZero();assertThat(assess(q).paymentAuthorized()).isFalse();
        principal(driver,RoleName.DRIVER,null);reject(()->eligibility.assessForGo(session,q.id(),WALLET),ErrorCode.NOT_FOUND);
        principal(foreign,RoleName.OWNER,other);reject(()->eligibility.assessForPartner(other,session,q.id(),CASH),ErrorCode.NOT_FOUND);
        principal(guard,RoleName.GUARD,lot);time.set(q.expiresAt());reject(()->assess(q),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariff_rules SET price=?,block_minutes=120 WHERE tariff_id=?",TariffNumericLimits.MAX_SAFE_VND,tariff);
        var max=service.issueForPartner(lot,session,UUID.randomUUID());assertThat(assess(max).price().payableAmountVnd()).isEqualTo(TariffNumericLimits.MAX_SAFE_VND);
        var cash=eligibility.assessForPartner(lot,session,max.id(),CASH);assertThat(cash.reason()).isEqualTo(UNSAFE_CASH_AMOUNT);assertThat(cash.price()).isNull();untouched();
    }
}
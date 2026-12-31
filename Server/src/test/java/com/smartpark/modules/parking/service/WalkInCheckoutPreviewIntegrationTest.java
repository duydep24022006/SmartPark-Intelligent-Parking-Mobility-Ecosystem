package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;

import static com.smartpark.modules.parking.TariffNumericLimits.MAX_SAFE_VND;
import static com.smartpark.modules.parking.service.WalkInCheckoutPreviewService.*;
import static org.assertj.core.api.Assertions.*;

class WalkInCheckoutPreviewIntegrationTest {
    static final Instant ENTRY=Instant.parse("2027-01-01T03:00:00Z");
    static EmbeddedPostgres pg;
    static DataSource ds;
    static JdbcTemplate jdbc;
    UUID lot,gate,guard,owner,driver,vehicle,tariff;
    String plate;
    AtomicReference<Instant> time;
    TransactionTemplate tx;
    JdbcTransactionManager manager;
    WalkInPricingService base;
    WalkInCheckoutPreviewService checkout;
    @BeforeAll static void start()throws Exception{
        pg=EmbeddedPostgres.builder().start();ds=pg.getPostgresDatabase();Flyway.configure().dataSource(ds).load().migrate();jdbc=new JdbcTemplate(ds);
    }
    @AfterAll static void stop()throws Exception{if(pg!=null)pg.close();}
    @AfterEach void clear(){SecurityContextHolder.clearContext();}
    @BeforeEach void seed(){
        lot=newLot();gate=UUID.randomUUID();jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'IN','ENTRY')",gate,lot);
        guard=user();owner=user();driver=user();grant(guard,lot,"GUARD");grant(owner,lot,"OWNER");grant(driver,null,"DRIVER");
        plate=plate();vehicle=UUID.randomUUID();jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type,is_verified) VALUES(?,?,?,'CAR',true)",vehicle,driver,plate);
        jdbc.update("UPDATE lots SET booked_pricing_policy='PLAIN_TARIFF_ONLY',booked_pricing_policy_version=2,booked_pricing_policy_actor=?,booked_pricing_policy_at=?,cash_rounding_step=1000,config_version=7 WHERE id=?",owner,stamp(ENTRY.minusSeconds(60)),lot);
        jdbc.update("INSERT INTO lot_capabilities(lot_id,capability,enabled,version) VALUES(?,'CASH_PAYMENT',true,3)",lot);
        tariff=tariff(1,ENTRY.minusSeconds(60),1234);time=new AtomicReference<>(ENTRY);
        Clock clock=new Clock(){public ZoneId getZone(){return ZoneOffset.UTC;}public Clock withZone(ZoneId z){return this;}public Instant instant(){return time.get();}};
        manager=new JdbcTransactionManager(ds);tx=new TransactionTemplate(manager);tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        var catalog=new ParkingTariffCatalog(jdbc);base=new WalkInPricingService(jdbc,manager,new TenantAuthorizationService(),catalog,new ParkingTariffQuoteService(catalog),clock);
        checkout=new WalkInCheckoutPreviewService(jdbc,manager,base,clock);principal(guard,RoleName.GUARD,lot);
    }
    UUID newLot(){UUID id=UUID.randomUUID();jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0)",id,"Synthetic checkout "+id,id.toString());return id;}
    UUID user(){UUID id=UUID.randomUUID();jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,'Synthetic checkout','synthetic')",id,id+"@example.invalid","WC-"+id.toString().substring(0,12));return id;}
    void grant(UUID user,UUID lot,String role){jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,?,?)",user,lot,role);}
    void principal(UUID user,RoleName role,UUID scope){var p=new SmartParkPrincipal(user,"SYNTHETIC",role.portalType(),UUID.randomUUID(),List.of(new SmartParkPrincipal.RoleGrant(role,scope)));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(p,null,List.of()));}
    static String plate(){return "WC"+UUID.randomUUID().toString().replace("-","").substring(0,12).toUpperCase(Locale.ROOT);}
    static Timestamp stamp(Instant t){return Timestamp.from(t);}
    UUID tariff(int version,Instant from,long price){UUID id=UUID.randomUUID();jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',?,'PUBLISHED',?)",id,lot,version,stamp(from));
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,?)",id,price);return id;}
    UUID pending(){return pending(driver,vehicle,plate);}
    UUID pending(UUID user,UUID vehicle,String plate){return tx.execute(s->{var p=base.prepareAdmission(lot,"CAR");UUID id=UUID.randomUUID();
        jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,user_id,vehicle_id,plate_normalized,entry_gate_id,tariff_id,entry_at,
                    vehicle_type,pricing_status,pricing_tariff_version,walk_in_pricing,walk_in_tariff_fingerprint,base_fee,total_fee)
                VALUES(?,?,?,?,?,?,?,?,'CAR','PENDING_CALCULATION',?,true,?,0,0)
                """,id,lot,user,vehicle,plate,gate,p.tariffId(),stamp(p.entryAt()),p.tariffVersion(),p.tariffFingerprint());return id;});}
    Assessment preview(UUID id){return checkout.previewForPartner(lot,id);}
    int count(String sql,Object...args){return jdbc.queryForObject(sql,Integer.class,args);}
    void reject(org.assertj.core.api.ThrowableAssert.ThrowingCallable call,ErrorCode code){assertThatThrownBy(call).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(code));}
    void held(Assessment a,HoldReason reason){assertThat(a.basis()).isEqualTo(Basis.BASE_ONLY);assertThat(a.holdReason()).isEqualTo(reason);assertThat(a.cashEstimate()).isNull();assertThat(a.base().totalFee()).isNull();assertThat(a.paymentAuthorized()).isFalse();assertThat(a.exitAuthorized()).isFalse();}
    void untouched(UUID session){assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND walk_in_pricing AND pricing_status='PENDING_CALCULATION' AND base_fee=0 AND total_fee=0 AND status='ACTIVE' AND paid_at IS NULL AND exit_at IS NULL AND pricing_finalized_at IS NULL",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isZero();
        assertThat(count("SELECT count(*) FROM booked_initial_settlements WHERE session_id=?",session)).isZero();
        assertThat(count("SELECT count(*) FROM wallet_transactions wt JOIN wallets w ON w.id=wt.wallet_id WHERE w.user_id=?",driver)).isZero();}
    void promotion(Instant from,Instant until){UUID id=UUID.randomUUID();jdbc.update("INSERT INTO promotions(id,lot_id,scope,title,code,discount_type,discount_value,valid_from,valid_until) VALUES(?,?,'LOT','Synthetic',?,'FIXED_VND',500,?,?)",id,lot,id.toString(),stamp(from),stamp(until));}

    @Test void exactBaseAndCashEstimateFiveMinutesNoAuthorityOrMutation(){
        UUID id=pending();time.set(ENTRY.plusSeconds(3600));var a=preview(id);
        assertThat(a.basis()).isEqualTo(Basis.PLAIN_TARIFF_ESTIMATE);assertThat(a.base().baseAmountVnd()).isEqualTo(2468);assertThat(a.base().totalFee()).isNull();
        assertThat(a.expiresAt()).isEqualTo(ENTRY.plusSeconds(3900));assertThat(a.base().quoteAt()).isEqualTo(ENTRY.plusSeconds(3600));
        assertThat(a.cashEstimate().parkingAmountVnd()).isEqualTo(2468);assertThat(a.cashEstimate().cashRoundingVnd()).isEqualTo(532);assertThat(a.cashEstimate().estimatedCashAmountVnd()).isEqualTo(3000);
        assertThat(a.cashEstimate().cashRoundingStep()).isEqualTo(1000);assertThat(a.cashEstimate().lotConfigVersion()).isEqualTo(7);
        assertThat(a.cashEstimate().cashCapabilityVersion()).isEqualTo(3);assertThat(a.cashEstimate().policyVersion()).isEqualTo(2);
        assertThat(a.cashEstimate().policyAssumption()).isEqualTo(PolicyAssumption.BOOKED_POLICY_LOT_WIDE_ASSUMPTION);
        assertThat(a.holdReason()).isNull();assertThat(a.baseZeroKind()).isEqualTo(BaseZeroKind.NOT_ZERO);assertThat(a.paymentAuthorized()).isFalse();assertThat(a.exitAuthorized()).isFalse();untouched(id);
        assertThatThrownBy(()->base.previewInReadSnapshot(lot,id)).isInstanceOf(IllegalStateException.class);
        assertThat(base.previewForPartner(lot,id)).isEqualTo(a.base());
    }
    @Test void configuredAndAccruedZeroAreBaseOnlyWhenUnknownAndNeverPaid(){
        UUID accrued=pending();var a=preview(accrued);assertThat(a.baseZeroKind()).isEqualTo(BaseZeroKind.ACCRUED_ZERO);assertThat(a.cashEstimate().estimatedCashAmountVnd()).isZero();untouched(accrued);
        jdbc.update("UPDATE lots SET booked_pricing_policy='UNKNOWN',booked_pricing_policy_version=0,booked_pricing_policy_actor=NULL,booked_pricing_policy_at=NULL WHERE id=?",lot);
        held(preview(accrued),HoldReason.POLICY_UNKNOWN);assertThat(preview(accrued).baseZeroKind()).isEqualTo(BaseZeroKind.ACCRUED_ZERO);
        jdbc.update("UPDATE tariffs SET status='ARCHIVED' WHERE id=?",tariff);tariff(2,ENTRY.minusSeconds(1),0);
        UUID configured=pending(null,null,plate());time.set(ENTRY.plusSeconds(1800));var c=preview(configured);
        held(c,HoldReason.IDENTITY_UNVERIFIED);assertThat(c.baseZeroKind()).isEqualTo(BaseZeroKind.CONFIGURED_ZERO);assertThat(c.base().baseAmountVnd()).isZero();untouched(configured);
    }
    @Test void configuredZeroKnownPolicyIsEstimateWithoutPaymentOrExit(){
        jdbc.update("UPDATE tariff_rules SET price=0 WHERE tariff_id=?",tariff);UUID id=pending();time.set(ENTRY.plusSeconds(3600));var a=preview(id);
        assertThat(a.basis()).isEqualTo(Basis.PLAIN_TARIFF_ESTIMATE);assertThat(a.baseZeroKind()).isEqualTo(BaseZeroKind.CONFIGURED_ZERO);assertThat(a.cashEstimate().estimatedCashAmountVnd()).isZero();
        assertThat(a.paymentAuthorized()).isFalse();assertThat(a.exitAuthorized()).isFalse();untouched(id);
    }
    @Test void absentPolicyFutureAffirmationAndRevokedAffirmerHold(){
        UUID id=pending();time.set(ENTRY.plusSeconds(60));
        jdbc.update("UPDATE lots SET booked_pricing_policy='UNKNOWN',booked_pricing_policy_version=0,booked_pricing_policy_actor=NULL,booked_pricing_policy_at=NULL WHERE id=?",lot);
        held(preview(id),HoldReason.POLICY_UNKNOWN);
        jdbc.update("UPDATE lots SET booked_pricing_policy='PLAIN_TARIFF_ONLY',booked_pricing_policy_version=1,booked_pricing_policy_actor=?,booked_pricing_policy_at=? WHERE id=?",owner,stamp(time.get().plusSeconds(1)),lot);
        held(preview(id),HoldReason.POLICY_UNKNOWN);
        jdbc.update("UPDATE lots SET booked_pricing_policy_at=? WHERE id=?",stamp(ENTRY),lot);
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=? AND lot_id=?",owner,lot);
        held(preview(id),HoldReason.POLICY_ACTOR_UNVERIFIED);untouched(id);
    }
    @Test void anonymousUnverifiedMismatchAndSharedVehicleNeverInferBenefitFree(){
        UUID anonymous=pending(null,null,plate());held(preview(anonymous),HoldReason.IDENTITY_UNVERIFIED);untouched(anonymous);
        UUID id=pending();jdbc.update("UPDATE vehicles SET is_verified=false WHERE id=?",vehicle);held(preview(id),HoldReason.IDENTITY_UNVERIFIED);
        jdbc.update("UPDATE vehicles SET is_verified=true WHERE id=?",vehicle);jdbc.update("UPDATE vehicles SET vehicle_type='TRUCK' WHERE id=?",vehicle);held(preview(id),HoldReason.IDENTITY_UNVERIFIED);
        jdbc.update("UPDATE vehicles SET vehicle_type='CAR' WHERE id=?",vehicle);
        jdbc.update("INSERT INTO vehicle_shares(vehicle_id,shared_with_user_id,created_at,expires_at) VALUES(?,?,?,?)",vehicle,user(),stamp(ENTRY.minusSeconds(1)),stamp(ENTRY.plusSeconds(3600)));
        held(preview(id),HoldReason.IDENTITY_UNVERIFIED);untouched(id);
    }
    @Test void relevantFutureBenefitWithinQuoteExpiryBlocksButExclusiveEndDoesNot(){
        UUID id=pending();time.set(ENTRY.plusSeconds(3600));Instant at=time.get();
        promotion(ENTRY.minusSeconds(3600),ENTRY);promotion(at.plusSeconds(300),at.plusSeconds(600));
        assertThat(preview(id).basis()).isEqualTo(Basis.PLAIN_TARIFF_ESTIMATE);
        promotion(at.plusSeconds(299),at.plusSeconds(600));var a=preview(id);
        held(a,HoldReason.MODELED_BENEFIT_PRESENT);assertThat(a.modeledBenefitReason()).isEqualTo(BookedPayableQuoteEligibilityService.Reason.PROMOTION_OR_VOUCHER);untouched(id);
    }
    @Test void activeOwnerMonthlyPassAndSessionComponentsBlock(){
        UUID id=pending();UUID plan=UUID.randomUUID();jdbc.update("INSERT INTO pass_plans(id,lot_id,name,vehicle_type,price,valid_days) VALUES(?,?,'Synthetic','CAR',5000,30)",plan,lot);
        jdbc.update("INSERT INTO monthly_passes(plan_id,user_id,vehicle_id,lot_id,valid_from,valid_until) VALUES(?,?,?,?,?,?)",plan,driver,vehicle,lot,stamp(ENTRY.minusSeconds(60)),stamp(ENTRY.plusSeconds(3600)));
        var a=preview(id);held(a,HoldReason.MODELED_BENEFIT_PRESENT);assertThat(a.modeledBenefitReason()).isEqualTo(BookedPayableQuoteEligibilityService.Reason.MONTHLY_PASS);
        jdbc.update("UPDATE parking_sessions SET addon_fee=1 WHERE id=?",id);held(preview(id),HoldReason.SESSION_COMPONENTS_PRESENT);untouched(id);
    }
    @Test void priorPaymentOrIntentBlocksWithoutWritingAnother(){
        UUID id=pending();UUID payment=UUID.randomUUID();jdbc.update("INSERT INTO payments(id,lot_id,user_id,session_id,purpose,amount,provider,auth_method,status,idempotency_key) VALUES(?,?,?,?,'PARKING_FEE',1234,'WALLET','PIN','PENDING',?)",payment,lot,driver,id,payment.toString());
        held(preview(id),HoldReason.PRIOR_PAYMENT_OR_INTENT);assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",id)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND pricing_status='PENDING_CALCULATION' AND total_fee=0 AND paid_at IS NULL",id)).isEqualTo(1);
    }
    @Test void cashCapabilityMissingDisabledOrLotInactiveHolds(){
        UUID id=pending();jdbc.update("UPDATE lot_capabilities SET enabled=false WHERE lot_id=? AND capability='CASH_PAYMENT'",lot);held(preview(id),HoldReason.CASH_CHANNEL_UNAVAILABLE);
        jdbc.update("DELETE FROM lot_capabilities WHERE lot_id=? AND capability='CASH_PAYMENT'",lot);held(preview(id),HoldReason.CASH_CHANNEL_UNAVAILABLE);
        jdbc.update("INSERT INTO lot_capabilities(lot_id,capability,enabled) VALUES(?,'CASH_PAYMENT',true)",lot);
        jdbc.update("UPDATE lots SET status='SUSPENDED' WHERE id=?",lot);held(preview(id),HoldReason.CASH_CONFIG_UNAVAILABLE);untouched(id);
    }
    @Test void cashRoundUpOverflowHoldsAndBaseOverflowRejects(){
        jdbc.update("UPDATE tariff_rules SET price=? WHERE tariff_id=?",MAX_SAFE_VND,tariff);UUID id=pending();time.set(ENTRY.plusSeconds(1800));
        var a=preview(id);assertThat(a.base().baseAmountVnd()).isEqualTo(MAX_SAFE_VND);held(a,HoldReason.UNSAFE_CASH_AMOUNT);
        time.set(ENTRY.plusSeconds(1801));reject(()->preview(id),ErrorCode.VALIDATION_ERROR);untouched(id);
    }
    @Test void archivedHistoricalPinUnchangedAndSameVersionTamperingRejected(){
        UUID id=pending();jdbc.update("UPDATE tariffs SET status='ARCHIVED',effective_to=? WHERE id=?",stamp(ENTRY.plusSeconds(1800)),tariff);
        tariff(2,ENTRY.plusSeconds(1800),5678);time.set(ENTRY.plusSeconds(3600));var a=preview(id);
        assertThat(a.base().tariffId()).isEqualTo(tariff);assertThat(a.base().baseAmountVnd()).isEqualTo(2468);
        jdbc.update("UPDATE tariff_rules SET price=1235 WHERE tariff_id=?",tariff);reject(()->preview(id),ErrorCode.VERSION_CONFLICT);untouched(id);
    }
    @Test void wrongScopeAndRevokedPrincipalCannotPreview(){
        UUID id=pending();UUID other=newLot();grant(guard,other,"GUARD");principal(guard,RoleName.GUARD,other);
        reject(()->preview(id),ErrorCode.FORBIDDEN);reject(()->checkout.previewForPartner(other,id),ErrorCode.NOT_FOUND);
        principal(guard,RoleName.GUARD,lot);jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=? AND lot_id=?",guard,lot);
        reject(()->preview(id),ErrorCode.FORBIDDEN);untouched(id);
    }
    @Test void stalePreviewDuringReadExpiresRatherThanClaimingValidity(){
        UUID id=pending();Clock clock=Clock.fixed(ENTRY.plusSeconds(301),ZoneOffset.UTC);
        var stale=new WalkInCheckoutPreviewService(jdbc,manager,base,clock);
        reject(()->stale.previewForPartner(lot,id),ErrorCode.VERSION_CONFLICT);untouched(id);
    }
    @Test void unresolvedLoyaltyTierOrPointsStayBaseOnly(){
        UUID id=pending();jdbc.update("INSERT INTO loyalty_accounts(user_id,tier,points_balance,lifetime_points) VALUES(?,'MEMBER',0,0)",driver);
        assertThat(preview(id).basis()).isEqualTo(Basis.PLAIN_TARIFF_ESTIMATE);
        jdbc.update("UPDATE loyalty_accounts SET points_balance=1,lifetime_points=1 WHERE user_id=?",driver);held(preview(id),HoldReason.LOYALTY_POLICY_UNVERIFIED);
        jdbc.update("UPDATE loyalty_accounts SET tier='GOLD',points_balance=0 WHERE user_id=?",driver);held(preview(id),HoldReason.LOYALTY_POLICY_UNVERIFIED);untouched(id);
    }
    @Test void quoteIsNotPriceLockAcrossElapsedBoundaryOrCashConfigChange(){
        UUID id=pending();time.set(ENTRY.plusSeconds(1799));var first=preview(id);assertThat(first.base().baseAmountVnd()).isEqualTo(1234);
        time.set(ENTRY.plusSeconds(1801));var second=preview(id);assertThat(second.base().quoteAt()).isBefore(first.expiresAt());
        assertThat(second.base().baseAmountVnd()).isEqualTo(2468);assertThat(second.cashEstimate().estimatedCashAmountVnd()).isEqualTo(3000);
        jdbc.update("UPDATE lots SET cash_rounding_step=500,config_version=8 WHERE id=?",lot);var third=preview(id);
        assertThat(third.cashEstimate().estimatedCashAmountVnd()).isEqualTo(2500);assertThat(third.cashEstimate().lotConfigVersion()).isEqualTo(8);untouched(id);
    }
    @Test void pendingSessionIntentBlocksEvenWithoutPayment(){
        UUID id=pending();UUID order=UUID.randomUUID();jdbc.update("INSERT INTO topup_orders(id,code,session_id,service_type,provider,amount,status,expires_at) VALUES(?,?,?,'PARKING_FEE','SYNTHETIC',1234,'PENDING',?)",
                order,"WC-"+order.toString().substring(0,12),id,stamp(ENTRY.plusSeconds(600)));
        held(preview(id),HoldReason.PRIOR_PAYMENT_OR_INTENT);assertThat(count("SELECT count(*) FROM topup_orders WHERE session_id=?",id)).isEqualTo(1);untouched(id);
    }


    @Test void peerExactSessionLegacyDebitOnForeignWalletMustHold(){
        UUID id=pending(),foreign=user(),foreignWallet=UUID.randomUUID();time.set(ENTRY.plusSeconds(3600));
        jdbc.update("INSERT INTO wallets(id,user_id,main_balance) VALUES(?,?,100)",foreignWallet,foreign);
        jdbc.update("INSERT INTO wallet_transactions(wallet_id,balance_type,type,delta,balance_after,entry_key) VALUES(?,'MAIN','PARKING_FEE',-1,99,?)",foreignWallet,"go-pay-"+UUID.randomUUID()+"-unrelated");
        assertThat(preview(id).basis()).isEqualTo(Basis.PLAIN_TARIFF_ESTIMATE);
        jdbc.update("INSERT INTO wallet_transactions(wallet_id,balance_type,type,delta,balance_after,entry_key) VALUES(?,'MAIN','PARKING_FEE',-1,98,?)",foreignWallet,"go-pay-"+id+"-synthetic");
        held(preview(id),HoldReason.PRIOR_PAYMENT_OR_INTENT);untouched(id);
    }
    @Test void peerExactFallbackPaymentNamespaceOnForeignWalletMustHold(){
        UUID id=pending(),foreignWallet=UUID.randomUUID();time.set(ENTRY.plusSeconds(3600));
        jdbc.update("INSERT INTO wallets(id,user_id,main_balance) VALUES(?,?,100)",foreignWallet,user());
        jdbc.update("INSERT INTO wallet_transactions(wallet_id,balance_type,type,delta,balance_after,entry_key) VALUES(?,'CREDIT','POSTPAID_CHARGE',1,1,?)",foreignWallet,"pay-session-"+id+"-synthetic-credit");
        held(preview(id),HoldReason.PRIOR_PAYMENT_OR_INTENT);untouched(id);
    }
    @Test void peerUnresolvedLifetimeLoyaltyPointsMustHoldRatherThanInferNoTierBenefit(){
        UUID id=pending();time.set(ENTRY.plusSeconds(3600));
        jdbc.update("INSERT INTO loyalty_accounts(user_id,tier,points_balance,lifetime_points) VALUES(?,'MEMBER',0,0)",driver);
        assertThat(preview(id).basis()).isEqualTo(Basis.PLAIN_TARIFF_ESTIMATE);
        jdbc.update("UPDATE loyalty_accounts SET lifetime_points=10000 WHERE user_id=?",driver);
        held(preview(id),HoldReason.LOYALTY_POLICY_UNVERIFIED);untouched(id);
    }
    @Test void peerInconsistentLoyaltyLedgerAndZeroAccountMustHold(){
        UUID id=pending(),account=UUID.randomUUID();time.set(ENTRY.plusSeconds(3600));
        jdbc.update("INSERT INTO loyalty_accounts(id,user_id,tier,points_balance,lifetime_points) VALUES(?,?,'MEMBER',0,0)",account,driver);
        jdbc.update("INSERT INTO loyalty_transactions(account_id,points_delta,source_key,reason) VALUES(?,1000,?,'SYNTHETIC')",account,"proof-"+UUID.randomUUID());
        held(preview(id),HoldReason.LOYALTY_POLICY_UNVERIFIED);untouched(id);
    }
    @Test void peerShareExactlyAtExpiryExcludedButOneMicrosecondBeforeAndDriverRevocationHold(){
        UUID id=pending(),share=UUID.randomUUID();Instant at=ENTRY.plusSeconds(3600),expires=at.plusSeconds(300);time.set(at);
        jdbc.update("INSERT INTO vehicle_shares(id,vehicle_id,shared_with_user_id,created_at) VALUES(?,?,?,?)",share,vehicle,user(),stamp(expires));
        assertThat(preview(id).basis()).isEqualTo(Basis.PLAIN_TARIFF_ESTIMATE);
        jdbc.update("UPDATE vehicle_shares SET created_at=? WHERE id=?",stamp(expires.minusNanos(1000)),share);
        held(preview(id),HoldReason.IDENTITY_UNVERIFIED);
        jdbc.update("UPDATE vehicle_shares SET created_at=?,revoked_at=? WHERE id=?",stamp(ENTRY.minusSeconds(1)),stamp(ENTRY),share);
        assertThat(preview(id).basis()).isEqualTo(Basis.PLAIN_TARIFF_ESTIMATE);
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=? AND role='DRIVER'",driver);held(preview(id),HoldReason.IDENTITY_UNVERIFIED);untouched(id);
    }
    @Test void peerSharedModeledCorporateBenefitAndServerClockBoundary(){
        UUID id=pending();time.set(ENTRY.plusSeconds(1800).minusNanos(1000));assertThat(preview(id).base().baseAmountVnd()).isEqualTo(1234);
        time.set(ENTRY.plusSeconds(1800).plusNanos(1000));var a=preview(id);assertThat(a.base().baseAmountVnd()).isEqualTo(2468);
        assertThat(a.base().quoteAt()).isEqualTo(time.get());assertThat(a.expiresAt()).isEqualTo(time.get().plusSeconds(300));assertThat(a.paymentAuthorized()).isFalse();assertThat(a.exitAuthorized()).isFalse();
        UUID other=newLot(),foreign=UUID.randomUUID();jdbc.update("INSERT INTO corporate_contracts(id,lot_id,company_name,vehicle_limit,monthly_fee,start_date,end_date) VALUES(?,?,'Synthetic other',1,100,current_date,current_date+1)",foreign,other);
        jdbc.update("INSERT INTO corporate_vehicles(contract_id,plate_normalized,valid_from) VALUES(?,?,current_date)",foreign,plate);
        assertThat(preview(id).basis()).isEqualTo(Basis.PLAIN_TARIFF_ESTIMATE);
        UUID local=UUID.randomUUID();jdbc.update("INSERT INTO corporate_contracts(id,lot_id,company_name,vehicle_limit,monthly_fee,start_date,end_date) VALUES(?,?,'Synthetic local',1,100,current_date,current_date+1)",local,lot);
        jdbc.update("INSERT INTO corporate_vehicles(contract_id,plate_normalized,valid_from) VALUES(?,?,current_date)",local,plate);
        var hold=preview(id);held(hold,HoldReason.MODELED_BENEFIT_PRESENT);assertThat(hold.modeledBenefitReason()).isEqualTo(BookedPayableQuoteEligibilityService.Reason.CORPORATE);untouched(id);
    }
    @Test void unrelatedNearNamespaceAndZeroLoyaltyLedgerDoNotManufactureHold(){
        UUID id=pending(),foreignWallet=UUID.randomUUID(),account=UUID.randomUUID();time.set(ENTRY.plusSeconds(3600));
        jdbc.update("INSERT INTO wallets(id,user_id,main_balance) VALUES(?,?,100)",foreignWallet,user());
        jdbc.update("INSERT INTO wallet_transactions(wallet_id,balance_type,type,delta,balance_after,entry_key) VALUES(?,'MAIN','PARKING_FEE',-1,99,?)",foreignWallet,"go-pay-"+id+"x-unrelated");
        jdbc.update("INSERT INTO wallet_transactions(wallet_id,balance_type,type,delta,balance_after,entry_key) VALUES(?,'MAIN','PARKING_FEE',-1,98,?)",foreignWallet,"pay-session-"+id+"x-unrelated");
        jdbc.update("INSERT INTO loyalty_accounts(id,user_id,tier,points_balance,lifetime_points) VALUES(?,?,'MEMBER',0,0)",account,driver);
        jdbc.update("INSERT INTO loyalty_transactions(account_id,points_delta,source_key,reason) VALUES(?,0,?,'SYNTHETIC')",account,"zero-"+UUID.randomUUID());
        var a=preview(id);assertThat(a.basis()).isEqualTo(Basis.PLAIN_TARIFF_ESTIMATE);assertThat(a.cashEstimate().estimatedCashAmountVnd()).isEqualTo(3000);
        assertThat(a.paymentAuthorized()).isFalse();assertThat(a.exitAuthorized()).isFalse();untouched(id);
    }
}

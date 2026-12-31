package com.smartpark.modules.wallet.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.wallet.dto.response.TopupChannelResponse;
import com.smartpark.modules.wallet.dto.response.TopupOrderResponse;
import com.smartpark.modules.wallet.dto.response.TopupPackageResponse;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import static com.smartpark.common.api.ErrorCode.*;

/** Reserves an immutable checkout intent before any provider I/O. */
@Service
public class MomoTopupService {
    private static final String ELIGIBLE = """
            select id,amount,bonus_amount from topup_packages
            where active and (provider is null or provider='MOMO') and loyalty_points=0
              and amount between 1000 and 50000000
              and (valid_from is null or valid_from<=now()) and (valid_until is null or valid_until>now())
            order by sort_order,id limit 100
            """;
    private final JdbcTemplate db;
    private final TenantAuthorizationService auth;
    private final MomoSandbox gateway;
    private final MomoDemoIsolation isolation;
    private final TransactionTemplate reservation;

    public MomoTopupService(JdbcTemplate db, TenantAuthorizationService auth, MomoSandbox gateway,
                            PlatformTransactionManager transactionManager,MomoDemoIsolation isolation) {
        this.db=db; this.auth=auth; this.gateway=gateway; this.isolation=isolation;
        reservation=new TransactionTemplate(transactionManager);
        reservation.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    List<TopupChannelResponse> channels() {
        if (!gateway.enabled() || !isolation.permits(auth.requireGoUser().userId())) return List.of();
        return db.query("select display_name from payment_channel_configs where provider='MOMO' and enabled",
                (rs,n) -> new TopupChannelResponse("MOMO",rs.getString(1)));
    }

    List<TopupPackageResponse> packages() {
        return db.query(ELIGIBLE,(rs,n) -> new TopupPackageResponse(rs.getObject(1,UUID.class),rs.getLong(2),rs.getLong(3),List.of("MOMO")));
    }

    @Transactional(propagation=Propagation.NOT_SUPPORTED)
    public TopupOrderResponse create(String key,UUID pack) {
        UUID user=auth.requireGoUser().userId();
        if (!key.matches("[A-Za-z0-9_-]{1,64}")) throw new ApiException(VALIDATION_ERROR);
        if (!gateway.enabled() || !isolation.permits(user)) throw new ApiException(DEPENDENCY_UNAVAILABLE);
        var order=Objects.requireNonNull(reservation.execute(tx -> reserve(user,key,pack)));
        if (!order.state().equals("PENDING")) return order.response(null);
        // The transaction (including idempotency row) has committed before this operation.
        if (!gateway.configurationFingerprint().equals(order.configuration())) throw new ApiException(DEPENDENCY_UNAVAILABLE);
        if (!isolation.permits(user)) throw new ApiException(DEPENDENCY_UNAVAILABLE);
        String url=gateway.checkout(order.id().toString(),order.amount());
        var current=Objects.requireNonNull(reservation.execute(tx -> read(order.id(),user)));
        return current.response(current.state().equals("PENDING") ? url : null);
    }

    private Order reserve(UUID user,String key,UUID pack) {
        if (!isolation.permits(user)) throw new ApiException(DEPENDENCY_UNAVAILABLE);
        if (gateway.dedicatedDemo()) {
            if (db.queryForList("select id from users where id=? and status='ACTIVE' for update",user).isEmpty())
                throw new ApiException(DEPENDENCY_UNAVAILABLE);
        }
        if (db.queryForList("select provider from payment_channel_configs where provider='MOMO' and enabled for share").isEmpty())
            throw new ApiException(DEPENDENCY_UNAVAILABLE);
        UUID proposed=UUID.randomUUID();
        String hash="MOMO:"+pack;
        // The historical operation name is intentionally reused: existing VNPAY intents and new MOMO
        // intents must contend on the same unique key; legacy VNPAY request hashes stay unchanged.
        int inserted=db.update("""
                insert into idempotency_records(scope,operation,idempotency_key,request_hash,status,result_ref,response_status,response_body,expires_at)
                values (?,'VNPAY_TOPUP',?,?,'COMPLETED',?,200,jsonb_build_object('configuration',?::text),now()+interval '24 hours')
                on conflict(scope,operation,idempotency_key) do nothing
                """,user.toString(),key,hash,proposed.toString(),gateway.configurationFingerprint());
        if (inserted==0) {
            var prior=db.queryForMap("""
                    select request_hash,result_ref from idempotency_records
                    where scope=? and operation='VNPAY_TOPUP' and idempotency_key=?
                    """,user.toString(),key);
            if (!hash.equals(prior.get("request_hash"))) throw new ApiException(IDEMPOTENCY_CONFLICT);
            return read(UUID.fromString((String)prior.get("result_ref")),user);
        }
        if (gateway.dedicatedDemo() && db.queryForObject("""
                select count(*) from topup_orders where provider='MOMO' and target_user_id=?
                and created_at>=clock_timestamp()-interval '1 hour'
                """,Long.class,user)>=10) throw new ApiException(RATE_LIMITED);
        String code=proposed.toString().replace("-","").substring(0,20);
        int created=db.update("""
                insert into topup_orders(id,code,target_user_id,payer_user_id,package_id,service_type,provider,amount,bonus_amount,expires_at)
                select ?,?,?,?,p.id,'WALLET_TOPUP','MOMO',p.amount,p.bonus_amount,now()+interval '15 minutes'
                from (
                """+ELIGIBLE+"""
                ) p where p.id=? and exists(select 1 from wallets where user_id=?)
                """,proposed,code,user,user,pack,user);
        if (created!=1) throw new ApiException(VALIDATION_ERROR);
        return read(proposed,user);
    }

    private Order read(UUID id,UUID user) {
        return db.query("""
                select o.amount,o.bonus_amount,o.expires_at,i.response_body->>'configuration' as configuration,
                       case when o.status='PENDING' and o.expires_at<=clock_timestamp() then 'EXPIRED' else o.status end as state
                from topup_orders o join idempotency_records i on i.result_ref=o.id::text
                  and i.scope=o.target_user_id::text and i.operation='VNPAY_TOPUP'
                  and i.request_hash='MOMO:'||o.package_id::text and i.status='COMPLETED'
                where o.id=? and o.provider='MOMO' and o.service_type='WALLET_TOPUP'
                  and o.payer_user_id=? and o.target_user_id=?
                """,(rs,n) -> new Order(id,rs.getString("state"),rs.getLong("amount"),
                rs.getLong("bonus_amount"),rs.getTimestamp("expires_at").toInstant(),rs.getString("configuration")),id,user,user)
                .stream().findFirst().orElseThrow(() -> new ApiException(NOT_FOUND));
    }

    private record Order(UUID id,String state,long amount,long bonus,Instant expiry,String configuration) {
        TopupOrderResponse response(String url) { return new TopupOrderResponse(id,state,amount,bonus,expiry,url,"MOMO"); }
    }
}

package com.smartpark.modules.wallet.service;

import com.smartpark.modules.wallet.dto.response.TopupCatalogResponse;
import com.smartpark.modules.wallet.dto.response.TopupChannelResponse;
import com.smartpark.modules.wallet.dto.response.TopupOrderResponse;
import com.smartpark.modules.wallet.dto.response.TopupPackageResponse;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.MultiValueMap;

import java.time.Instant;
import java.util.List;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import static com.smartpark.common.api.ErrorCode.*;

@Service
public class TopupService {
    private final JdbcTemplate db;
    private final TenantAuthorizationService auth;
    private final VnpaySandbox gateway;
    private final AuditService audit;
    private final MomoTopupService momo;
    private final VnpayDemoIsolation isolation;

    public TopupService(JdbcTemplate db, TenantAuthorizationService auth, VnpaySandbox gateway, AuditService audit, MomoTopupService momo,VnpayDemoIsolation isolation) {
        this.db = db;
        this.auth = auth;
        this.gateway = gateway;
        this.audit = audit;
        this.momo = momo;
        this.isolation = isolation;
    }

    private List<TopupChannelResponse> channels(UUID user) {
        List<TopupChannelResponse> channels = new ArrayList<>();
        if (gateway.enabled() && isolation.permits(user)) channels.addAll(db.query("select display_name from payment_channel_configs where provider='VNPAY' and enabled",
                (rs,n) -> new TopupChannelResponse("VNPAY", rs.getString(1))));
        channels.addAll(momo.channels());
        return List.copyOf(channels);
    }

    private static final String ELIGIBLE = """
            select id,amount,bonus_amount from topup_packages
            where active and (provider is null or provider='VNPAY') and loyalty_points=0
              and amount between 10000 and 50000000
              and (valid_from is null or valid_from<=now()) and (valid_until is null or valid_until>now())
            order by sort_order,id limit 100
            """;

    @Transactional(readOnly=true)
    public TopupCatalogResponse catalog() {
        UUID user=auth.requireGoUser().userId();
        var channels = channels(user);
        var packages = new LinkedHashMap<UUID,TopupPackageResponse>();
        if (channels.stream().anyMatch(c -> "VNPAY".equals(c.provider()))) {
            db.query(ELIGIBLE, (rs,n) -> new TopupPackageResponse(rs.getObject(1,UUID.class),rs.getLong(2),rs.getLong(3),List.of("VNPAY")))
                    .forEach(p -> packages.put(p.packageId(),p));
        }
        if (channels.stream().anyMatch(c -> "MOMO".equals(c.provider()))) {
            momo.packages().forEach(p -> packages.merge(p.packageId(),p,(v,m) ->
                    new TopupPackageResponse(v.packageId(),v.amount(),v.bonusAmount(),List.of("VNPAY","MOMO"))));
        }
        return new TopupCatalogResponse(channels,List.copyOf(packages.values()));
    }

    @Transactional
    public TopupOrderResponse create(String key, UUID pack, String ip) {
        UUID user = auth.requireGoUser().userId();
        if (!key.matches("[A-Za-z0-9_-]{1,64}")) throw new ApiException(VALIDATION_ERROR);
        if (!gateway.enabled() || !isolation.permits(user)) throw new ApiException(DEPENDENCY_UNAVAILABLE);
        if (gateway.dedicatedDemo() && (db.queryForList("select id from users where id=? and status='ACTIVE' for update",user).isEmpty()
                || !isolation.permits(user))) throw new ApiException(DEPENDENCY_UNAVAILABLE);
        if (db.queryForList("""
                select provider from payment_channel_configs where provider='VNPAY' and enabled for share
                """).isEmpty()) throw new ApiException(DEPENDENCY_UNAVAILABLE);
        UUID id = UUID.randomUUID();
        // Fixed provider and operation. The package UUID uniquely identifies the complete request.
        int inserted = db.update("""
                insert into idempotency_records(scope,operation,idempotency_key,request_hash,status,result_ref,response_status,response_body,expires_at)
                values (?,'VNPAY_TOPUP',?,?,'COMPLETED',?,200,jsonb_build_object('configuration',?::text),now()+interval '24 hours')
                on conflict(scope,operation,idempotency_key) do nothing
                """,user.toString(),key,pack.toString(),id.toString(),gateway.configurationFingerprint());
        if (inserted == 0) {
            var existing = db.queryForMap("""
                    select request_hash,result_ref,response_body->>'configuration' as configuration from idempotency_records
                    where scope=? and operation='VNPAY_TOPUP' and idempotency_key=?
                    """,user.toString(),key);
            if (!pack.toString().equals(existing.get("request_hash"))) throw new ApiException(IDEMPOTENCY_CONFLICT);
            if (gateway.dedicatedDemo() && !gateway.configurationFingerprint().equals(existing.get("configuration")))
                throw new ApiException(DEPENDENCY_UNAVAILABLE);
            return read(UUID.fromString((String)existing.get("result_ref")),user,ip);
        }
        if (gateway.dedicatedDemo() && db.queryForObject("""
                select count(*) from topup_orders where provider='VNPAY' and target_user_id=?
                and created_at>=clock_timestamp()-interval '1 hour'
                """,Long.class,user)>=10) throw new ApiException(RATE_LIMITED);
        String code = id.toString().replace("-","").substring(0,20);
        int created = db.update("""
                insert into topup_orders(id,code,target_user_id,payer_user_id,package_id,service_type,provider,amount,bonus_amount,expires_at)
                select ?,?,?,?,p.id,'WALLET_TOPUP','VNPAY',p.amount,p.bonus_amount,now()+interval '15 minutes'
                from (
                """ + ELIGIBLE + """
                ) p where p.id=? and exists(select 1 from wallets where user_id=?)
                """,id,code,user,user,pack,user);
        if (created!=1) throw new ApiException(VALIDATION_ERROR);
        return read(id,user,ip);
    }

    @Transactional(readOnly=true)
    public TopupOrderResponse status(UUID id) {
        return read(id,auth.requireGoUser().userId(),null);
    }

    private TopupOrderResponse read(UUID id, UUID user, String ip) {
        return db.query("""
                select code,provider,amount,bonus_amount,created_at,expires_at,
                       case when status='PENDING' and expires_at<=clock_timestamp() then 'EXPIRED' else status end as state
                from topup_orders where id=? and provider in ('VNPAY','MOMO') and service_type='WALLET_TOPUP'
                  and payer_user_id=? and target_user_id=?
                """,(rs,n) -> {
            Instant expires = rs.getTimestamp("expires_at").toInstant();
            String state = rs.getString("state");
            long amount = rs.getLong("amount");
            String provider=rs.getString("provider");
            if (provider.equals("VNPAY") && (!VnpaySandbox.validAmount(amount) || !isolation.permits(user)))
                throw new ApiException(DEPENDENCY_UNAVAILABLE);
            String url = ip!=null && provider.equals("VNPAY") && state.equals("PENDING") ? gateway.checkout(rs.getString("code"),amount,
                    rs.getTimestamp("created_at").toInstant(),expires,ip) : null;
            return new TopupOrderResponse(id,state,amount,rs.getLong("bonus_amount"),expires,url,provider);
        },id,user,user).stream().findFirst().orElseThrow(() -> new ApiException(NOT_FOUND));
    }

    public boolean verifyReturn(MultiValueMap<String,String> fields) {
        return gateway.verified(fields);
    }

    @Transactional
    public String confirm(MultiValueMap<String,String> fields) {
        if (!gateway.verified(fields)) return "97";
        // Closing the catalog stops new orders only. Issued orders still require a verified IPN.
        var f = fields.toSingleValueMap();
        String response = f.getOrDefault("vnp_ResponseCode","");
        String transaction = f.getOrDefault("vnp_TransactionStatus","");
        String txn = f.getOrDefault("vnp_TransactionNo","");
        if (!response.matches("[0-9]{2}") || !transaction.matches("[0-9]{2}")) return "99";
        boolean success = "00".equals(response) && "00".equals(transaction);
        if (success && !txn.matches("[1-9][0-9]{0,14}")) return "99";
        var rows = db.queryForList("""
                select o.id,o.target_user_id,o.amount,o.bonus_amount,o.status,o.expires_at,i.response_body->>'configuration' as configuration
                from topup_orders o join idempotency_records i on i.result_ref=o.id::text
                  and i.scope=o.target_user_id::text and i.operation='VNPAY_TOPUP'
                  and i.request_hash=o.package_id::text and i.status='COMPLETED'
                where o.code=? and o.provider='VNPAY' and o.service_type='WALLET_TOPUP'
                  and o.payer_user_id=o.target_user_id limit 1 for update of o
                """,f.get("vnp_TxnRef"));
        if (rows.isEmpty()) return "01";
        var row = rows.getFirst();
        long amount = (Long)row.get("amount");
        if (!VnpaySandbox.validAmount(amount) || !VnpaySandbox.scaledAmount(amount).equals(f.get("vnp_Amount"))) return "04";
        UUID id = (UUID)row.get("id");
        UUID user = (UUID)row.get("target_user_id");
        if (!isolation.permits(user) || (gateway.dedicatedDemo() && !gateway.configurationFingerprint().equals(row.get("configuration")))) return "99";
        String previous = (String)row.get("status");
        if (!previous.equals("PENDING") && !(success && previous.equals("EXPIRED"))) return "02";
        boolean late = previous.equals("EXPIRED") || db.queryForObject("select clock_timestamp()>=?",Boolean.class,row.get("expires_at"));
        String state = success ? (late ? "DISPUTED" : "SUCCESS") : switch (response) {
            case "24" -> "CANCELLED";
            case "11" -> "EXPIRED";
            default -> "FAILED";
        };
        db.update("""
                update topup_orders set status=?,provider_txn_id=?,paid_at=case when ? then clock_timestamp() end where id=?
                """,state,success ? txn : null,state.equals("SUCCESS"),id);
        if (state.equals("SUCCESS")) credit(id,user,amount,(Long)row.get("bonus_amount"),txn);
        db.update("""
                insert into payment_webhooks(provider,event_key,payload,status)
                values ('VNPAY',?,'{}'::jsonb,?)
                """,id+":"+state,state);
        audit.record(null,null,"VNPAY_IPN","TOPUP_ORDER",id,Map.of("status",previous),Map.of("status",state),null);
        return "00";
    }

    private void credit(UUID order, UUID user, long amount, long bonus, String txn) {
        UUID payment = UUID.randomUUID();
        db.update("""
                insert into payments(id,user_id,topup_order_id,purpose,amount,provider,auth_method,status,provider_txn_id,idempotency_key,paid_at)
                values (?,?,?,'WALLET_TOPUP',?,'VNPAY','EXTERNAL','PAID',?,?,clock_timestamp())
                """,payment,user,order,amount,txn,"VNPAY:"+order);
        int entries = db.update("""
                with updated as (
                    update wallets set main_balance=main_balance+?,bonus_balance=bonus_balance+?
                    where user_id=? returning id,main_balance,bonus_balance
                )
                insert into wallet_transactions(wallet_id,payment_id,topup_order_id,balance_type,type,delta,balance_after,entry_key)
                select u.id,?,?,v.kind,case v.kind when 'MAIN' then 'TOPUP' else 'TOPUP_BONUS' end,v.delta,v.balance,? || v.kind
                from updated u cross join lateral (values ('MAIN',?,u.main_balance),('BONUS',?,u.bonus_balance))
                as v(kind,delta,balance) where v.delta>0
                """,amount,bonus,user,payment,order,"VNPAY:"+order+":",amount,bonus);
        if (entries!=(bonus>0 ? 2 : 1)) throw new ApiException(VERSION_CONFLICT);
        db.update("""
                insert into notifications(user_id,type,body,dedup_key)
                values (?,'WALLET_TOPUP_COMPLETED','Nạp ví VNPAY Sandbox thành công',?)
                """,user,"VNPAY:"+order);
    }
}

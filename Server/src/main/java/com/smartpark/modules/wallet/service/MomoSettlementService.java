package com.smartpark.modules.wallet.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.wallet.dto.request.MomoIpnRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Map;
import java.util.UUID;

import static com.smartpark.common.api.ErrorCode.*;

/** Only an authenticated asynchronous final Sandbox result can settle a reserved order. */
@Service
public class MomoSettlementService {
    private final JdbcTemplate db;
    private final MomoSandbox gateway;
    private final AuditService audit;
    private final MomoDemoIsolation isolation;

    public MomoSettlementService(JdbcTemplate db,MomoSandbox gateway,AuditService audit,MomoDemoIsolation isolation) {
        this.db=db; this.gateway=gateway; this.audit=audit; this.isolation=isolation;
    }

    @Transactional
    public void confirm(MomoIpnRequest result) {
        if (!gateway.enabled()) throw new ApiException(DEPENDENCY_UNAVAILABLE);
        if (!gateway.verified(result)) throw new ApiException(VALIDATION_ERROR);
        var rows=db.queryForList("""
                select o.id,o.target_user_id,o.amount,o.bonus_amount,o.status,o.provider_txn_id,
                    o.expires_at,i.response_body->>'configuration' as configuration
                from topup_orders o join idempotency_records i on i.result_ref=o.id::text
                  and i.scope=o.target_user_id::text and i.operation='VNPAY_TOPUP'
                  and i.request_hash='MOMO:'||o.package_id::text and i.status='COMPLETED'
                where o.id=? and o.provider='MOMO' and o.service_type='WALLET_TOPUP'
                  and o.payer_user_id=o.target_user_id limit 1 for update of o
                """,UUID.fromString(result.orderId()));
        if (rows.isEmpty()) throw new ApiException(NOT_FOUND);
        var row=rows.getFirst();
        if (!gateway.configurationFingerprint().equals(row.get("configuration"))) throw new ApiException(DEPENDENCY_UNAVAILABLE);
        long amount=(Long)row.get("amount");
        if (result.amount().longValue()!=amount) throw new ApiException(VALIDATION_ERROR);
        UUID id=(UUID)row.get("id"), user=(UUID)row.get("target_user_id");
        if (!isolation.permits(user)) throw new ApiException(DEPENDENCY_UNAVAILABLE);
        String previous=(String)row.get("status");
        String priorTxn=(String)row.get("provider_txn_id"),txn=Long.toString(result.transId().longValue());
        int code=result.resultCode().intValue();
        boolean success=code==0;
        String target=state(code);
        if (success && priorTxn!=null && !priorTxn.equals(txn)) throw new ApiException(IDEMPOTENCY_CONFLICT);
        if ((previous.equals("SUCCESS") || previous.equals("DISPUTED"))) {
            if (success && txn.equals(priorTxn)) return;
            if (!target.equals("PENDING")) throw new ApiException(IDEMPOTENCY_CONFLICT);
            recordEvent(id,code,txn,"PENDING");
            return;
        }
        if (target.equals("PENDING")) { recordEvent(id,code,txn,"PENDING"); return; }
        if (!success && !previous.equals("PENDING")) {
            if (!previous.equals(target)) throw new ApiException(IDEMPOTENCY_CONFLICT);
            recordEvent(id,code,txn,target); return;
        }
        // Final success after expiry or a contradictory final failure needs reconciliation, never credit.
        if (success && (!previous.equals("PENDING") || Boolean.TRUE.equals(db.queryForObject("select clock_timestamp()>=?",Boolean.class,row.get("expires_at"))))) target="DISPUTED";
        db.update("""
                update topup_orders set status=?,provider_txn_id=?,paid_at=case when ? then clock_timestamp() end where id=?
                """,target,success?txn:null,target.equals("SUCCESS"),id);
        if (target.equals("SUCCESS")) credit(id,user,amount,(Long)row.get("bonus_amount"),txn);
        recordEvent(id,code,txn,target);
        audit.record(null,null,"MOMO_SANDBOX_IPN","TOPUP_ORDER",id,Map.of("status",previous),Map.of("status",target),null);
    }

    private String state(int code) {
        return switch(code) {
            case 0 -> "SUCCESS";
            case 1003,1006,1017 -> "CANCELLED";
            case 1005 -> "EXPIRED";
            case 98,99,1001,1002,1004,1007,1026,2019,4001,4002,4100 -> "FAILED";
            default -> "PENDING"; // Unknown/non-final results never credit or mark paid.
        };
    }

    private void recordEvent(UUID id,int code,String txn,String state) {
        db.update("""
                insert into payment_webhooks(provider,event_key,payload,status)
                values ('MOMO',?,'{}'::jsonb,?) on conflict(provider,event_key) do nothing
                """,id+":"+code+":"+txn,state);
    }

    private void credit(UUID order,UUID user,long amount,long bonus,String txn) {
        UUID payment=UUID.randomUUID();
        db.update("""
                insert into payments(id,user_id,topup_order_id,purpose,amount,provider,auth_method,status,provider_txn_id,idempotency_key,paid_at)
                values (?,?,?,'WALLET_TOPUP',?,'MOMO','EXTERNAL','PAID',?,?,clock_timestamp())
                """,payment,user,order,amount,txn,"MOMO:"+order);
        int entries=db.update("""
                with updated as (
                    update wallets set main_balance=main_balance+?,bonus_balance=bonus_balance+?
                    where user_id=? returning id,main_balance,bonus_balance
                )
                insert into wallet_transactions(wallet_id,payment_id,topup_order_id,balance_type,type,delta,balance_after,entry_key)
                select u.id,?,?,v.kind,case v.kind when 'MAIN' then 'TOPUP' else 'TOPUP_BONUS' end,v.delta,v.balance,? || v.kind
                from updated u cross join lateral (values ('MAIN',?,u.main_balance),('BONUS',?,u.bonus_balance))
                as v(kind,delta,balance) where v.delta>0
                """,amount,bonus,user,payment,order,"MOMO:"+order+":",amount,bonus);
        if (entries!=(bonus>0?2:1)) throw new ApiException(VERSION_CONFLICT);
        db.update("""
                insert into notifications(user_id,type,body,dedup_key)
                values (?,'WALLET_TOPUP_COMPLETED','Nạp ví MoMo Sandbox thành công',?)
                """,user,"MOMO:"+order);
    }
}

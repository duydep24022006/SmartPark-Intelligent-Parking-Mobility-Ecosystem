package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.PlateNormalizer;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.parking.repository.GateEvidenceRepository;
import com.smartpark.modules.parking.dto.response.WalkInEvidenceClaimDto;
import com.smartpark.modules.parking.repository.WalkInEvidenceClaimRepository;
import com.smartpark.modules.parking.repository.WalkInEvidenceClaimRepository.Row;
import org.springframework.dao.DataAccessException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.Semaphore;

/** Unregistered pre-entry storage claim; READY is server-verified bytes, not AI or hardware passage. */
final class WalkInEntryEvidenceService {
    private static final int ATTACH_SECONDS=15*60,LEASE_SECONDS=60;
    private static final long DAILY_READ_CAP=100L*1024*1024;
    private final GateEvidenceRepository budget;
    private final WalkInEvidenceClaimRepository claims;
    private final GateEvidenceStore store;
    private final TenantAuthorizationService auth;
    private final AuditService audit;
    private final Clock clock;
    private final TransactionTemplate tx;
    private final boolean enabled;
    private final long quotaBytes;
    private final Semaphore operations;

    WalkInEntryEvidenceService(GateEvidenceRepository budget,GateEvidenceStore store,TenantAuthorizationService auth,
            AuditService audit,Clock clock,PlatformTransactionManager manager,boolean enabled,long quotaBytes,Semaphore operations){
        this.budget=Objects.requireNonNull(budget);this.claims=budget.preEntry();this.store=Objects.requireNonNull(store);
        this.auth=Objects.requireNonNull(auth);this.audit=Objects.requireNonNull(audit);this.clock=Objects.requireNonNull(clock);
        this.enabled=enabled;this.quotaBytes=quotaBytes;this.operations=Objects.requireNonNull(operations);
        tx=new TransactionTemplate(manager);tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }
    record Uploaded(UUID imageId,Instant capturedAt,Instant expiresAt,boolean historicalAttached){}
    private record Reservation(Row row,UUID lease,boolean replay){}
    static final class LockedClaim {
        private final Object resource;
        private final Row row;
        private LockedClaim(Object resource,Row row){this.resource=resource;this.row=row;}
    }

    Uploaded upload(UUID lot,UUID gate,UUID request,String actualPlate,String actualType,byte[] input){
        if(!enabled)throw unavailable();
        if(lot==null||gate==null||request==null||actualPlate==null||actualPlate.length()>30||input==null)throw invalid();
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        final String plate;
        try{plate=PlateNormalizer.normalize(actualPlate);}catch(IllegalArgumentException e){throw invalid();}
        VehicleType type=WalkInPricingService.parseVehicleType(actualType);
        if(TransactionSynchronizationManager.isActualTransactionActive())throw new IllegalStateException("Capture owns its transaction");
        if(!operations.tryAcquire())throw new ApiException(ErrorCode.RATE_LIMITED);
        try{
            byte[] bytes=GateEvidenceImage.canonicalize(input);String sha=GateEvidenceImage.sha256(bytes);
            Reservation reservation=inTx(()->reserve(actor,lot,gate,request,plate,type,bytes,sha));
            Row row=reservation.row();
            if(reservation.replay())return result(row,"ATTACHED".equals(row.state()));
            requireActive(actor,row,reservation.lease());
            try{store.putIfAbsent(row.key(),bytes);}catch(ApiException e){/* exact read is the arbiter */}
            requireActive(actor,row,reservation.lease());
            byte[] remote=store.read(row.key()).orElseThrow(WalkInEntryEvidenceService::unavailable);
            if(remote.length!=row.bytes()||!row.sha().equals(GateEvidenceImage.sha256(remote)))throw unavailable();
            return inTx(()->{
                Instant now=now();requireAuthority(actor,row.lot(),row.gate(),now);
                Row current=claims.byId(row.image(),true).orElseThrow(WalkInEntryEvidenceService::unavailable);
                checkLease(current,reservation.lease(),now);
                if(claims.ready(row.image(),reservation.lease(),now)!=1)throw unavailable();
                audit.record(actor.userId(),lot,"WALK_IN_EVIDENCE_VERIFIED","IMAGE",row.image(),null,
                        Map.of("requestId",request,"gateId",gate),"Operator capture verified in private storage; no admission yet");
                return result(row,false);
            });
        }finally{operations.release();}
    }
    WalkInEvidenceClaimDto status(UUID lot,UUID gate,UUID request){
        if(!enabled)throw unavailable();
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        if(TransactionSynchronizationManager.isActualTransactionActive())throw new IllegalStateException("Claim status owns its transaction");
        return inTx(()->{
            Instant now=now();requireAuthority(actor,lot,gate,now);
            Row row=claims.byIntent(lot,request,false).orElseThrow(()->new ApiException(ErrorCode.NOT_FOUND));
            if(!row.actor().equals(actor.userId())||!row.authSession().equals(actor.authSessionId())||!row.gate().equals(gate))
                throw new ApiException(ErrorCode.NOT_FOUND);
            var state="ATTACHED".equals(row.state())?WalkInEvidenceClaimDto.State.ATTACHED:
                    !row.expires().isAfter(now)||java.util.Set.of("DELETING","DELETED").contains(row.state())?
                            WalkInEvidenceClaimDto.State.EXPIRED:
                    "READY".equals(row.state())?WalkInEvidenceClaimDto.State.READY_FOR_CONFIRMATION:
                            WalkInEvidenceClaimDto.State.AWAITING_STORAGE;
            return new WalkInEvidenceClaimDto(row.image(),row.captured(),row.expires(),state);
        });
    }
    private Reservation reserve(SmartParkPrincipal actor,UUID lot,UUID gate,UUID request,String plate,VehicleType type,
                                byte[] bytes,String sha){
        budget.lockQuota();Instant now=now();requireAuthority(actor,lot,gate,now);
        var existing=claims.byIntent(lot,request,true);Row row;
        if(existing.isPresent()){
            row=existing.get();
            if(!same(row,actor,gate,request,plate,type)||!sha.equals(row.sha())||row.bytes()!=bytes.length)
                throw new ApiException(ErrorCode.IDEMPOTENCY_CONFLICT);
            if("ATTACHED".equals(row.state()))return new Reservation(row,null,true);
            if(!row.expires().isAfter(now)||!java.util.Set.of("RESERVED","READY").contains(row.state()))throw unavailable();
            if("READY".equals(row.state()))return new Reservation(row,null,true);
        }else{
            if(budget.intentExists(lot,request))throw new ApiException(ErrorCode.IDEMPOTENCY_CONFLICT);
            if(budget.uploadCount(lot,actor.userId(),now.minusSeconds(3600))>=60||budget.lotUploadCount(lot,now.minusSeconds(3600))>=300)
                throw new ApiException(ErrorCode.RATE_LIMITED);
            if(budget.reservedBytes()>quotaBytes-bytes.length)throw new ApiException(ErrorCode.QUOTA_EXCEEDED);
            UUID image=UUID.randomUUID();
            claims.reserve(image,lot,gate,actor,request,plate,type.name(),bytes.length,sha,now,now.plusSeconds(ATTACH_SECONDS));
            row=claims.byId(image,true).orElseThrow(WalkInEntryEvidenceService::unavailable);
        }
        UUID lease=UUID.randomUUID();
        if(claims.lease(row.image(),lease,now,now.plusSeconds(LEASE_SECONDS))!=1)throw unavailable();
        budget.lockReadBudget();Instant since=now.minus(1,ChronoUnit.DAYS);
        if(budget.dailyReadBytes(since)>DAILY_READ_CAP-GateEvidenceImage.MAX_BYTES||budget.dailyReadCount(actor.userId(),since)>=200
                ||budget.lotDailyReadCount(lot,since)>=1000)throw new ApiException(ErrorCode.RATE_LIMITED);
        audit.record(actor.userId(),lot,"GATE_EVIDENCE_VERIFY","IMAGE",row.image(),null,
                Map.of("bytes",GateEvidenceImage.MAX_BYTES,"expectedBytes",row.bytes(),"requestId",request),
                "Pre-entry private storage verification attempt; worst-case bytes reserved");
        return new Reservation(row,lease,false);
    }
    private void requireActive(SmartParkPrincipal actor,Row row,UUID lease){
        inTx(()->{
            Instant now=now();requireAuthority(actor,row.lot(),row.gate(),now);
            checkLease(claims.byId(row.image(),false).orElseThrow(WalkInEntryEvidenceService::unavailable),lease,now);
            return null;
        });
    }
    private void checkLease(Row row,UUID lease,Instant now){
        if(!"RESERVED".equals(row.state())||!lease.equals(row.lease())||row.leaseUntil()==null
                ||!row.leaseUntil().isAfter(now)||!row.expires().isAfter(now))throw unavailable();
    }
    LockedClaim lockForAdmission(SmartParkPrincipal actor,UUID lot,UUID gate,UUID request,String plate,VehicleType type,UUID image){
        if(!enabled)throw unavailable();
        Object resource=claims.transactionResource();Instant now=now();
        requireAuthority(actor,lot,gate,now);
        Row row=claims.byId(image,true).orElseThrow(WalkInEntryEvidenceService::unavailable);
        if(!row.lot().equals(lot)||!same(row,actor,gate,request,plate,type)||!"READY".equals(row.state())
                ||row.lease()!=null||!row.expires().isAfter(now))throw unavailable();
        return new LockedClaim(resource,row);
    }
    void attach(LockedClaim locked,UUID session){
        if(locked.resource!=claims.transactionResource())throw new IllegalStateException("Evidence proof transaction mismatch");
        Instant now=now();
        if(!locked.row.expires().isAfter(now)||claims.attach(locked.row,session,now)!=1)throw unavailable();
        audit.record(locked.row.actor(),locked.row.lot(),"GATE_EVIDENCE_READY","IMAGE",locked.row.image(),null,
                Map.of("sessionId",session,"direction","ENTRY"),"Verified operator capture attached to confirmed entry");
    }
    boolean attached(UUID image,UUID lot,UUID session){return claims.attached(image,lot,session);}
    boolean cleanupOne(){
        if(!enabled||!operations.tryAcquire())return false;
        try{
            Instant now=now();UUID lease=UUID.randomUUID();
            var row=inTx(()->claims.claimCleanup(now,lease,now.plusSeconds(LEASE_SECONDS)));
            if(row.isEmpty())return false;
            store.delete(row.get().key());
            inTx(()->{if(claims.deleted(row.get().image(),lease)!=1)throw unavailable();return null;});
            return true;
        }finally{operations.release();}
    }
    private void requireAuthority(SmartParkPrincipal actor,UUID lot,UUID gate,Instant now){
        if(!claims.lockAuthority(actor,lot,gate,now))throw new ApiException(ErrorCode.FORBIDDEN);
    }
    private static boolean same(Row row,SmartParkPrincipal actor,UUID gate,UUID request,String plate,VehicleType type){
        return row.actor().equals(actor.userId())&&row.authSession().equals(actor.authSessionId())&&row.gate().equals(gate)
                &&row.request().equals(request)&&plate.equals(row.plate())&&type.name().equals(row.type());
    }
    private static Uploaded result(Row row,boolean attached){return new Uploaded(row.image(),row.captured(),row.expires(),attached);}
    private Instant now(){return clock.instant().truncatedTo(ChronoUnit.MICROS);}
    private <T> T inTx(java.util.function.Supplier<T> work){
        try{return tx.execute(status->work.get());}
        catch(DataAccessException e){
            if(BookedCompletePriceClaimService.isContention(e))throw new ApiException(ErrorCode.VERSION_CONFLICT,"Evidence authority busy; retry");
            throw e;
        }
    }
    private static ApiException invalid(){return new ApiException(ErrorCode.VALIDATION_ERROR);}
    private static ApiException unavailable(){return new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE,"Pre-entry evidence unavailable; verify capture again");}
}

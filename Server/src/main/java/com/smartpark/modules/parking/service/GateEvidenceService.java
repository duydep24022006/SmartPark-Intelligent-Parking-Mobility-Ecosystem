package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.parking.dto.response.GateEvidenceDto;
import com.smartpark.modules.parking.dto.response.WalkInEvidenceClaimDto;
import com.smartpark.modules.parking.repository.GateEvidenceRepository;
import com.smartpark.modules.parking.repository.GateEvidenceRepository.Row;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Semaphore;

/** Optional post-commit gate evidence. Never changes parking, payment or barrier state. */
@Service
public class GateEvidenceService {
    private static final long HARD_CAP = 750L * 1024 * 1024;
    private static final long DAILY_READ_CAP = 100L * 1024 * 1024;
    private static final int ATTACH_SECONDS = 15 * 60;
    private static final int LEASE_SECONDS = 60;
    private final GateEvidenceRepository repo;
    private final GateEvidenceStore store;
    private final TenantAuthorizationService auth;
    private final AuditService audit;
    private final Clock clock;
    private final TransactionTemplate tx;
    private final boolean enabled;
    private final long quotaBytes;
    private final Semaphore imageOperations = new Semaphore(4);
    private final WalkInEntryEvidenceService preEntry;

    public GateEvidenceService(GateEvidenceRepository repo, GateEvidenceStore store,
                               TenantAuthorizationService auth, AuditService audit, Clock clock,
                               PlatformTransactionManager manager,
                               @Value("${smartpark.gate-evidence.enabled:false}") boolean enabled,
                               @Value("${smartpark.gate-evidence.quota-bytes:786432000}") long quotaBytes) {
        this.repo=repo; this.store=store; this.auth=auth; this.audit=audit; this.clock=clock;
        this.tx=new TransactionTemplate(manager); this.enabled=enabled; this.quotaBytes=quotaBytes;
        if (quotaBytes <= 0 || quotaBytes > HARD_CAP) throw new IllegalStateException("Invalid gate evidence quota");
        this.preEntry=enabled?new WalkInEntryEvidenceService(repo,store,auth,audit,clock,manager,true,quotaBytes,imageOperations):null;
    }

    WalkInEntryEvidenceService preEntryClaims(){return preEntry;}
    public WalkInEvidenceClaimDto stageWalkInEntry(UUID lot,UUID gate,UUID request,String plate,String type,byte[] bytes){
        if(preEntry==null)throw unavailable();
        var result=preEntry.upload(lot,gate,request,plate,type,bytes);
        return new WalkInEvidenceClaimDto(result.imageId(),result.capturedAt(),result.expiresAt(),
                result.historicalAttached()?WalkInEvidenceClaimDto.State.ATTACHED:WalkInEvidenceClaimDto.State.READY_FOR_CONFIRMATION);
    }
    public WalkInEvidenceClaimDto walkInEntryClaimStatus(UUID lot,UUID gate,UUID request){
        if(preEntry==null)throw unavailable();
        return preEntry.status(lot,gate,request);
    }
    boolean cleanupPreEntryOne(){return preEntry!=null&&preEntry.cleanupOne();}

    public record UploadResult(GateEvidenceDto evidence, boolean created) {}
    private record Reservation(Row row, UUID lease, boolean replay) {}

    public SmartParkPrincipal requireAccess(UUID lot) {
        if (!enabled) throw unavailable();
        var p=auth.requirePartnerLotAccess(lot, RoleName.OWNER, RoleName.MANAGER, RoleName.GUARD);
        verifyLive(p,lot);
        return p;
    }

    private void verifyLive(SmartParkPrincipal p, UUID lot) {
        if (!repo.liveAccess(p,lot,clock.instant())) throw new ApiException(ErrorCode.FORBIDDEN);
    }

    private void requireSession(UUID lot, UUID session) {
        if (!repo.sessionExists(lot,session)) throw new ApiException(ErrorCode.NOT_FOUND);
    }

    public UploadResult upload(UUID lot, UUID session, String direction, UUID request, byte[] input) {
        var p=requireAccess(lot);
        if (!List.of("ENTRY","EXIT").contains(direction)) throw new ApiException(ErrorCode.VALIDATION_ERROR);
        requireSession(lot,session);
        if (!imageOperations.tryAcquire()) throw new ApiException(ErrorCode.RATE_LIMITED);
        try {
            byte[] bytes=GateEvidenceImage.canonicalize(input);
            String sha=GateEvidenceImage.sha256(bytes);
            var reservation=tx.execute(status -> reserve(p,lot,session,direction,request,bytes,sha));
            if (reservation.replay()) return new UploadResult(dto(reservation.row()), false);
            var row=reservation.row();
            requireActiveReservation(p,lot,session,row,reservation.lease());
            // Unknown PUT outcome stays reserved. Retry after lease: same key, no upsert.
            // Verify provider bytes even after duplicate/ambiguous response before READY.
            try { store.putIfAbsent(row.key(),bytes); }
            catch (ApiException ignored) { /* may have committed remotely; exact read is the arbiter */ }
            requireActiveReservation(p,lot,session,row,reservation.lease());
            var remote=store.read(row.key()).orElseThrow(GateEvidenceService::unavailable);
            if (remote.length != row.bytes() || !sha.equals(GateEvidenceImage.sha256(remote))) throw unavailable();
            return tx.execute(status -> {
                verifyLive(p,lot);
                var current=repo.byId(lot,session,row.imageId(),true).orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
                Instant now=clock.instant();
                if (!current.expiresAt().isAfter(now)
                        || repo.event(lot,session,direction).filter(e -> e.gateId().equals(current.gateId())).isEmpty()
                        || repo.ready(current.imageId(),reservation.lease(),now)!=1) throw unavailable();
                audit.record(p.userId(),lot,"GATE_EVIDENCE_READY","IMAGE",row.imageId(),null,
                        Map.of("direction",direction,"sessionId",session),"Operator-supplied evidence");
                return new UploadResult(dto(current), true);
            });
        } finally { imageOperations.release(); }
    }

    private void requireActiveReservation(SmartParkPrincipal p, UUID lot, UUID session, Row row, UUID lease) {
        verifyLive(p,lot);
        var current=repo.byId(lot,session,row.imageId(),false).orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
        Instant now=clock.instant();
        if (!"RESERVED".equals(current.state()) || !lease.equals(current.leaseId())
                || current.leaseUntil()==null || !current.leaseUntil().isAfter(now)
                || !current.expiresAt().isAfter(now)) throw unavailable();
    }

    private Reservation reserve(SmartParkPrincipal p, UUID lot, UUID session, String direction, UUID request,
                                byte[] bytes, String sha) {
        // Serializes quota reservation and idempotency globally across instances.
        repo.lockQuota();
        verifyLive(p,lot);
        requireSession(lot,session);
        Instant now=clock.instant();
        var event=repo.event(lot,session,direction).orElseThrow(() ->
                new ApiException(ErrorCode.VALIDATION_ERROR, "Chưa có sự kiện cổng tương ứng"));
        var existing=repo.direction(lot,session,direction,true);
        Row row;
        if (existing.isPresent()) {
            row=existing.get();
            if (row.deletedAt()!=null) throw new ApiException(ErrorCode.NOT_FOUND);
            if (!row.requestId().equals(request) || !row.sha().equals(sha) || !row.gateId().equals(event.gateId())) {
                throw new ApiException(ErrorCode.IDEMPOTENCY_CONFLICT);
            }
            if (!row.expiresAt().isAfter(now) || List.of("DELETING","DELETED").contains(row.state())) {
                throw new ApiException(ErrorCode.NOT_FOUND);
            }
            if ("READY".equals(row.state())) return new Reservation(row,null,true);
        } else {
            if (repo.intentExists(lot,request)) throw new ApiException(ErrorCode.IDEMPOTENCY_CONFLICT);
            if (event.eventAt().isAfter(now) || event.eventAt().isBefore(now.minusSeconds(ATTACH_SECONDS))) {
                throw new ApiException(ErrorCode.VALIDATION_ERROR, "Đã hết thời gian đính kèm ảnh sự kiện");
            }
            if (repo.uploadCount(lot,p.userId(),now.minus(1,ChronoUnit.HOURS)) >= 60
                    || repo.lotUploadCount(lot,now.minus(1,ChronoUnit.HOURS)) >= 300) {
                throw new ApiException(ErrorCode.RATE_LIMITED);
            }
            if (repo.reservedBytes() > quotaBytes - bytes.length) throw new ApiException(ErrorCode.QUOTA_EXCEEDED);
            UUID image=UUID.randomUUID();
            String key="gate-v1/"+image+".jpg";
            Instant expires=now.plus(Math.min(90,event.retentionDays()),ChronoUnit.DAYS);
            repo.reserve(image,lot,session,p.userId(),direction,event.gateId(),request,key,bytes,sha,now,expires);
            row=repo.byId(lot,session,image,true).orElseThrow(GateEvidenceService::unavailable);
        }
        UUID lease=UUID.randomUUID();
        if (repo.lease(row.imageId(),lease,now.plusSeconds(LEASE_SECONDS),now)!=1) throw unavailable();
        debitRead(p,lot,session,row,"GATE_EVIDENCE_VERIFY");
        return new Reservation(row,lease,false);
    }

    public List<GateEvidenceDto> list(UUID lot, UUID session) {
        requireAccess(lot); requireSession(lot,session);
        return repo.list(lot,session,clock.instant()).stream().map(GateEvidenceService::dto).toList();
    }

    public byte[] content(UUID lot, UUID session, UUID image) {
        var p=requireAccess(lot);
        if (!imageOperations.tryAcquire()) throw new ApiException(ErrorCode.RATE_LIMITED);
        try {
            var row=tx.execute(status -> {
                repo.lockReadBudget();
                verifyLive(p,lot);
                Instant now=clock.instant();
                var item=repo.byId(lot,session,image,false).filter(r -> visible(r,now))
                        .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
                debitRead(p,lot,session,item,"GATE_EVIDENCE_VIEW");
                return item;
            });
            verifyLive(p,lot);
            if (repo.byId(lot,session,image,false).filter(r -> visible(r,clock.instant())).isEmpty()) {
                throw new ApiException(ErrorCode.NOT_FOUND);
            }
            var bytes=store.read(row.key()).orElseThrow(GateEvidenceService::unavailable);
            if (bytes.length!=row.bytes() || !row.sha().equals(GateEvidenceImage.sha256(bytes))) throw unavailable();
            // No release of bytes after grant revocation, expiry, or a concurrent cleanup claim.
            verifyLive(p,lot);
            if (repo.byId(lot,session,image,false).filter(r -> visible(r,clock.instant())).isEmpty()) {
                throw new ApiException(ErrorCode.NOT_FOUND);
            }
            return bytes;
        } finally { imageOperations.release(); }
    }

    private void debitRead(SmartParkPrincipal p, UUID lot, UUID session, Row item, String action) {
        // Serializes daily provider egress, including verification GETs and failed attempts.
        repo.lockReadBudget();
        Instant since=clock.instant().minus(1,ChronoUnit.DAYS);
        if (repo.dailyReadBytes(since)>DAILY_READ_CAP-GateEvidenceImage.MAX_BYTES
                || repo.dailyReadCount(p.userId(),since)>=200 || repo.lotDailyReadCount(lot,since)>=1000) {
            throw new ApiException(ErrorCode.RATE_LIMITED);
        }
        audit.record(p.userId(),lot,action,"IMAGE",item.imageId(),null,
                Map.of("bytes",GateEvidenceImage.MAX_BYTES,"expectedBytes",item.bytes(),"sessionId",session),"Authorized private storage read attempt; worst-case bytes reserved");
    }

    public boolean cleanupOne() {
        if (!enabled) return false;
        if (!imageOperations.tryAcquire()) return false;
        try {
            UUID lease=UUID.randomUUID(); Instant now=clock.instant();
            var row=tx.execute(status -> repo.claimCleanup(now,lease,now.plusSeconds(LEASE_SECONDS)));
            if (row.isEmpty()) return false;
            // Never touch legacy keys; exact managed prefix and confirmation of deletion enforced by store.
            store.delete(row.get().key());
            tx.executeWithoutResult(status -> {
                if (repo.deleted(row.get().imageId(),lease,clock.instant())!=1) throw unavailable();
            });
            return true;
        } finally { imageOperations.release(); }
    }

    private static boolean visible(Row row, Instant now) {
        return row.deletedAt()==null && "READY".equals(row.state()) && row.expiresAt().isAfter(now);
    }
    private static GateEvidenceDto dto(Row row) {
        return new GateEvidenceDto(row.imageId(),row.direction(),row.capturedAt(),row.expiresAt(),"READY");
    }
    private static ApiException unavailable() {
        return new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE, "Kho ảnh tạm thời không khả dụng, vui lòng thử lại");
    }
}

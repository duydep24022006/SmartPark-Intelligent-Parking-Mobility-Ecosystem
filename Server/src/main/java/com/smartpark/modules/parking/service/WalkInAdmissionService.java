package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.ParkingPricingStatus;
import com.smartpark.common.domain.PlateNormalizer;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.common.security.TokenHasher;
import com.smartpark.modules.audit.service.AuditService;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * Internal, unregistered prerequisite only: record an explicitly confirmed
 * ordinary physical entry with an owner tariff pin, never a payable price,
 * inferred vehicle ownership, ticket credential, payment, barrier or exit authority.
 * Existing cooperative lot/capacity writers and constraints protect this
 * transaction; a general entitlement/write fence is not provided here.
 */
public final class WalkInAdmissionService {
    public enum EvidenceState { PENDING_UPLOAD, MISSING_MANUAL, VERIFIED_CAPTURE }
    public record Command(UUID requestKey,UUID gateId,String actualPlate,String actualVehicleType,
                          boolean physicalConfirmed,EvidenceState evidenceState,String missingEvidenceReason){}
    public record Confirmed(UUID sessionId,UUID lotId,UUID gateId,String plate,VehicleType vehicleType,
                            UUID tariffId,int tariffVersion,Instant entryAt,String tariffFingerprint,
                            EvidenceState evidenceState,boolean idempotentReplay){
        public ParkingPricingStatus pricingStatus(){return ParkingPricingStatus.PENDING_CALCULATION;}
        public Long totalFee(){return null;}
        public boolean paymentAuthorized(){return false;}
        public boolean exitAuthorized(){return false;}
    }
    private record KnownVehicle(UUID id,VehicleType type,boolean theftLocked){}
    private record Prior(String hash,String status,String resultRef){}
    private static final String OPERATION="WALK_IN_ADMISSION_V1";
    private static final String PRESENT="status IN ('ACTIVE','AWAITING_PAYMENT','PAID','EXCEPTION')";
    private final JdbcTemplate jdbc;
    private final TenantAuthorizationService auth;
    private final WalkInPricingService pricing;
    private final AuditService audit;
    private final TransactionTemplate write;
    private final WalkInEntryQrService entryQr;
    private final WalkInEntryEvidenceService entryEvidence;

    public WalkInAdmissionService(JdbcTemplate jdbc,PlatformTransactionManager manager,
            TenantAuthorizationService auth,WalkInPricingService pricing,AuditService audit){
        this(jdbc,manager,auth,pricing,audit,null);
    }
    public WalkInAdmissionService(JdbcTemplate jdbc,PlatformTransactionManager manager,
            TenantAuthorizationService auth,WalkInPricingService pricing,AuditService audit,WalkInEntryQrService entryQr){
        this(jdbc,manager,auth,pricing,audit,entryQr,null);
    }
    WalkInAdmissionService(JdbcTemplate jdbc,PlatformTransactionManager manager,TenantAuthorizationService auth,
            WalkInPricingService pricing,AuditService audit,WalkInEntryQrService entryQr,WalkInEntryEvidenceService entryEvidence){
        this.entryQr=entryQr;this.entryEvidence=entryEvidence;
        this.jdbc=Objects.requireNonNull(jdbc);this.auth=Objects.requireNonNull(auth);
        this.pricing=Objects.requireNonNull(pricing);this.audit=Objects.requireNonNull(audit);
        write=new TransactionTemplate(Objects.requireNonNull(manager));
        write.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        write.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    public Confirmed recordConfirmed(UUID lot,Command cmd){
        return record(lot,cmd,null,false,null);
    }
    public Confirmed recordVerifiedConfirmed(UUID lot,Command cmd,String rawQr){
        if(entryQr==null)throw new IllegalStateException("Verified entry not configured");
        return record(lot,cmd,WalkInEntryQrService.hash(rawQr),false,null);
    }
    /** API-safe subset only: existing storage cannot claim a photo before a session exists. */
    public Confirmed recordVerifiedManualConfirmed(UUID lot,Command cmd,String rawQr){
        if(entryQr==null)throw new IllegalStateException("Verified entry not configured");
        if(cmd==null||cmd.evidenceState()!=EvidenceState.MISSING_MANUAL)throw conflict("Photo authority unavailable");
        return record(lot,cmd,WalkInEntryQrService.hash(rawQr),true,null);
    }
    /** Internal photo-confirmed lane only. No public endpoint in V024. */
    public Confirmed recordVerifiedPhotoConfirmed(UUID lot,Command cmd,String rawQr,UUID image){
        if(entryQr==null||entryEvidence==null)throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE,"Pre-entry capture unavailable");
        if(cmd==null||cmd.evidenceState()!=EvidenceState.VERIFIED_CAPTURE||image==null)throw invalid("Verified capture claim required");
        return record(lot,cmd,WalkInEntryQrService.hash(rawQr),false,image);
    }
    private Confirmed record(UUID lot,Command cmd,String qrHash,boolean apiManualOnly,UUID image){
        if(lot==null||cmd==null||cmd.requestKey()==null||cmd.gateId()==null||!cmd.physicalConfirmed()
                ||cmd.evidenceState()==null||cmd.actualPlate()==null||cmd.actualPlate().length()>30
                ||cmd.actualVehicleType()==null||cmd.actualVehicleType().length()>30)
            throw invalid("Explicit physical entry, request, gate, plate, class and evidence required");
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        final String plate;
        try{plate=PlateNormalizer.normalize(cmd.actualPlate());}
        catch(IllegalArgumentException ex){throw invalid("Invalid actual plate");}
        VehicleType type=WalkInPricingService.parseVehicleType(cmd.actualVehicleType());
        String reason=cmd.missingEvidenceReason()==null?"":cmd.missingEvidenceReason().trim();
        if(cmd.evidenceState()==EvidenceState.MISSING_MANUAL&&(reason.length()<5||reason.length()>300))
            throw invalid("Manual missing evidence requires a 5-300 character reason");
        if(cmd.evidenceState()==EvidenceState.VERIFIED_CAPTURE&&(image==null||qrHash==null||!reason.isEmpty()))throw invalid("Verified capture claim required");
        if(cmd.evidenceState()==EvidenceState.PENDING_UPLOAD&&!reason.isEmpty())
            throw invalid("Pending upload is not a missing-evidence exception");
        if(TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("Walk-in admission owns its write transaction");
        String scope=lot+":"+actor.userId(), hash=TokenHasher.sha256Hex(String.join("|",OPERATION,scope,
                cmd.requestKey().toString(),cmd.gateId().toString(),plate,type.name(),cmd.evidenceState().name(),reason));
        if(qrHash!=null)hash=TokenHasher.sha256Hex(hash+(apiManualOnly?"|VERIFIED_MANUAL_API|":"|VERIFIED|")+qrHash);
        if(image!=null)hash=TokenHasher.sha256Hex(hash+"|VERIFIED_CAPTURE|"+image);
        final String intentHash=hash;
        try{
            return write.execute(st->admit(lot,actor,cmd,plate,type,reason,scope,intentHash,qrHash,apiManualOnly,image));
        }catch(DuplicateKeyException ex){
            throw conflict("Admission or active plate already recorded; retry the same request");
        }catch(DataAccessException ex){
            if(BookedCompletePriceClaimService.isContention(ex))
                throw conflict("Busy admission authority; retry the same request");
            throw ex;
        }
    }

    private Confirmed admit(UUID lot,SmartParkPrincipal actor,Command cmd,String plate,VehicleType type,
                            String reason,String scope,String hash,String qrHash,boolean apiManualOnly,UUID image){
        // Vehicle before lot, matching booked physical confirmation. No wait on
        // current writers: never hold a lot while waiting for their capacity.
        var vehicles=jdbc.query("""
                SELECT id,vehicle_type,theft_locked FROM vehicles
                WHERE plate_normalized=? AND deleted_at IS NULL FOR NO KEY UPDATE NOWAIT
                """,(rs,n)->new KnownVehicle(rs.getObject("id",UUID.class),VehicleType.valueOf(rs.getString("vehicle_type")),
                rs.getBoolean("theft_locked")),plate);
        String lotStatus=pricing.lockAdmissionAuthority(lot,actor);
        var prior=jdbc.query("""
                SELECT request_hash,status,result_ref FROM idempotency_records
                WHERE scope=? AND operation=? AND idempotency_key=?
                """,(rs,n)->new Prior(rs.getString("request_hash"),rs.getString("status"),rs.getString("result_ref")),
                scope,OPERATION,cmd.requestKey().toString());
        if(!prior.isEmpty()){
            if(prior.size()!=1||!hash.equals(prior.getFirst().hash()))throw new ApiException(ErrorCode.IDEMPOTENCY_CONFLICT);
            return replay(lot,cmd,plate,type,prior.getFirst(),qrHash,image);
        }
        if(!"ACTIVE".equals(lotStatus))throw new ApiException(ErrorCode.FORBIDDEN);
        if(vehicles.size()>1)throw conflict("Ambiguous actual plate");
        KnownVehicle known=vehicles.isEmpty()?null:vehicles.getFirst();
        if(known!=null&&known.theftLocked())throw new ApiException(ErrorCode.FORBIDDEN,"Actual plate is theft-locked");
        if(known!=null&&known.type()!=type)throw conflict("Actual class does not match registered plate");

        Set<String> caps=Set.copyOf(jdbc.queryForList("""
                SELECT capability FROM lot_capabilities WHERE lot_id=? AND enabled FOR SHARE NOWAIT
                """,String.class,lot));
        if(!caps.contains("MANUAL_ENTRY"))throw conflict("Manual entry disabled");
        if(apiManualOnly){
            var photo=jdbc.queryForList("SELECT enabled FROM lot_capabilities WHERE lot_id=? AND capability='PHOTO_CAPTURE' FOR SHARE NOWAIT",Boolean.class,lot);
            if(photo.size()!=1||!Boolean.FALSE.equals(photo.getFirst()))throw conflict("Pre-entry photo authority unavailable");
        }
        if(cmd.evidenceState()==EvidenceState.PENDING_UPLOAD&&!caps.contains("PHOTO_CAPTURE"))
            throw conflict("Photo capture disabled; explicit missing-evidence reason required");
        var capacity=jdbc.queryForList("""
                SELECT capacity FROM lot_capacities WHERE lot_id=? AND vehicle_type=? FOR UPDATE NOWAIT
                """,Integer.class,lot,type.name());
        if(capacity.size()!=1||capacity.getFirst()<=0)throw new ApiException(ErrorCode.CAPACITY_FULL);
        if(jdbc.queryForList("""
                SELECT id FROM gates WHERE id=? AND lot_id=? AND status='ACTIVE'
                AND direction IN ('ENTRY','BOTH') FOR SHARE NOWAIT
                """,UUID.class,cmd.gateId(),lot).size()!=1)throw invalid("Invalid or inactive entry gate");
        // Reuses the same lot and actor locks, resolves strict tariff after all
        // competing gate/capacity locks, and supplies a single server timestamp.
        var pin=pricing.prepareAdmission(lot,type.name());
        Instant now=pin.entryAt();Timestamp at=Timestamp.from(now);
        var availability=jdbc.queryForList("""
                SELECT accept_entry FROM lot_availability_versions WHERE lot_id=? AND effective_at<=?
                ORDER BY effective_at DESC,version DESC LIMIT 1
                """,Boolean.class,lot,at);
        if(!availability.isEmpty()&&!availability.getFirst())throw conflict("Lot is not accepting entry");
        if(known!=null&&exists("""
                SELECT EXISTS(SELECT 1 FROM reservations r JOIN capacity_holds h ON h.reservation_id=r.id
                WHERE r.lot_id=? AND h.lot_id=r.lot_id AND r.vehicle_id=? AND r.status='CONFIRMED'
                AND r.hold_until>? AND h.status='HELD' AND h.expires_at>?)
                """,lot,known.id(),at,at))throw conflict("Live reservation requires its booked entry flow");
        if(exists("SELECT EXISTS(SELECT 1 FROM parking_sessions WHERE plate_normalized=? AND "+PRESENT+")",plate))
            throw conflict("Actual plate already has an open session");
        var counts=jdbc.queryForMap("""
                SELECT (SELECT count(*) FROM parking_sessions WHERE lot_id=? AND vehicle_type=? AND
                """+PRESENT+"""
                ) AS present,(SELECT count(*) FROM capacity_holds WHERE lot_id=? AND vehicle_type=?
                AND status='HELD' AND expires_at>?) AS held
                """,lot,type.name(),lot,type.name(),at);
        long present=((Number)counts.get("present")).longValue(),held=((Number)counts.get("held")).longValue();
        long cap=capacity.getFirst();
        if(present>=cap||held>=cap-present)throw new ApiException(ErrorCode.CAPACITY_FULL);
        WalkInEntryQrService.LockedIdentity identity=qrHash==null?null:entryQr.lockForAdmission(lot,qrHash);
        WalkInEntryEvidenceService.LockedClaim capture=image==null?null:entryEvidence.lockForAdmission(actor,lot,cmd.gateId(),cmd.requestKey(),plate,type,image);
        UUID session=UUID.randomUUID();
        // Verified QR supplies user identity only; no vehicle/owner/guest token inferred from plate. Numeric zero is only
        // the V021 pending storage sentinel. No legacy ticket fallback is minted.
        jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,plate_normalized,entry_gate_id,tariff_id,user_id,status,entry_at,
                     vehicle_type,pricing_status,pricing_tariff_version,walk_in_pricing,walk_in_tariff_fingerprint,base_fee,total_fee)
                VALUES(?,?,?,?,?,?,'ACTIVE',?,?,'PENDING_CALCULATION',?,true,?,0,0)
                """,session,lot,plate,cmd.gateId(),pin.tariffId(),identity==null?null:identity.userId(),at,type.name(),pin.tariffVersion(),pin.tariffFingerprint());
        if(identity!=null)entryQr.consume(identity,session);
        if(capture!=null)entryEvidence.attach(capture,session);
        audit.record(actor.userId(),lot,"WALK_IN_ENTRY_CONFIRMED","PARKING_SESSION",session,null,
                Map.of("requestKey",cmd.requestKey(),"plate",plate,"vehicleType",type.name(),"gateId",cmd.gateId(),
                       "tariffId",pin.tariffId(),"tariffVersion",pin.tariffVersion(),"pricingStatus","PENDING_CALCULATION",
                       "physicalConfirmed",true,"evidenceState",cmd.evidenceState().name()),
                cmd.evidenceState()==EvidenceState.MISSING_MANUAL?reason:cmd.evidenceState()==EvidenceState.VERIFIED_CAPTURE?"Physical entry confirmed; verified operator capture attached":"Physical entry confirmed; evidence pending upload");
        jdbc.update("""
                INSERT INTO idempotency_records(scope,operation,idempotency_key,request_hash,status,result_ref,response_status,expires_at)
                VALUES(?,?,?,?,'COMPLETED',?,201,?)
                """,scope,OPERATION,cmd.requestKey().toString(),hash,session.toString(),Timestamp.from(now.plusSeconds(86400)));
        return new Confirmed(session,lot,cmd.gateId(),plate,type,pin.tariffId(),pin.tariffVersion(),now,
                pin.tariffFingerprint(),cmd.evidenceState(),false);
    }
    private Confirmed replay(UUID lot,Command cmd,String plate,VehicleType type,Prior prior,String qrHash,UUID image){
        if(!"COMPLETED".equals(prior.status())||prior.resultRef()==null)throw conflict("Admission receipt unavailable");
        final UUID session;
        try{session=UUID.fromString(prior.resultRef());}catch(IllegalArgumentException ex){throw conflict("Admission receipt invalid");}
        var rows=jdbc.query("""
                SELECT tariff_id,pricing_tariff_version,entry_at,walk_in_tariff_fingerprint
                FROM parking_sessions WHERE id=? AND lot_id=? AND walk_in_pricing AND reservation_id IS NULL
                  AND plate_normalized=? AND entry_gate_id=? AND vehicle_type=?
                """,(rs,n)->new Confirmed(session,lot,cmd.gateId(),plate,type,rs.getObject("tariff_id",UUID.class),
                rs.getInt("pricing_tariff_version"),rs.getTimestamp("entry_at").toInstant(),rs.getString("walk_in_tariff_fingerprint"),
                cmd.evidenceState(),true),session,lot,plate,cmd.gateId(),type.name());
        if(rows.size()!=1)throw conflict("Admission receipt no longer matches recorded entry");
        if(qrHash!=null&&!exists("""
                SELECT EXISTS(SELECT 1 FROM walk_in_entry_qr_tokens q JOIN parking_sessions ps ON ps.id=q.used_session_id
                WHERE q.token_hash=? AND q.lot_id=? AND q.used_session_id=? AND q.used_at IS NOT NULL
                    AND ps.user_id=q.user_id AND ps.vehicle_id IS NULL)
                """,qrHash,lot,session))throw conflict("Verified admission receipt no longer matches");
        if(image!=null&&!entryEvidence.attached(image,lot,session))throw conflict("Verified capture receipt no longer matches");
        // Historical admission receipt only: never grants current payment or exit permission.
        return rows.getFirst();
    }
    private boolean exists(String sql,Object...args){return Boolean.TRUE.equals(jdbc.queryForObject(sql,Boolean.class,args));}
    private static ApiException conflict(String reason){return new ApiException(ErrorCode.VERSION_CONFLICT,reason);}
    private static ApiException invalid(String reason){return new ApiException(ErrorCode.VALIDATION_ERROR,reason);}
}

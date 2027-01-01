package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.parking.dto.response.WalkInGateDirectoryDto;
import com.smartpark.modules.parking.dto.response.WalkInGateDirectoryDto.PhotoMode;
import com.smartpark.modules.parking.repository.GateEvidenceRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import java.time.Clock;
import java.util.HashMap;
import java.util.List;
import java.util.UUID;

@Service
@ConditionalOnProperty(prefix="smartpark.parking.walk-in-entry",name="enabled",havingValue="true",matchIfMissing=false)
public final class WalkInGateDirectoryService {
    private final JdbcTemplate jdbc;
    private final TenantAuthorizationService auth;
    private final GateEvidenceRepository evidence;
    private final Clock clock;
    private final TransactionTemplate read;
    private final boolean photoStorageReady;
    public WalkInGateDirectoryService(JdbcTemplate jdbc,TenantAuthorizationService auth,GateEvidenceRepository evidence,
            Clock clock,PlatformTransactionManager manager,
            @Value("${smartpark.gate-evidence.enabled:false}") boolean storageEnabled,
            @Value("${smartpark.gate-evidence.cleanup-enabled:false}") boolean cleanupEnabled){
        this.jdbc=jdbc;this.auth=auth;this.evidence=evidence;this.clock=clock;
        this.photoStorageReady=storageEnabled&&cleanupEnabled;
        read=new TransactionTemplate(manager);read.setReadOnly(true);
        read.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        read.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }
    public WalkInGateDirectoryDto read(UUID lot){
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        return read.execute(st->{
            if(!evidence.liveAccess(actor,lot,clock.instant()))throw new ApiException(ErrorCode.FORBIDDEN);
            if(jdbc.queryForList("SELECT id FROM lots WHERE id=? AND status='ACTIVE'",UUID.class,lot).size()!=1)
                throw new ApiException(ErrorCode.FORBIDDEN);
            var capabilities=new HashMap<String,Boolean>();
            jdbc.query("SELECT capability,enabled FROM lot_capabilities WHERE lot_id=?",rs->{
                capabilities.put(rs.getString("capability"),rs.getBoolean("enabled"));
            },lot);
            Boolean photo=capabilities.get("PHOTO_CAPTURE");
            PhotoMode mode=photo==null?PhotoMode.UNKNOWN:!photo?PhotoMode.NO_CAMERA:
                    photoStorageReady?PhotoMode.PHOTO_REQUIRED:PhotoMode.PHOTO_UNAVAILABLE;
            List<WalkInGateDirectoryDto.Gate> gates=jdbc.query("""
                    SELECT id,code,direction FROM gates WHERE lot_id=? AND status='ACTIVE'
                    AND direction IN ('ENTRY','BOTH') ORDER BY code,id
                    """,(rs,n)->new WalkInGateDirectoryDto.Gate(rs.getObject("id",UUID.class),
                    rs.getString("code"),rs.getString("direction")),lot);
            if(gates.stream().anyMatch(g->g.code()==null||g.code().isBlank()||g.code().length()>30||
                    g.code().chars().anyMatch(Character::isISOControl)))throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE);
            boolean configured=Boolean.TRUE.equals(capabilities.get("MANUAL_ENTRY"))&&Boolean.TRUE.equals(capabilities.get("QR_SCAN"))
                    &&!gates.isEmpty()&&(mode==PhotoMode.PHOTO_REQUIRED||mode==PhotoMode.NO_CAMERA);
            boolean ocr=configured&&mode==PhotoMode.PHOTO_REQUIRED&&Boolean.TRUE.equals(capabilities.get("ALPR"));
            return new WalkInGateDirectoryDto(lot,configured,mode,ocr,List.copyOf(gates));
        });
    }
}

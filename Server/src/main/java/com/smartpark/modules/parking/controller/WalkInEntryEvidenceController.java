package com.smartpark.modules.parking.controller;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.modules.parking.dto.response.WalkInEvidenceClaimDto;
import com.smartpark.modules.parking.service.GateEvidenceImage;
import com.smartpark.modules.parking.service.GateEvidenceService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.io.IOException;
import java.util.UUID;

/** Authenticated employee capture, not passage authority. Default off. */
@RestController
@ConditionalOnProperty(prefix="smartpark.parking.walk-in-entry",name="enabled",havingValue="true",matchIfMissing=false)
@RequestMapping("/api/v1/partner/lots/{lotId}/gates/{gateId}/walk-in-entry-evidence")
public final class WalkInEntryEvidenceController {
    private final GateEvidenceService evidence;
    private final boolean cleanupEnabled;
    private final boolean storageEnabled;
    public WalkInEntryEvidenceController(GateEvidenceService evidence,
            @Value("${smartpark.gate-evidence.cleanup-enabled:false}") boolean cleanupEnabled,
            @Value("${smartpark.gate-evidence.enabled:false}") boolean storageEnabled){
        this.evidence=evidence;this.cleanupEnabled=cleanupEnabled;this.storageEnabled=storageEnabled;
    }
    @PostMapping(consumes=MediaType.IMAGE_JPEG_VALUE)
    public ResponseEntity<WalkInEvidenceClaimDto> upload(@PathVariable String lotId,@PathVariable String gateId,
            @RequestHeader("Idempotency-Key") String requestId,@RequestHeader("X-Actual-Plate") String plate,
            @RequestHeader("X-Vehicle-Type") String type,HttpServletRequest request){
        requireEnabled();
        if(plate==null||!plate.matches("[A-Z0-9]{5,15}"))throw invalid();
        try{VehicleType.valueOf(type);}catch(IllegalArgumentException e){throw invalid();}
        var result=evidence.stageWalkInEntry(uuid(lotId),uuid(gateId),uuid(requestId),plate,type,bytes(request,GateEvidenceImage.MAX_BYTES));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
    }
    @GetMapping("/{requestId}")
    public ResponseEntity<WalkInEvidenceClaimDto> status(@PathVariable String lotId,@PathVariable String gateId,
            @PathVariable String requestId,HttpServletRequest request){
        requireEnabled();bytes(request,0);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(evidence.walkInEntryClaimStatus(uuid(lotId),uuid(gateId),uuid(requestId)));
    }
    private void requireEnabled(){if(!cleanupEnabled||!storageEnabled)throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE,"Pre-entry capture unavailable");}
    private static byte[] bytes(HttpServletRequest request,int max){
        if(request.getQueryString()!=null||request.getContentLengthLong()>max)throw invalid();
        try{
            byte[] body=request.getInputStream().readNBytes(max+1);
            if(body.length>max||(max>0&&body.length==0))throw invalid();
            return body;
        }catch(IOException e){throw invalid();}
    }
    private static UUID uuid(String value){
        try{UUID id=UUID.fromString(value);if(!id.toString().equals(value))throw invalid();return id;}
        catch(IllegalArgumentException e){throw invalid();}
    }
    private static ApiException invalid(){return new ApiException(ErrorCode.VALIDATION_ERROR,"Invalid pre-entry capture request");}
}

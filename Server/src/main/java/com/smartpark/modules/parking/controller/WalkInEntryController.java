package com.smartpark.modules.parking.controller;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.modules.parking.service.WalkInAdmissionService;
import com.smartpark.modules.parking.service.WalkInEntryQrService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.io.IOException;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;

@RestController
@ConditionalOnProperty(prefix="smartpark.parking.walk-in-entry",name="enabled",havingValue="true",matchIfMissing=false)
public final class WalkInEntryController {
    private static final int MAX_BODY=2048;
    private final WalkInEntryQrService qr;
    private final WalkInAdmissionService admission;
    private final ObjectMapper mapper;
    private final boolean cleanupEnabled;
    private final boolean storageEnabled;
    public WalkInEntryController(WalkInEntryQrService qr,WalkInAdmissionService admission,ObjectMapper mapper,
            @Value("${smartpark.gate-evidence.cleanup-enabled:false}") boolean cleanupEnabled,
            @Value("${smartpark.gate-evidence.enabled:false}") boolean storageEnabled){
        this.qr=qr;this.admission=admission;this.mapper=mapper;this.cleanupEnabled=cleanupEnabled;this.storageEnabled=storageEnabled;
    }
    @PostMapping("/api/v1/me/lots/{lotId}/walk-in-entry-qr")
    public ResponseEntity<WalkInEntryQrService.Issued> issue(@PathVariable String lotId,HttpServletRequest request){
        if(bytes(request,0).length!=0)throw invalid();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(qr.issue(uuid(lotId)));
    }
    @PostMapping(value="/api/v1/partner/lots/{lotId}/walk-in-entry-qr/verify",consumes=MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<WalkInEntryQrService.Verified> verify(@PathVariable String lotId,HttpServletRequest request){
        JsonNode body=object(request,Set.of("qrToken"));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(qr.verify(uuid(lotId),text(body,"qrToken",64,true)));
    }
    @PostMapping(value="/api/v1/partner/lots/{lotId}/walk-in-entry/confirm",consumes=MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Confirmed> confirm(@PathVariable String lotId,@RequestHeader("Idempotency-Key") String key,HttpServletRequest request){
        JsonNode body=object(request,Set.of("entryQr","gateId","actualPlate","actualVehicleType","physicalConfirmed","evidenceState","missingEvidenceReason","evidenceClaimId"));
        if(!body.path("physicalConfirmed").isBoolean()||!body.path("physicalConfirmed").booleanValue())throw invalid();
        String state=text(body,"evidenceState",32,true);
        boolean photo="VERIFIED_CAPTURE".equals(state);
        if(!photo&&!"MISSING_MANUAL".equals(state))throw new ApiException(ErrorCode.VERSION_CONFLICT,"Pre-entry photo authority unavailable");
        if((photo&&body.has("missingEvidenceReason"))||(!photo&&body.has("evidenceClaimId")))throw invalid();
        if(photo&&(!cleanupEnabled||!storageEnabled))throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE,"Pre-entry capture unavailable");
        String type=text(body,"actualVehicleType",30,true);
        try{VehicleType.valueOf(type);}catch(IllegalArgumentException ex){throw invalid();}
        var cmd=new WalkInAdmissionService.Command(uuid(key),uuid(text(body,"gateId",36,true)),text(body,"actualPlate",30,true),
                type,true,photo?WalkInAdmissionService.EvidenceState.VERIFIED_CAPTURE:WalkInAdmissionService.EvidenceState.MISSING_MANUAL,
                photo?null:text(body,"missingEvidenceReason",300,true));
        UUID image=photo?uuid(text(body,"evidenceClaimId",36,true)):null;
        String raw=text(body,"entryQr",64,true);
        var result=photo?admission.recordVerifiedPhotoConfirmed(uuid(lotId),cmd,raw,image):
                admission.recordVerifiedManualConfirmed(uuid(lotId),cmd,raw);
        return ResponseEntity.status(result.idempotentReplay()?HttpStatus.OK:HttpStatus.CREATED)
                .cacheControl(CacheControl.noStore()).body(new Confirmed(result.sessionId(),result.lotId(),result.gateId(),
                        result.plate(),result.vehicleType(),result.tariffId(),result.tariffVersion(),result.entryAt(),
                        result.evidenceState(),result.pricingStatus().name(),null,false,false,result.idempotentReplay(),image));
    }
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Confirmed(UUID sessionId,UUID lotId,UUID gateId,String plate,VehicleType vehicleType,
            UUID tariffId,int tariffVersion,Instant entryAt,WalkInAdmissionService.EvidenceState evidenceState,
            String pricingStatus,Long totalFee,boolean paymentAuthorized,boolean exitAuthorized,boolean idempotentReplay,
            @JsonInclude(JsonInclude.Include.NON_NULL) UUID evidenceClaimId){}
    private byte[] bytes(HttpServletRequest request,int limit){
        if(request.getQueryString()!=null||request.getContentLengthLong()>limit)throw invalid();
        try{
            byte[] bytes=request.getInputStream().readNBytes(limit+1);
            if(bytes.length>limit)throw invalid();
            return bytes;
        }catch(IOException e){throw invalid();}
    }
    private JsonNode object(HttpServletRequest request,Set<String> fields){
        try{
            JsonNode json=mapper.reader().with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(bytes(request,MAX_BODY));
            if(json==null||!json.isObject())throw invalid();
            var names=json.fieldNames();
            while(names.hasNext())if(!fields.contains(names.next()))throw invalid();
            return json;
        }catch(IOException e){throw invalid();}
    }
    private static String text(JsonNode body,String field,int max,boolean required){
        JsonNode value=body.get(field);
        if(value==null||value.isNull()){if(required)throw invalid();return null;}
        if(!value.isTextual()||value.textValue().length()>max||(required&&value.textValue().isBlank()))throw invalid();
        return value.textValue();
    }
    private static UUID uuid(String value){
        try{UUID id=UUID.fromString(value);if(!id.toString().equals(value))throw invalid();return id;}
        catch(IllegalArgumentException ex){throw invalid();}
    }
    private static ApiException invalid(){return new ApiException(ErrorCode.VALIDATION_ERROR,"Invalid walk-in entry request");}
}

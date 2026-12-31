package com.smartpark.modules.parking.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.modules.parking.service.BookedEntryService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.util.UUID;

/** Operator-confirmed physical passage only; never opens a barrier, charges a
 * fee or claims photo persistence. Disabled unless explicitly configured.
 * Production activation requires complete pending-price/settlement/exit UX.
 */
@RestController
@ConditionalOnProperty(prefix="smartpark.parking.booked-entry",name="enabled",havingValue="true",matchIfMissing=false)
@RequestMapping("/api/v1/partner/lots/{lotId}/booked-entry")
public final class BookedEntryController {
    private final BookedEntryService service;
    public BookedEntryController(BookedEntryService service){this.service=service;}

    // JsonNode avoids Jackson's default numeric-to-string and ordinal enum
    // coercion for this high-consequence confirmation route only.
    public record ConfirmRequest(@NotNull JsonNode entryQr,
                                 @NotNull JsonNode gateId,
                                 @NotNull JsonNode actualPlate,
                                 @NotNull JsonNode actualVehicleType,
                                 @NotNull JsonNode physicalConfirmed,
                                 @NotNull JsonNode evidenceState,
                                 JsonNode missingEvidenceReason){}

    private static ApiException invalid(String field){
        return new ApiException(ErrorCode.VALIDATION_ERROR,"Invalid "+field);
    }
    private static String text(JsonNode value,int max,String field,boolean required){
        if(value==null||value.isNull()){
            if(required)throw invalid(field);
            return null;
        }
        if(!value.isTextual())throw invalid(field);
        String result=value.textValue();
        if(result.length()>max||(required&&result.isBlank()))throw invalid(field);
        return result;
    }
    private static UUID gate(JsonNode value){
        String raw=text(value,36,"gateId",true);
        try{UUID id=UUID.fromString(raw);if(!id.toString().equals(raw))throw invalid("gateId");return id;}
        catch(IllegalArgumentException e){throw invalid("gateId");}
    }
    private static <E extends Enum<E>> E exactEnum(Class<E> type,JsonNode value,String field){
        String raw=text(value,32,field,true);
        try{return Enum.valueOf(type,raw);}catch(IllegalArgumentException e){throw invalid(field);}
    }

    @PostMapping("/confirm")
    public ResponseEntity<BookedEntryService.Confirmed> confirm(@PathVariable UUID lotId,@Valid @RequestBody ConfirmRequest request){
        // Only an explicit JSON boolean true, not an omitted value, scanner
        // event, numeric/string coercion or barrier acknowledgement.
        if(request.physicalConfirmed()==null||!request.physicalConfirmed().isBoolean()||!request.physicalConfirmed().booleanValue())
            throw new ApiException(ErrorCode.VALIDATION_ERROR,"Explicit physical confirmation required");
        var result=service.recordConfirmed(lotId,new BookedEntryService.Command(text(request.entryQr(),64,"entryQr",true),gate(request.gateId()),
                text(request.actualPlate(),30,"actualPlate",true),exactEnum(VehicleType.class,request.actualVehicleType(),"actualVehicleType"),true,
                exactEnum(BookedEntryService.EvidenceState.class,request.evidenceState(),"evidenceState"),text(request.missingEvidenceReason(),300,"missingEvidenceReason",false)));
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).body(result);
    }
}
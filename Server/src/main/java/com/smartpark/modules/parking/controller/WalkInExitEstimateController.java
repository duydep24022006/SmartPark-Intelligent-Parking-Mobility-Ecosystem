package com.smartpark.modules.parking.controller;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.modules.parking.dto.response.WalkInBaseEstimateDto;
import com.smartpark.modules.parking.service.WalkInExitEstimateService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.io.IOException;
import java.util.UUID;

@RestController
@ConditionalOnProperty(prefix="smartpark.parking.walk-in-entry",name="enabled",havingValue="true",matchIfMissing=false)
public final class WalkInExitEstimateController {
    private final WalkInExitEstimateService service;
    public WalkInExitEstimateController(WalkInExitEstimateService service){this.service=service;}

    @GetMapping("/api/v1/partner/lots/{lotId}/sessions/{sessionId}/walk-in-base-estimate")
    public ResponseEntity<WalkInBaseEstimateDto> estimate(@PathVariable String lotId,@PathVariable String sessionId,
            HttpServletRequest request) {
        String exactPath="/api/v1/partner/lots/"+lotId+"/sessions/"+sessionId+"/walk-in-base-estimate";
        if(!exactPath.equals(request.getRequestURI())||request.getQueryString()!=null||request.getContentLengthLong()>0)throw invalid();
        try{if(request.getInputStream().readNBytes(1).length!=0)throw invalid();}
        catch(IOException e){throw invalid();}
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.preview(uuid(lotId),uuid(sessionId)));
    }
    private static UUID uuid(String value){
        try{UUID id=UUID.fromString(value);if(!id.toString().equals(value))throw invalid();return id;}
        catch(IllegalArgumentException e){throw invalid();}
    }
    private static ApiException invalid(){return new ApiException(ErrorCode.VALIDATION_ERROR,"Invalid ordinary base estimate request");}
}

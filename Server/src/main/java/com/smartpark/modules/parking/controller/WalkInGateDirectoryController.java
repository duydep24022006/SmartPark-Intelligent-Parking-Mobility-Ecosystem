package com.smartpark.modules.parking.controller;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.modules.parking.dto.response.WalkInGateDirectoryDto;
import com.smartpark.modules.parking.service.WalkInGateDirectoryService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.io.IOException;
import java.util.UUID;

@RestController
@ConditionalOnProperty(prefix="smartpark.parking.walk-in-entry",name="enabled",havingValue="true",matchIfMissing=false)
public final class WalkInGateDirectoryController {
    private final WalkInGateDirectoryService service;
    public WalkInGateDirectoryController(WalkInGateDirectoryService service){this.service=service;}
    @GetMapping("/api/v1/partner/lots/{lotId}/walk-in-entry/gates")
    public ResponseEntity<WalkInGateDirectoryDto> gates(@PathVariable String lotId,HttpServletRequest request){
        if(request.getQueryString()!=null||request.getContentLengthLong()>0)throw invalid();
        try{if(request.getInputStream().readNBytes(1).length!=0)throw invalid();}
        catch(IOException e){throw invalid();}
        final UUID lot;
        try{lot=UUID.fromString(lotId);if(!lot.toString().equals(lotId))throw invalid();}
        catch(IllegalArgumentException e){throw invalid();}
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.read(lot));
    }
    private static ApiException invalid(){return new ApiException(ErrorCode.VALIDATION_ERROR,"Invalid gate directory request");}
}

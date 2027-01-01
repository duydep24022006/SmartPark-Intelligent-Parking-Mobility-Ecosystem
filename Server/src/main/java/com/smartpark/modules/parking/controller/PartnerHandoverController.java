package com.smartpark.modules.parking.controller;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.modules.parking.dto.response.PartnerHandoverDto;
import com.smartpark.modules.parking.service.PartnerHandoverSnapshotService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import java.util.UUID;
import java.util.regex.Pattern;

/** Tenant-scoped recorded state only, with no shift, receipt or gate mutation. */
@RestController
@RequestMapping("/api/v1/partner/lots/{lotId}/handover")
public class PartnerHandoverController {
    private static final Pattern UUID_PATH=Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private final PartnerHandoverSnapshotService snapshots;
    public PartnerHandoverController(PartnerHandoverSnapshotService snapshots){this.snapshots=snapshots;}

    @GetMapping
    public ResponseEntity<PartnerHandoverDto> get(@PathVariable String lotId,HttpServletRequest request) {
        if(!"GET".equals(request.getMethod()))throw new ApiException(ErrorCode.METHOD_NOT_ALLOWED);
        if(!UUID_PATH.matcher(lotId).matches()||request.getQueryString()!=null)throw new ApiException(ErrorCode.VALIDATION_ERROR);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(PartnerHandoverDto.from(snapshots.snapshot(UUID.fromString(lotId))));
    }
}

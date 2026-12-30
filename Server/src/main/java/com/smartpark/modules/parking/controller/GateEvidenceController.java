package com.smartpark.modules.parking.controller;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.modules.parking.dto.response.GateEvidenceDto;
import com.smartpark.modules.parking.service.GateEvidenceImage;
import com.smartpark.modules.parking.service.GateEvidenceService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/partner/lots/{lotId}/sessions/{sessionId}/evidence")
public class GateEvidenceController {
    private final GateEvidenceService service;
    public GateEvidenceController(GateEvidenceService service) { this.service=service; }

    @PostMapping(value="/{direction}",consumes=MediaType.IMAGE_JPEG_VALUE)
    public ResponseEntity<GateEvidenceDto> upload(@PathVariable UUID lotId,@PathVariable UUID sessionId,
            @PathVariable String direction,@RequestHeader("Idempotency-Key") UUID request,HttpServletRequest servlet) {
        service.requireAccess(lotId);
        // Avoid unbounded @RequestBody byte[] conversion (also bounds chunked uploads).
        if (servlet.getContentLengthLong()>GateEvidenceImage.MAX_BYTES) throw invalidSize();
        byte[] bytes;
        try { bytes=servlet.getInputStream().readNBytes(GateEvidenceImage.MAX_BYTES+1); }
        catch (IOException e) { throw new ApiException(ErrorCode.VALIDATION_ERROR); }
        if (bytes.length>GateEvidenceImage.MAX_BYTES || bytes.length==0) throw invalidSize();
        var result=service.upload(lotId,sessionId,direction,request,bytes);
        return ResponseEntity.status(result.created()?HttpStatus.CREATED:HttpStatus.OK)
                .cacheControl(CacheControl.noStore()).body(result.evidence());
    }

    @GetMapping
    public ResponseEntity<List<GateEvidenceDto>> list(@PathVariable UUID lotId,@PathVariable UUID sessionId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.list(lotId,sessionId));
    }

    @GetMapping(value="/{imageId}/content",produces=MediaType.IMAGE_JPEG_VALUE)
    public ResponseEntity<byte[]> content(@PathVariable UUID lotId,@PathVariable UUID sessionId,@PathVariable UUID imageId) {
        byte[] bytes=service.content(lotId,sessionId,imageId);
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).contentLength(bytes.length)
                .cacheControl(CacheControl.noStore()).header("X-Content-Type-Options","nosniff")
                .header("Content-Disposition","inline; filename=\"evidence.jpg\"").body(bytes);
    }

    private static ApiException invalidSize() {
        return new ApiException(ErrorCode.VALIDATION_ERROR,"Ảnh JPEG tối đa 512 KiB");
    }
}

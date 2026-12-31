package com.smartpark.modules.parking.controller;

import com.smartpark.modules.parking.service.EntryQrService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.util.UUID;

@RestController
public class EntryQrController {
    private final EntryQrService service;
    public EntryQrController(EntryQrService service){this.service=service;}
    public record VerifyRequest(@NotBlank @Size(max=64) String qrToken){}
    @PostMapping("/api/v1/me/reservations/{reservationId}/entry-qr")
    public ResponseEntity<EntryQrService.Issued> issue(@PathVariable UUID reservationId){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.issue(reservationId));
    }
    @PostMapping("/api/v1/partner/lots/{lotId}/entry-qr/verify")
    public ResponseEntity<EntryQrService.Verified> verify(@PathVariable UUID lotId,@Valid @RequestBody VerifyRequest request){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.verify(lotId,request.qrToken()));
    }
}
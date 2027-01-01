package com.smartpark.modules.lot.controller;

import com.smartpark.modules.lot.dto.response.ArrivalHistoryDto;
import com.smartpark.modules.lot.service.PublicArrivalHistoryService;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/public/lots")
public class PublicArrivalHistoryController {
    private final PublicArrivalHistoryService history;

    public PublicArrivalHistoryController(PublicArrivalHistoryService history) {
        this.history = history;
    }

    @GetMapping("/{lotId}/arrival-history")
    public ResponseEntity<ArrivalHistoryDto> get(@PathVariable UUID lotId,
            @RequestParam String vehicleType, @RequestParam String hour) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(history.get(lotId, vehicleType, hour));
    }
}

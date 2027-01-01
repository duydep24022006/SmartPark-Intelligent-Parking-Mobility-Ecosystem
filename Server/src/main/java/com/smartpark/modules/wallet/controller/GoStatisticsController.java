package com.smartpark.modules.wallet.controller;

import com.smartpark.modules.wallet.dto.response.GoStatisticsDto;
import com.smartpark.modules.wallet.service.GoStatisticsService;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/me/statistics")
public class GoStatisticsController {
    private final GoStatisticsService statistics;
    public GoStatisticsController(GoStatisticsService statistics) { this.statistics = statistics; }

    @GetMapping
    public ResponseEntity<GoStatisticsDto> get(@RequestParam String period) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(statistics.get(period));
    }
}

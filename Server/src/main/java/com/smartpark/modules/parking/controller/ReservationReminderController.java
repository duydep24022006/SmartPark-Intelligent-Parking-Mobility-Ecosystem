package com.smartpark.modules.parking.controller;

import com.smartpark.modules.parking.dto.response.ReservationReminderSummaryDto;
import com.smartpark.modules.parking.service.ReservationReminderService;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/me/reservation-reminders")
public class ReservationReminderController {
    private final ReservationReminderService reminders;

    public ReservationReminderController(ReservationReminderService reminders) {
        this.reminders = reminders;
    }

    @GetMapping
    public ResponseEntity<ReservationReminderSummaryDto> get() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(reminders.get());
    }
}

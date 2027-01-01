package com.smartpark.modules.parking.controller;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.modules.parking.dto.response.PartnerActivityReportDto;
import com.smartpark.modules.parking.service.PartnerActivityReportService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Set;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/partner/lots/{lot}/reports/activity")
public class PartnerActivityReportController {
    private final PartnerActivityReportService reports;
    public PartnerActivityReportController(PartnerActivityReportService reports) { this.reports=reports; }

    @GetMapping
    public ResponseEntity<PartnerActivityReportDto> get(@PathVariable String lot, HttpServletRequest request,
            HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        if (!"GET".equals(request.getMethod())) throw new ApiException(ErrorCode.METHOD_NOT_ALLOWED);
        var p=request.getParameterMap();
        if (!lot.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
                || !p.keySet().equals(Set.of("from","to")) || p.get("from").length!=1 || p.get("to").length!=1)
            throw new ApiException(ErrorCode.VALIDATION_ERROR);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(reports.get(UUID.fromString(lot),date(p.get("from")[0]),date(p.get("to")[0])));
    }
    private LocalDate date(String value) {
        if (!value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw new ApiException(ErrorCode.VALIDATION_ERROR);
        try { return LocalDate.parse(value); }
        catch (DateTimeParseException ex) { throw new ApiException(ErrorCode.VALIDATION_ERROR); }
    }
}

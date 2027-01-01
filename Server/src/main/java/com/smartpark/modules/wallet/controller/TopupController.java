package com.smartpark.modules.wallet.controller;

import com.smartpark.modules.wallet.dto.request.CreateTopupOrderRequest;
import com.smartpark.modules.wallet.dto.request.MomoIpnRequest;
import com.smartpark.modules.wallet.dto.response.TopupCatalogResponse;
import com.smartpark.modules.wallet.dto.response.TopupOrderResponse;
import com.smartpark.modules.wallet.service.TopupService;
import com.smartpark.modules.wallet.service.MomoTopupService;
import com.smartpark.modules.wallet.service.MomoSettlementService;
import org.springframework.http.ResponseEntity;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1")
public class TopupController {
    private final TopupService service;

    private final MomoTopupService momo;
    private final MomoSettlementService momoSettlement;

    public TopupController(TopupService service, MomoTopupService momo, MomoSettlementService momoSettlement) {
        this.service = service;
        this.momo = momo;
        this.momoSettlement = momoSettlement;
    }

    @GetMapping("/me/wallet/topups/catalog")
    public TopupCatalogResponse catalog(HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        return service.catalog();
    }

    @PostMapping("/me/wallet/topups/orders")
    public TopupOrderResponse create(@RequestHeader("Idempotency-Key") String key,
                                     @Valid @RequestBody CreateTopupOrderRequest body, HttpServletRequest request,
                                     HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        return "MOMO".equals(body.provider()) ? momo.create(key, body.packageId())
                : service.create(key, body.packageId(), request.getRemoteAddr());
    }

    @GetMapping("/me/wallet/topups/orders/{id}")
    public TopupOrderResponse status(@PathVariable UUID id, HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        return service.status(id);
    }

    @GetMapping("/public/vnpay/return")
    public Map<String,String> returned(@RequestParam MultiValueMap<String,String> fields, HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        return reply(service.verifyReturn(fields) ? "00" : "97");
    }

    @GetMapping("/public/vnpay/ipn")
    public Map<String,String> ipn(@RequestParam MultiValueMap<String,String> fields, HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        try {
            return reply(service.confirm(fields));
        } catch (DuplicateKeyException conflict) {
            // The transactional service has rolled back. Never acknowledge conflicting references as paid.
            return reply("99");
        }
    }

    @PostMapping(value="/public/momo/ipn", consumes="application/json")
    public ResponseEntity<Void> momoIpn(@Valid @RequestBody MomoIpnRequest body) {
        momoSettlement.confirm(body);
        return ResponseEntity.noContent().build();
    }

    private Map<String,String> reply(String code) {
        return Map.of("RspCode", code, "Message", switch (code) {
            case "00" -> "Confirmed";
            case "01" -> "Order not found";
            case "02" -> "Already confirmed";
            case "04" -> "Invalid amount";
            case "97" -> "Invalid signature";
            default -> "Error";
        });
    }
}

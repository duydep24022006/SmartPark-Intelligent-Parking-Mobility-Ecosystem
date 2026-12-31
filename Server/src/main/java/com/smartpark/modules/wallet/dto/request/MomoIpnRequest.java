package com.smartpark.modules.wallet.dto.request;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** Strict numeric nodes prevent lossy JSON number coercion before provider verification. */
public record MomoIpnRequest(
        @NotBlank @Size(max=50) String partnerCode,
        @NotBlank @Pattern(regexp="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}") String orderId,
        @NotBlank @Size(max=50) String requestId,
        @NotNull JsonNode amount,
        @NotBlank @Size(max=255) String orderInfo,
        @NotBlank @Size(max=40) String orderType,
        @NotNull JsonNode transId,
        @NotNull JsonNode resultCode,
        @NotNull @Size(max=1024) String message,
        @NotBlank @Size(max=40) String payType,
        @NotNull JsonNode responseTime,
        @NotNull @Size(max=1000) String extraData,
        @NotBlank @Pattern(regexp="[a-fA-F0-9]{64}") String signature) {}

package com.smartpark.modules.support.dto.request;

public record CreatePartnerSupportTicketRequest(
        String subject,
        String message
) {}

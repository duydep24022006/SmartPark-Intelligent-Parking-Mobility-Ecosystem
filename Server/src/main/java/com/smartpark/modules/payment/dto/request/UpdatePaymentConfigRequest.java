package com.smartpark.modules.payment.dto.request;

import com.smartpark.modules.payment.dto.common.PaymentGatewayConfig;
import com.smartpark.modules.payment.dto.common.TopupDenominationConfig;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.util.List;

public record UpdatePaymentConfigRequest(
        @Size(max = 30, message = "Danh sách cổng thanh toán tối đa 30 mục")
        List<@Valid PaymentGatewayConfig> gateways,
        @Size(max = 30, message = "Danh sách mệnh giá nạp tối đa 30 mục")
        List<@Valid TopupDenominationConfig> denominations,
        Integer expectedVersion,
        @Size(max = 500, message = "Lý do cập nhật tối đa 500 ký tự")
        String reason
) {}

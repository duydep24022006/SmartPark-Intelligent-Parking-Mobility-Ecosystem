package com.smartpark.modules.marketing.dto.request;

import jakarta.validation.constraints.Max;

public record UpdateCampaignRequest(
        Boolean active,
        @Max(value = 100_000_000, message = "Giá trị giảm tối đa 100.000.000")
        Long discountValue,
        @Max(value = 100_000_000, message = "Mức giảm tối đa không vượt quá 100.000.000đ")
        Long maxDiscount,
        @Max(value = 1_000_000, message = "Giới hạn lượt dùng tối đa 1.000.000")
        Integer usageLimit
) {}

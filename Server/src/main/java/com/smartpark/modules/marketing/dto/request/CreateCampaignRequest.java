package com.smartpark.modules.marketing.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Instant;

public record CreateCampaignRequest(
        @NotBlank(message = "Mã chiến dịch không được để trống")
        @Size(max = 50, message = "Mã chiến dịch tối đa 50 ký tự")
        String code,
        @Size(max = CreateCampaignRequest.MAX_TITLE_LENGTH, message = CreateCampaignRequest.TITLE_TOO_LONG)
        String title,
        @Size(max = CreateCampaignRequest.MAX_PARTNER_NAME_LENGTH, message = CreateCampaignRequest.PARTNER_NAME_TOO_LONG)
        String partnerName,
        @NotBlank(message = "Loại giảm giá không được để trống")
        @Size(max = 30, message = "Loại giảm giá tối đa 30 ký tự")
        String discountType,
        @Max(value = 100_000_000, message = "Giá trị giảm tối đa 100.000.000")
        long discountValue,
        @Max(value = 100_000_000, message = "Mức giảm tối đa không vượt quá 100.000.000đ")
        Long maxDiscount,
        @Max(value = 1_000_000, message = "Giới hạn lượt dùng tối đa 1.000.000")
        Integer usageLimit,
        Instant validFrom,
        Instant validUntil,
        @Max(value = 3650, message = "Số ngày hiệu lực tối đa 3650 ngày")
        Integer validDays
) {
    public static final int MAX_TITLE_LENGTH = 150;
    public static final int MAX_PARTNER_NAME_LENGTH = 100;
    public static final String TITLE_TOO_LONG = "Tên chiến dịch tối đa 150 ký tự";
    public static final String PARTNER_NAME_TOO_LONG = "Tên đối tác tài trợ tối đa 100 ký tự";
}

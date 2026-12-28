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
        @Size(max = 200, message = "Tên chiến dịch tối đa 200 ký tự")
        String title,
        @Size(max = 150, message = "Tên đối tác tài trợ tối đa 150 ký tự")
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
) {}

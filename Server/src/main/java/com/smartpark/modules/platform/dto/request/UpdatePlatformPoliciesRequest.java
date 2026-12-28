package com.smartpark.modules.platform.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Size;

public record UpdatePlatformPoliciesRequest(
        @Max(value = 100, message = "Tỷ lệ hoa hồng tối đa 100%")
        double commissionRatePercent,
        @Max(value = 1440, message = "Thời gian giữ chỗ tối đa 1440 phút")
        int defaultHoldMinutes,
        @Max(value = 100_000_000, message = "Hạn mức trả sau mặc định tối đa 100.000.000đ")
        long defaultPostpaidLimitVnd,
        @Max(value = 365, message = "Số ngày khóa quá hạn tối đa 365 ngày")
        int overdueLockDays,
        boolean announcementActive,
        @Size(max = 500, message = "Thông báo hệ thống tối đa 500 ký tự")
        String systemAnnouncement,
        Integer expectedVersion,
        @Size(max = 500, message = "Lý do cập nhật chính sách tối đa 500 ký tự")
        String reason
) {}

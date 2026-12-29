package com.smartpark.modules.parking.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record RecordEntryRequest(
        @NotBlank(message = "Biển số xe vào không được để trống")
        @Size(max = 30, message = "Biển số xe tối đa 30 ký tự")
        String plate,
        @Size(max = 30, message = "Loại phương tiện tối đa 30 ký tự")
        String vehicleType,
        @Size(max = 250, message = "Ghi chú vị trí đỗ tối đa 250 ký tự")
        String parkingNote
) {
}

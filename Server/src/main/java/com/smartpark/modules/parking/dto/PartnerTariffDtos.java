package com.smartpark.modules.parking.dto;

import com.smartpark.common.domain.VehicleType;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import static com.smartpark.modules.parking.TariffNumericLimits.MAX_SAFE_VND;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.util.UUID;

public final class PartnerTariffDtos {
    private PartnerTariffDtos(){}
    public record DraftRequest(@NotNull VehicleType vehicleType,@NotNull @Positive @JsonDeserialize(using=StrictTariffIntegers.Int.class) Integer blockMinutes,
            @NotNull @PositiveOrZero @Max(MAX_SAFE_VND) @JsonDeserialize(using=StrictTariffIntegers.Vnd.class) Long priceVnd,@NotBlank @Size(min=5,max=300) String reason){}
    public record UpdateRequest(@NotNull @Positive @JsonDeserialize(using=StrictTariffIntegers.Int.class) Integer expectedBlockMinutes,@NotNull @PositiveOrZero @Max(MAX_SAFE_VND) @JsonDeserialize(using=StrictTariffIntegers.Vnd.class) Long expectedPriceVnd,
            @NotNull @Positive @JsonDeserialize(using=StrictTariffIntegers.Int.class) Integer blockMinutes,@NotNull @PositiveOrZero @Max(MAX_SAFE_VND) @JsonDeserialize(using=StrictTariffIntegers.Vnd.class) Long priceVnd,
            @NotBlank @Size(min=5,max=300) String reason){}
    public record PublishRequest(@NotNull @Positive @JsonDeserialize(using=StrictTariffIntegers.Int.class) Integer expectedBlockMinutes,@NotNull @PositiveOrZero @Max(MAX_SAFE_VND) @JsonDeserialize(using=StrictTariffIntegers.Vnd.class) Long expectedPriceVnd,
            @NotNull Instant effectiveFrom,@NotBlank @Size(min=5,max=300) String reason){}
    public record PreviewRequest(@NotNull Instant entryAt,@NotNull Instant exitAt){}
    public record ActivePreviewRequest(@NotNull VehicleType vehicleType,@NotNull Instant entryAt,@NotNull Instant exitAt){}
    public record Summary(UUID id,VehicleType vehicleType,int version,String status,Instant effectiveFrom,Instant effectiveTo,
            String ruleType,Integer blockMinutes,Long priceVnd,boolean supported,String unavailableReason){}
    public record Preview(UUID tariffId,VehicleType vehicleType,int version,Instant entryAt,Instant exitAt,long amountVnd,boolean simulation){}
}
package com.smartpark.modules.identity.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.UUID;

public final class StagingPrivilegedEmailOtpDtos {
    private StagingPrivilegedEmailOtpDtos(){}
    public record Request(
        @NotBlank @Size(max=254) String email,
        @NotBlank @Size(min=6,max=128) String password
    ) {}
    public record Login(
        @NotBlank @Size(max=254) String email,
        @NotBlank @Size(min=6,max=128) String password,
        @NotNull UUID challengeId,
        @NotBlank @Pattern(regexp="[0-9]{6}") String code,
        @Size(max=120) String deviceLabel
    ) {}
}

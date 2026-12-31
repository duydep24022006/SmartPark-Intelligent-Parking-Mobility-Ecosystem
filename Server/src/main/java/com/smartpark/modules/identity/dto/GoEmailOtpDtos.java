package com.smartpark.modules.identity.dto;

import jakarta.validation.constraints.*;
import java.util.UUID;

public final class GoEmailOtpDtos {
    private GoEmailOtpDtos() {}
    public enum PublicPurpose { REGISTRATION, PASSWORD_RESET, LOGIN }
    public record Request(@NotBlank @Size(max=254) String email, @NotNull PublicPurpose purpose,
                          Boolean consentAccepted, UUID consentPolicyId, @Positive Integer consentVersion) {}
    public record Accepted(String status, UUID challengeId, int expiresInSeconds, int retryAfterSeconds) {}
    public record Policy(UUID policyId, int version, String title, String text) {}
    public record Register(@NotNull UUID challengeId, @NotBlank @Size(max=254) String email,
                           @NotBlank @Pattern(regexp="[0-9]{6}") String code,
                           @NotBlank @Size(max=150) String fullName, @Size(max=20) String phone,
                           @NotBlank @Size(min=8,max=72) String password,
                           @NotNull Boolean consentAccepted, @NotNull UUID consentPolicyId,
                           @NotNull @Positive Integer consentVersion) {}
    public record Reset(@NotNull UUID challengeId, @NotBlank @Size(max=254) String email,
                        @NotBlank @Pattern(regexp="[0-9]{6}") String code,
                        @NotBlank @Size(min=8,max=72) String newPassword) {}
    public record Login(@NotNull UUID challengeId, @NotBlank @Size(max=254) String email,
                        @NotBlank @Pattern(regexp="[0-9]{6}") String code,
                        @Size(max=120) String deviceLabel) {}
    public record PasswordLoginRequest(@NotBlank @Size(max=254) String email,
                                       @NotBlank @Size(max=128) String password) {}
    public record PasswordLoginVerify(@NotNull UUID challengeId,@NotBlank @Size(max=254) String email,
                                      @NotBlank @Size(max=128) String password,
                                      @NotBlank @Pattern(regexp="[0-9]{6}") String code,
                                      @Size(max=120) String deviceLabel) {}
    public record EnrollmentRequest(@NotBlank @Size(max=128) String currentPassword) {}
    public record EnrollmentComplete(@NotNull UUID challengeId, @NotBlank @Pattern(regexp="[0-9]{6}") String code,
                                     @NotBlank @Size(max=128) String currentPassword) {}
    public record EnrollmentStatus(boolean verified, String email) {}
    public record Status(String status) {}
}
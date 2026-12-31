package com.smartpark.modules.wallet.service;

import com.smartpark.modules.wallet.dto.request.CreateTopupOrderRequest;
import jakarta.validation.Validation;
import org.junit.jupiter.api.Test;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;

class MomoTopupContractTest {
    @Test
    void acceptsBothNamedProvidersButNotArbitraryProvider() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            var packageId = UUID.randomUUID();
            assertThat(validator.validate(new CreateTopupOrderRequest("VNPAY", packageId))).isEmpty();
            assertThat(validator.validate(new CreateTopupOrderRequest("MOMO", packageId))).isEmpty();
            assertThat(validator.validate(new CreateTopupOrderRequest("UNKNOWN", packageId))).isNotEmpty();
            assertThat(validator.validate(new CreateTopupOrderRequest("MOMO", null))).isNotEmpty();
        }
    }
}

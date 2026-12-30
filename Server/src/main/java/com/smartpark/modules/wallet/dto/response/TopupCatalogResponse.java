package com.smartpark.modules.wallet.dto.response;

import java.util.List;

public record TopupCatalogResponse(List<TopupChannelResponse> channels, List<TopupPackageResponse> packages) {}

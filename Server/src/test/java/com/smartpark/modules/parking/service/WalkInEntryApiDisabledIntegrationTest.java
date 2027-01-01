package com.smartpark.modules.parking.service;

import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;
import java.util.Map;

@TestPropertySource(properties="smartpark.test.walkin-entry-api-disabled=true")
class WalkInEntryApiDisabledIntegrationTest extends BookedEntryApiIntegrationTest {
    @Test void ordinaryApiAbsentByDefault()throws Exception{
        call("/api/v1/me/lots/"+lot+"/walk-in-entry-qr",driverToken,null,404);
        call("/api/v1/partner/lots/"+lot+"/walk-in-entry-qr/verify",guardToken,Map.of("qrToken",raw),404);
        call("/api/v1/partner/lots/"+lot+"/walk-in-entry/confirm",guardToken,Map.of("entryQr",raw),404);
    }
    @Test void photoApiAbsentByDefault()throws Exception{
        String path="/api/v1/partner/lots/"+lot+"/gates/"+gate+"/walk-in-entry-evidence";
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path)
                .header("Authorization","Bearer "+guardToken).contentType("image/jpeg").content(new byte[]{1}))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNotFound());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(path+"/"+java.util.UUID.randomUUID())
                .header("Authorization","Bearer "+guardToken))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNotFound());
    }
    @Test void gateDirectoryAbsentByDefault()throws Exception{
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/v1/partner/lots/"+lot+"/walk-in-entry/gates")
                .header("Authorization","Bearer "+guardToken))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNotFound());
    }
    @Test void ordinaryBaseEstimateAbsentByDefault()throws Exception{
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(
                "/api/v1/partner/lots/"+lot+"/sessions/"+java.util.UUID.randomUUID()+"/walk-in-base-estimate")
                .header("Authorization","Bearer "+guardToken))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNotFound());
    }

}

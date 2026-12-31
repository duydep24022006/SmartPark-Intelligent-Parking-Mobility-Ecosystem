package com.smartpark.modules.wallet.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.modules.wallet.dto.request.MomoIpnRequest;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import com.fasterxml.jackson.databind.JsonNode;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.*;

class MomoSandboxTest {
    private static final ObjectMapper MAPPER=new ObjectMapper();
    private static final String PARTNER="LOCAL_MOCK", ACCESS="localmock", SECRET=UUID.randomUUID().toString();
    private static final String CODE="11111111-1111-4111-8111-111111111111", URL="https://test-payment.momo.vn/v2/gateway/pay?mock=1";
    private static final String REDIRECT="https://example.invalid/topup", IPN="https://example.invalid/ipn";
    private static final long AMOUNT=100000;

    private static String sign(String text) {
        try {
            Mac mac=Mac.getInstance("HmacSHA256"); mac.init(new SecretKeySpec(SECRET.getBytes(UTF_8),"HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(text.getBytes(UTF_8)));
        } catch (Exception e) { throw new AssertionError(e); }
    }

    private static MomoSandbox gateway(boolean optIn,String profile,Function<Map<String,Object>,JsonNode> mock) {
        MockEnvironment env=new MockEnvironment(); env.setActiveProfiles(profile);
        return new MomoSandbox(env,optIn,PARTNER,ACCESS,SECRET,REDIRECT,IPN,mock);
    }

    private static JsonNode response(String url,String code,long amount,int result) {
        var body=MAPPER.createObjectNode();
        body.put("partnerCode",PARTNER).put("requestId",code).put("orderId",code).put("amount",amount)
            .put("resultCode",result).put("responseTime",123456789L).put("message","OK").put("payUrl",url);
        body.put("signature",sign("accessKey="+ACCESS+"&amount="+amount+"&message=OK&orderId="+code
                +"&partnerCode="+PARTNER+"&payUrl="+url+"&requestId="+code+"&responseTime=123456789&resultCode="+result));
        return body;
    }

    @Test void defaultAndNonlocalProfilesNeverCallTransport() {
        var calls=new AtomicInteger(); Function<Map<String,Object>,JsonNode> mock=p->{calls.incrementAndGet(); return response(URL,CODE,AMOUNT,0);};
        for(var g:java.util.List.of(gateway(false,"test",mock),gateway(true,"prod",mock),gateway(true,"staging",mock))) {
            assertThat(g.enabled()).isFalse(); assertThatThrownBy(()->g.checkout(CODE,AMOUNT)).isInstanceOf(ApiException.class);
        }
        assertThat(calls.get()).isZero();
    }

    @Test void stableLocalMockCreateIsNotSettlement() {
        var first=new java.util.concurrent.atomic.AtomicReference<Map<String,Object>>();
        var g=gateway(true,"test",p->{
            assertThat(p.get("requestType")).isEqualTo("captureWallet");
            assertThat(p.get("orderId")).isEqualTo(CODE); assertThat(p.get("requestId")).isEqualTo(CODE);
            assertThat(p.get("amount")).isEqualTo(AMOUNT); assertThat(p.get("autoCapture")).isEqualTo(true);
            var expected=sign("accessKey="+ACCESS+"&amount="+AMOUNT+"&extraData=&ipnUrl="+IPN
                    +"&orderId="+CODE+"&orderInfo=SmartPark Sandbox "+CODE+"&partnerCode="+PARTNER
                    +"&redirectUrl="+REDIRECT+"&requestId="+CODE+"&requestType=captureWallet");
            assertThat(expected.equals(p.get("signature"))).isTrue();
            if(first.get()==null) first.set(p); else assertThat(first.get().equals(p)).isTrue();
            return response(URL,CODE,AMOUNT,0);
        });
        assertThat(g.enabled()).isTrue(); assertThat(g.checkout(CODE,AMOUNT)).isEqualTo(URL);
        assertThat(g.checkout(CODE,AMOUNT)).isEqualTo(URL);
    }

    @Test void unavailableOrInconsistentMockResponseDoesNotReturnCheckout() {
        for(var response:java.util.List.of(response(URL,CODE,AMOUNT+1,0),response(URL,"different",AMOUNT,0),
                response(URL,CODE,AMOUNT,7000),response("https://example.invalid/payment",CODE,AMOUNT,0))) {
            var g=gateway(true,"test",p->response);
            assertThatThrownBy(()->g.checkout(CODE,AMOUNT)).isInstanceOfSatisfying(ApiException.class,
                    e->assertThat(e.errorCode()).isEqualTo(ErrorCode.DEPENDENCY_UNAVAILABLE));
        }
    }

    @Test void validSyntheticIpnHasBoundIntentAndIntegralAmount() {
        var json=JsonNodeFactory.instance;
        var data="accessKey="+ACCESS+"&amount="+AMOUNT+"&extraData=&message=OK&orderId="+CODE
                +"&orderInfo=SmartPark Sandbox "+CODE+"&orderType=momo_wallet&partnerCode="+PARTNER
                +"&payType=webApp&requestId="+CODE+"&responseTime=123456789&resultCode=0&transId=1234";
        var g=gateway(true,"test",p->{throw new AssertionError("no provider I/O");});
        var valid=new MomoIpnRequest(PARTNER,CODE,CODE,json.numberNode(AMOUNT),"SmartPark Sandbox "+CODE,"momo_wallet",
                json.numberNode(1234),json.numberNode(0),"OK","webApp",json.numberNode(123456789),"",sign(data));
        assertThat(g.verified(valid)).isTrue();
        var wrongType=new MomoIpnRequest(PARTNER,CODE,CODE,json.numberNode(AMOUNT+0.5),valid.orderInfo(),valid.orderType(),
                valid.transId(),valid.resultCode(),valid.message(),valid.payType(),valid.responseTime(),valid.extraData(),valid.signature());
        assertThat(g.verified(wrongType)).isFalse();
    }
    @Test void onlyDedicatedStagingProfileAndExactBffCallbackCanOptIn() {
        String origin="https://momo-demo.example.invalid";
        for (String[] profiles:java.util.List.of(new String[]{"prod","staging","staging-demo"},
                new String[]{"prod","staging"},new String[]{"prod"},new String[]{"prod","staging","staging-demo","dev"},
                new String[]{"prod","staging","staging-demo","production"})) {
            MockEnvironment env=new MockEnvironment(); env.setActiveProfiles(profiles);
            env.setProperty("smartpark.momo.sandbox.dedicated-demo.enabled","true");
            env.setProperty("smartpark.momo.sandbox.dedicated-demo.origin",origin);
            var valid=new MomoSandbox(env,true,PARTNER,ACCESS,SECRET,origin+"/topup",
                    origin+"/api/backend/api/v1/public/momo/ipn",x->{throw new AssertionError("no network");});
            assertThat(valid.enabled()).isEqualTo(profiles.length==3);
            var direct=new MomoSandbox(env,true,PARTNER,ACCESS,SECRET,origin+"/topup",
                    origin+"/api/v1/public/momo/ipn",x->{throw new AssertionError("no network");});
            assertThat(direct.enabled()).isFalse();
            env.setProperty("smartpark.momo.sandbox.dedicated-demo.enabled","false");
            assertThat(new MomoSandbox(env,true,PARTNER,ACCESS,SECRET,origin+"/topup",
                    origin+"/api/backend/api/v1/public/momo/ipn",x->{throw new AssertionError("no network");}).enabled()).isFalse();
        }
    }
}

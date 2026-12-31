package com.smartpark.modules.wallet.service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartpark.common.api.ApiException;
import com.smartpark.modules.wallet.dto.request.MomoIpnRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Function;

import static com.smartpark.common.api.ErrorCode.DEPENDENCY_UNAVAILABLE;
import static java.nio.charset.StandardCharsets.UTF_8;

/** MoMo's hosted one-time Sandbox checkout only; explicit opt-in, never production. */
@Component
public class MomoSandbox {
    private static final String HOST = "test-payment.momo.vn";
    private static final URI CREATE = URI.create("https://" + HOST + "/v2/gateway/api/create");
    private final String partner, access, secret, redirect, ipn;
    private final boolean enabled, dedicatedDemo;
    private final Function<Map<String,Object>, JsonNode> transport;

    @Autowired
    MomoSandbox(Environment env, ObjectMapper mapper,
                @Value("${smartpark.momo.sandbox.enabled:false}") boolean optIn,
                @Value("${smartpark.momo.sandbox.partner-code:}") String partner,
                @Value("${smartpark.momo.sandbox.access-key:}") String access,
                @Value("${smartpark.momo.sandbox.secret-key:}") String secret,
                @Value("${smartpark.momo.sandbox.redirect-url:}") String redirect,
                @Value("${smartpark.momo.sandbox.ipn-url:}") String ipn) {
        this(env, optIn, partner, access, secret, redirect, ipn, httpTransport(mapper));
    }

    MomoSandbox(Environment env, boolean optIn, String partner, String access, String secret,
                String redirect, String ipn, Function<Map<String,Object>, JsonNode> transport) {
        this.partner=partner; this.access=access; this.secret=secret; this.redirect=redirect; this.ipn=ipn;
        this.transport=transport;
        dedicatedDemo=env.acceptsProfiles(Profiles.of("prod & staging & staging-demo & !dev & !test & !production"))
                && env.getProperty("smartpark.momo.sandbox.dedicated-demo.enabled",Boolean.class,false)
                && dedicatedUrls(env.getProperty("smartpark.momo.sandbox.dedicated-demo.origin",""),redirect,ipn);
        enabled=optIn && (dedicatedDemo || env.acceptsProfiles(Profiles.of("(dev | test) & !prod & !production & !staging & !staging-demo")))
                && partner.matches("[A-Za-z0-9_-]{1,50}") && access.matches("[A-Za-z0-9_-]{1,128}")
                && !secret.isBlank() && https(redirect, null) && https(ipn, null);
    }

    boolean enabled() { return enabled; }
    boolean dedicatedDemo() { return dedicatedDemo; }

    // The dedicated frontend is distinct from normal Go; callbacks enter only via the existing BFF.
    private static boolean dedicatedUrls(String origin,String redirect,String ipn) {
        try {
            URI u=URI.create(origin);
            return https(origin,null) && u.getHost().startsWith("momo-demo.")
                    && u.getPath().isEmpty() && u.getQuery()==null
                    && redirect.equals(origin+"/topup")
                    && ipn.equals(origin+"/api/backend/api/v1/public/momo/ipn");
        } catch (IllegalArgumentException invalid) { return false; }
    }

    /** Only integrity fingerprint stored; no secret, signed URL or personal data. */
    String configurationFingerprint() {
        return sign((dedicatedDemo?"momo-dedicated-demo-v1\n":"momo-local-v1\n") + partner + "\n" + access + "\n" + redirect + "\n" + ipn);
    }

    static String orderInfo(String code) { return "SmartPark Sandbox " + code; }

    String checkout(String code, long amount) {
        if (!enabled) throw unavailable();
        Map<String,Object> payload = new LinkedHashMap<>();
        payload.put("partnerCode",partner); payload.put("requestId",code); payload.put("orderId",code);
        payload.put("amount",amount); payload.put("orderInfo",orderInfo(code));
        payload.put("redirectUrl",redirect); payload.put("ipnUrl",ipn); payload.put("requestType","captureWallet");
        payload.put("extraData",""); payload.put("lang","vi"); payload.put("autoCapture",true);
        payload.put("signature",sign("accessKey="+access+"&amount="+amount+"&extraData=&ipnUrl="+ipn
                +"&orderId="+code+"&orderInfo="+orderInfo(code)+"&partnerCode="+partner
                +"&redirectUrl="+redirect+"&requestId="+code+"&requestType=captureWallet"));
        JsonNode response = transport.apply(Map.copyOf(payload));
        if (response==null || !response.isObject() || !same(response,"partnerCode",partner)
                || !same(response,"requestId",code) || !same(response,"orderId",code)
                || !integer(response.get("amount"),amount) || !integer(response.get("resultCode"),0)
                || !positiveLong(response.get("responseTime"))) throw unavailable();
        JsonNode url=response.get("payUrl"), message=response.get("message"), signature=response.get("signature");
        if (url==null || !url.isTextual() || !https(url.textValue(),HOST) || url.textValue().length()>4096
                || message==null || !message.isTextual() || message.textValue().length()>1024
                || signature==null || !signature.isTextual()) throw unavailable();
        String data="accessKey="+access+"&amount="+amount+"&message="+message.textValue()+"&orderId="+code
                +"&partnerCode="+partner+"&payUrl="+url.textValue()+"&requestId="+code
                +"&responseTime="+response.get("responseTime").longValue()+"&resultCode=0";
        if (!validSignature(data,signature.textValue())) throw unavailable();
        return url.textValue();
    }

    boolean verified(MomoIpnRequest p) {
        if (!enabled || p==null || !partner.equals(p.partnerCode()) || p.orderId()==null
                || !p.orderId().matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}") || !p.orderId().equals(p.requestId())
                || !orderInfo(p.orderId()).equals(p.orderInfo()) || !"momo_wallet".equals(p.orderType())
                || !"".equals(p.extraData()) || !positiveLong(p.amount()) || p.amount().longValue()>50_000_000
                || !nonnegativeLong(p.transId()) || !nonnegativeLong(p.resultCode()) || !p.resultCode().canConvertToInt()
                || !positiveLong(p.responseTime()) || p.message()==null || p.payType()==null
                || (p.resultCode().intValue()==0 && p.transId().longValue()==0)) return false;
        String data="accessKey="+access+"&amount="+p.amount().longValue()+"&extraData="+p.extraData()
                +"&message="+p.message()+"&orderId="+p.orderId()+"&orderInfo="+p.orderInfo()
                +"&orderType="+p.orderType()+"&partnerCode="+p.partnerCode()+"&payType="+p.payType()
                +"&requestId="+p.requestId()+"&responseTime="+p.responseTime().longValue()
                +"&resultCode="+p.resultCode().intValue()+"&transId="+p.transId().longValue();
        return validSignature(data,p.signature());
    }

    private static boolean same(JsonNode object,String name,String value) {
        JsonNode node=object.get(name); return node!=null && node.isTextual() && value.equals(node.textValue());
    }
    private static boolean integer(JsonNode n,long value) { return nonnegativeLong(n) && n.longValue()==value; }
    private static boolean positiveLong(JsonNode n) { return nonnegativeLong(n) && n.longValue()>0; }
    private static boolean nonnegativeLong(JsonNode n) {
        return n!=null && n.isIntegralNumber() && n.canConvertToLong() && n.longValue()>=0;
    }
    private static boolean https(String value,String host) {
        try {
            URI uri=URI.create(value);
            return "https".equals(uri.getScheme()) && uri.getHost()!=null
                    && (host==null || host.equalsIgnoreCase(uri.getHost())) && uri.getPort()==-1
                    && uri.getUserInfo()==null && uri.getFragment()==null;
        } catch (IllegalArgumentException invalid) { return false; }
    }
    private boolean validSignature(String data,String signature) {
        return signature!=null && signature.matches("[a-fA-F0-9]{64}")
                && MessageDigest.isEqual(HexFormat.of().parseHex(sign(data)),HexFormat.of().parseHex(signature));
    }
    private String sign(String data) {
        try {
            Mac mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(UTF_8),"HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(data.getBytes(UTF_8)));
        } catch (GeneralSecurityException invalid) { throw unavailable(); }
    }
    private static ApiException unavailable() { return new ApiException(DEPENDENCY_UNAVAILABLE); }
    private static Function<Map<String,Object>,JsonNode> httpTransport(ObjectMapper mapper) {
        HttpClient client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10))
                .followRedirects(HttpClient.Redirect.NEVER).build();
        return body -> {
            CompletableFuture<HttpResponse<byte[]>> pending=null;
            try {
                var request=HttpRequest.newBuilder(CREATE).timeout(Duration.ofSeconds(35))
                        .header("Content-Type","application/json").header("Accept","application/json")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(mapper.writeValueAsBytes(body))).build();
                pending=client.sendAsync(request,info -> new LimitedBody());
                var response=pending.get(35,TimeUnit.SECONDS);
                if (response.statusCode()<200 || response.statusCode()>=300) throw unavailable();
                return mapper.reader().with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                        .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(response.body());
            } catch (InterruptedException interrupted) {
                if (pending!=null) pending.cancel(true);
                Thread.currentThread().interrupt(); throw unavailable();
            } catch (TimeoutException timeout) {
                if (pending!=null) pending.cancel(true);
                throw unavailable();
            } catch (IOException | ExecutionException | IllegalArgumentException invalid) { throw unavailable(); }
        };
    }

    /** Bounds response buffering before parsing, including a chunked response. */
    private static final class LimitedBody implements HttpResponse.BodySubscriber<byte[]> {
        private final HttpResponse.BodySubscriber<byte[]> bytes=HttpResponse.BodySubscribers.ofByteArray();
        private Flow.Subscription subscription;
        private long remaining=65_536;
        private boolean finished;
        @Override public CompletionStage<byte[]> getBody() { return bytes.getBody(); }
        @Override public void onSubscribe(Flow.Subscription s) { subscription=s; bytes.onSubscribe(s); }
        @Override public void onNext(List<ByteBuffer> items) {
            if (finished) return;
            for (var item:items) remaining-=item.remaining();
            if (remaining<0) {
                finished=true; subscription.cancel(); bytes.onError(new IOException("Provider response too large"));
            } else bytes.onNext(items);
        }
        @Override public void onError(Throwable error) { if (!finished) { finished=true; bytes.onError(error); } }
        @Override public void onComplete() { if (!finished) { finished=true; bytes.onComplete(); } }
    }
}

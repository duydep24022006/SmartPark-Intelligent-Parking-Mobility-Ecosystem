package com.smartpark.modules.wallet.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;
import org.springframework.util.MultiValueMap;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.net.URI;
import java.net.URLEncoder;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.HexFormat;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;

import static java.nio.charset.StandardCharsets.UTF_8;

@Component
public class VnpaySandbox {
    private static final String LEGACY_PAY = "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html";
    private static final String TEST_PAY = "https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html";
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("yyyyMMddHHmmss")
            .withZone(ZoneId.of("Asia/Ho_Chi_Minh"));
    private final String merchant;
    private final String secret;
    private final String returnUrl;
    private final String checkoutEndpoint;
    private final boolean enabled;
    private final boolean dedicatedDemo;

    VnpaySandbox(Environment env, @Value("${smartpark.vnpay.merchant:}") String merchant,
                 @Value("${smartpark.vnpay.secret:}") String secret,
                 @Value("${smartpark.vnpay.return-url:}") String returnUrl) {
        this.merchant = merchant;
        this.secret = secret;
        this.returnUrl = returnUrl;
        String configuredEndpoint=env.getProperty("smartpark.vnpay.sandbox.checkout-url","");
        checkoutEndpoint=configuredEndpoint.isEmpty()?LEGACY_PAY:configuredEndpoint;
        dedicatedDemo = env.acceptsProfiles(Profiles.of("prod & staging & staging-demo & !dev & !test & !production"))
                && env.getProperty("smartpark.vnpay.sandbox.enabled",Boolean.class,false)
                && env.getProperty("smartpark.vnpay.sandbox.dedicated-demo.enabled",Boolean.class,false)
                && validCheckout(configuredEndpoint)
                && dedicatedReturn(env.getProperty("smartpark.vnpay.sandbox.dedicated-demo.origin",""),returnUrl);
        boolean local = env.acceptsProfiles(Profiles.of("(dev | test) & !prod & !production & !staging & !staging-demo"));
        enabled = (dedicatedDemo || local) && merchant.matches("[A-Za-z0-9]{8}")
                && !secret.isBlank() && validReturn(returnUrl) && validCheckout(checkoutEndpoint);
    }

    private static boolean validCheckout(String url) { return LEGACY_PAY.equals(url)||TEST_PAY.equals(url); }

    private boolean validReturn(String value) {
        try {
            URI uri = URI.create(value);
            return "https".equals(uri.getScheme()) && uri.getHost() != null
                    && uri.getPort() == -1 && uri.getUserInfo() == null && uri.getFragment() == null;
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    private boolean dedicatedReturn(String origin,String configuredReturn) {
        try {
            URI uri=URI.create(origin);
            return validReturn(origin) && uri.getHost().startsWith("vnpay-demo.")
                    && uri.getPath().isEmpty() && uri.getQuery()==null
                    && configuredReturn.equals(origin+"/topup");
        } catch (IllegalArgumentException invalid) { return false; }
    }

    boolean dedicatedDemo() { return dedicatedDemo; }

    /** Integrity binding only: never persist provider secrets or signed checkout URLs. */
    String configurationFingerprint() {
        return HexFormat.of().formatHex(sign((dedicatedDemo?"vnpay-dedicated-demo-v1\n":"vnpay-local-v1\n")+merchant+"\n"+returnUrl+"\n"+checkoutEndpoint));
    }

    static boolean validAmount(long amount) { return amount>=10_000 && amount<=50_000_000; }
    static String scaledAmount(long amount) {
        if (!validAmount(amount)) throw new IllegalArgumentException("Unsupported VNPAY amount");
        return Long.toString(Math.multiplyExact(amount,100));
    }

    boolean enabled() {
        return enabled;
    }

    String checkout(String code, long amount, Instant created, Instant expires, String ip) {
        if (!enabled || !validAmount(amount)) throw new IllegalStateException("VNPAY Sandbox unavailable");
        var fields = new TreeMap<String,String>();
        fields.put("vnp_Version","2.1.0");
        fields.put("vnp_Command","pay");
        fields.put("vnp_TmnCode",merchant);
        fields.put("vnp_Amount",scaledAmount(amount));
        fields.put("vnp_CurrCode","VND");
        fields.put("vnp_TxnRef",code);
        fields.put("vnp_OrderInfo","SmartPark " + code);
        fields.put("vnp_OrderType","other");
        fields.put("vnp_Locale","vn");
        fields.put("vnp_IpAddr",ip);
        fields.put("vnp_ReturnUrl",returnUrl);
        fields.put("vnp_CreateDate",TIME.format(created));
        fields.put("vnp_ExpireDate",TIME.format(expires));
        String query = canonical(fields);
        return checkoutEndpoint + "?" + query + "&vnp_SecureHash=" + HexFormat.of().formatHex(sign(query));
    }

    boolean verified(MultiValueMap<String,String> input) {
        if (!enabled || input.size()>32 || input.entrySet().stream().anyMatch(e -> !e.getKey().matches("vnp_[A-Za-z0-9]{1,48}")
                || e.getValue().size()!=1 || e.getValue().getFirst()==null || e.getValue().getFirst().length()>512)) return false;
        var fields = new TreeMap<>(input.toSingleValueMap());
        String hash = fields.remove("vnp_SecureHash");
        fields.remove("vnp_SecureHashType");
        // VNPAY 2.1.0 IPN may omit CurrCode. This merchant only issues VND orders.
        return merchant.equals(fields.get("vnp_TmnCode")) && "VND".equals(fields.getOrDefault("vnp_CurrCode","VND"))
                && hash != null && hash.matches("[a-fA-F0-9]{128}")
                && MessageDigest.isEqual(sign(canonical(fields)),HexFormat.of().parseHex(hash));
    }

    private String canonical(Map<String,String> sorted) {
        return sorted.entrySet().stream().filter(e -> !e.getValue().isEmpty())
                .map(e -> e.getKey()+"="+URLEncoder.encode(e.getValue(),UTF_8)).collect(Collectors.joining("&"));
    }

    private byte[] sign(String query) {
        try {
            Mac mac = Mac.getInstance("HmacSHA512");
            mac.init(new SecretKeySpec(secret.getBytes(UTF_8),"HmacSHA512"));
            return mac.doFinal(query.getBytes(UTF_8));
        } catch (GeneralSecurityException unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }
}

package com.smartpark.modules.parking.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;

/**
 * Dedicated private bucket in the evidence-only project. The Supabase secret key
 * bypasses RLS; it is server-only, not a bucket-scoped credential.
 */
@Component
public final class SupabaseGateEvidenceStore implements GateEvidenceStore {
    private static final String BUCKET = "gate-evidence";
    private static final String KEY_PATTERN = "gate-v1/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.jpg";
    private final URI base;
    private final String secret;
    private final HttpClient client;

    @Autowired
    public SupabaseGateEvidenceStore(
            @Value("${smartpark.gate-evidence.enabled:false}") boolean enabled,
            @Value("${smartpark.gate-evidence.project-ref:}") String projectRef,
            @Value("${smartpark.gate-evidence.secret-key:}") String secret) {
        this(enabled ? trustedBase(projectRef) : null, enabled ? checkedSecret(secret) : null,
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
                        .followRedirects(HttpClient.Redirect.NEVER).build());
    }

    // Package-private test seam for local synthetic HTTP only; no configurable URL in production.
    SupabaseGateEvidenceStore(URI base, String secret, HttpClient client) {
        this.base = base;
        this.secret = secret;
        this.client = client;
    }

    static URI trustedBase(String ref) {
        if (ref == null || !ref.matches("[a-z0-9]{20}")) {
            throw new IllegalStateException("Invalid evidence storage project reference");
        }
        return URI.create("https://" + ref + ".supabase.co/storage/v1/");
    }

    private static String checkedSecret(String key) {
        if (key == null || !key.matches("sb_secret_[A-Za-z0-9_-]{20,200}")) {
            throw new IllegalStateException("Missing dedicated evidence storage secret key");
        }
        return key;
    }

    private HttpRequest.Builder request(String path) {
        if (base == null || secret == null) throw unavailable();
        return HttpRequest.newBuilder(base.resolve(path)).timeout(Duration.ofSeconds(10))
                .header("apikey", secret).header("Cache-Control", "no-store");
    }

    private static void checkKey(String key) {
        if (key == null || !key.matches(KEY_PATTERN)) throw unavailable();
    }

    private void requirePrivateBucket() {
        var response = send(request("bucket/" + BUCKET).GET().build(),8192);
        if (response.statusCode()!=200) throw unavailable();
        try {
            var json=new ObjectMapper().readTree(response.body());
            if (json == null || !json.isObject()) throw unavailable();
            var limit=json.path("file_size_limit");
            var types=json.path("allowed_mime_types");
            if (!BUCKET.equals(json.path("id").asText()) || !BUCKET.equals(json.path("name").asText())
                    || !json.path("public").isBoolean() || json.path("public").asBoolean()
                    || !limit.isIntegralNumber() || limit.asLong()<1 || limit.asLong()>GateEvidenceImage.MAX_BYTES
                    || !types.isArray() || types.size()!=1 || !"image/jpeg".equals(types.get(0).asText())) {
                throw unavailable();
            }
        } catch (java.io.IOException e) { throw unavailable(); }
    }

    @Override
    public void putIfAbsent(String key, byte[] jpeg) {
        checkKey(key);
        if (jpeg.length == 0 || jpeg.length > GateEvidenceImage.MAX_BYTES) throw unavailable();
        requirePrivateBucket();
        var response = send(request("object/" + BUCKET + "/" + key)
                .header("Content-Type", "image/jpeg").header("x-upsert", "false")
                .POST(HttpRequest.BodyPublishers.ofByteArray(jpeg)).build(), 8192);
        int code = response.statusCode();
        // Supabase may use 400 for an already existing object. The service verifies exact
        // remote bytes even on a successful PUT; no arbitrary status is accepted as READY.
        if ((code >= 200 && code < 300) || code == 409 || code == 400) return;
        throw unavailable();
    }

    @Override
    public Optional<byte[]> read(String key) {
        checkKey(key);
        requirePrivateBucket();
        var response = send(request("object/authenticated/" + BUCKET + "/" + key).GET().build(),
                GateEvidenceImage.MAX_BYTES);
        if (response.statusCode() == 404 || exactLegacyNotFound(response)) return Optional.empty();
        if (response.statusCode() != 200
                || !response.headers().firstValue("Content-Type").orElse("").equalsIgnoreCase("image/jpeg")
                || response.body().length == 0) throw unavailable();
        return Optional.of(response.body());
    }

    @Override
    public void delete(String key) {
        checkKey(key);
        requirePrivateBucket();
        // Supabase remove request; only the internally validated exact key (no listing or prefix deletion).
        String body = "{\"prefixes\":[\"" + key + "\"]}";
        var response = send(request("object/" + BUCKET)
                .header("Content-Type", "application/json")
                .method("DELETE", HttpRequest.BodyPublishers.ofString(body)).build(), 8192);
        if (response.statusCode() < 200 || response.statusCode() >= 300) throw unavailable();
        // Confirm absence without downloading image bytes. An ambiguous status retains quota.
        var absent = send(request("object/authenticated/" + BUCKET + "/" + key)
                .method("HEAD", HttpRequest.BodyPublishers.noBody()).build(),8192);
        if (absent.statusCode()==404) return;
        // Hosted Supabase has been verified to return 400 for a HEAD on a missing
        // object; a generic 400 alone does NOT prove absence. Confirm by exact,
        // bounded metadata search of this one managed basename in its fixed parent.
        if (absent.statusCode()!=400 || !exactMetadataAbsence(key)) throw unavailable();
    }

    private static boolean jsonResponse(HttpResponse<byte[]> response) {
        return "application/json".equalsIgnoreCase(response.headers().firstValue("Content-Type")
                .orElse("").split(";",2)[0].trim());
    }

    private static boolean exactLegacyNotFound(HttpResponse<byte[]> response) {
        if (response.statusCode()!=400 || !jsonResponse(response)) return false;
        try {
            var value=new ObjectMapper().readTree(response.body());
            return value!=null && value.isObject() && value.path("statusCode").isTextual()
                    && "404".equals(value.path("statusCode").asText())
                    && "not_found".equals(value.path("error").asText())
                    && "Object not found".equals(value.path("message").asText());
        } catch (java.io.IOException e) { return false; }
    }

    private boolean exactMetadataAbsence(String key) {
        checkKey(key);
        String basename=key.substring("gate-v1/".length());
        // Validated UUID basename only: never pass client data or a broad prefix to list.
        String filter="{\"prefix\":\"gate-v1\",\"search\":\""+basename+"\",\"limit\":1}";
        var response=send(request("object/list/"+BUCKET)
                .header("Content-Type","application/json")
                .POST(HttpRequest.BodyPublishers.ofString(filter)).build(),8192);
        if (response.statusCode()!=200 || !jsonResponse(response)) return false;
        try {
            var value=new ObjectMapper().readTree(response.body());
            return value!=null && value.isArray() && value.isEmpty();
        } catch (java.io.IOException e) { return false; }
    }
    private HttpResponse<byte[]> send(HttpRequest request, int limit) {
        var future = client.sendAsync(request, info -> new BoundedBody(limit));
        try { return future.get(12, TimeUnit.SECONDS); }
        catch (InterruptedException e) { future.cancel(true); Thread.currentThread().interrupt(); throw unavailable(); }
        catch (Exception e) { future.cancel(true); throw unavailable(); }
    }

    /** Bounds provider body before allocating beyond limit, including error responses. */
    private static final class BoundedBody implements HttpResponse.BodySubscriber<byte[]> {
        private final CompletableFuture<byte[]> result = new CompletableFuture<>();
        private final ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        private final int max;
        private Flow.Subscription subscription;
        BoundedBody(int max) { this.max = max; }
        @Override public CompletionStage<byte[]> getBody() { return result; }
        @Override public void onSubscribe(Flow.Subscription s) { subscription = s; s.request(1); }
        @Override public void onNext(List<ByteBuffer> chunks) {
            for (var chunk : chunks) {
                if (chunk.remaining() > max - buffer.size()) {
                    subscription.cancel(); result.completeExceptionally(new IllegalStateException("Storage response too large")); return;
                }
                byte[] bytes = new byte[chunk.remaining()]; chunk.get(bytes); buffer.writeBytes(bytes);
            }
            subscription.request(1);
        }
        @Override public void onError(Throwable t) { result.completeExceptionally(t); }
        @Override public void onComplete() { result.complete(buffer.toByteArray()); }
    }

    private static ApiException unavailable() {
        return new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE, "Kho ảnh tạm thời không khả dụng, vui lòng thử lại");
    }
}

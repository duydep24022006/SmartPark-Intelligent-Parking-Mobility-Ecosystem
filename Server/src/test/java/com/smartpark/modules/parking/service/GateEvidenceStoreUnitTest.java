package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import java.awt.Color;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.*;

class GateEvidenceStoreUnitTest {
    @Test void disabledFeatureNeverTouchesAuthorizationDatabaseOrStorage() {
        var repo=org.mockito.Mockito.mock(com.smartpark.modules.parking.repository.GateEvidenceRepository.class);
        var store=org.mockito.Mockito.mock(GateEvidenceStore.class);
        var auth=org.mockito.Mockito.mock(com.smartpark.common.security.TenantAuthorizationService.class);
        var audit=org.mockito.Mockito.mock(com.smartpark.modules.audit.service.AuditService.class);
        var manager=org.mockito.Mockito.mock(org.springframework.transaction.PlatformTransactionManager.class);
        var disabled=new GateEvidenceService(repo,store,auth,audit,java.time.Clock.systemUTC(),manager,false,786432000);
        var id=java.util.UUID.randomUUID();
        assertThatThrownBy(()->disabled.list(id,id)).isInstanceOf(ApiException.class);
        assertThatThrownBy(()->disabled.upload(id,id,"ENTRY",id,new byte[0])).isInstanceOf(ApiException.class);
        assertThatThrownBy(()->disabled.content(id,id,id)).isInstanceOf(ApiException.class);
        assertThat(disabled.cleanupOne()).isFalse();
        org.mockito.Mockito.verifyNoInteractions(repo,store,auth,audit,manager);
    }
    @Test void jpegReencodeStripsAppMetadataAndBoundsDimensions() throws Exception {
        byte[] jpeg=GateEvidenceIntegrationTest.syntheticJpeg(Color.BLUE);
        byte[] marker="ExifSyntheticGPS".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        var out=new java.io.ByteArrayOutputStream();out.write(jpeg,0,2);
        out.write(0xff);out.write(0xe1);out.write(0);out.write(marker.length+2);out.write(marker);
        out.write(jpeg,2,jpeg.length-2);
        assertThat(GateEvidenceImage.canonicalize(out.toByteArray())).isEqualTo(GateEvidenceImage.canonicalize(jpeg));
        var big=new java.awt.image.BufferedImage(1601,2,java.awt.image.BufferedImage.TYPE_INT_RGB);
        var raw=new java.io.ByteArrayOutputStream();javax.imageio.ImageIO.write(big,"JPEG",raw);
        assertThatThrownBy(()->GateEvidenceImage.canonicalize(raw.toByteArray())).isInstanceOf(ApiException.class);
        assertThatThrownBy(()->GateEvidenceImage.canonicalize(new byte[]{(byte)255,(byte)216,1,(byte)255,(byte)217})).isInstanceOf(ApiException.class);
    }

    private static final String LEGACY_KEY="gate-v1/00000000-0000-0000-0000-000000000002.jpg";
    private static void respondJson(com.sun.net.httpserver.HttpExchange x,int status,String json)throws java.io.IOException {
        byte[] data=json.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        x.getResponseHeaders().set("Content-Type","application/json; charset=utf-8");
        x.sendResponseHeaders(status,data.length);x.getResponseBody().write(data);x.close();
    }
    private static HttpServer legacyServer(AtomicReference<String> readMode,AtomicReference<String> listMode,
                                           AtomicInteger exactLists)throws Exception {
        var server=HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(),0),0);
        server.createContext("/storage/v1/bucket/gate-evidence",x->respondJson(x,200,
                "{\"id\":\"gate-evidence\",\"name\":\"gate-evidence\",\"public\":false,\"file_size_limit\":524288,\"allowed_mime_types\":[\"image/jpeg\"]}"));
        server.createContext("/storage/v1/object/",x->{
            String path=x.getRequestURI().getPath(),method=x.getRequestMethod();
            if(method.equals("GET") && path.equals("/storage/v1/object/authenticated/gate-evidence/"+LEGACY_KEY)){
                String body=switch(readMode.get()){
                    case "exact" -> "{\"statusCode\":\"404\",\"error\":\"not_found\",\"message\":\"Object not found\"}";
                    case "generic" -> "{\"statusCode\":\"400\",\"error\":\"bad_request\",\"message\":\"invalid\"}";
                    case "wrong-message" -> "{\"statusCode\":\"404\",\"error\":\"not_found\",\"message\":\"Permission denied\"}";
                    default -> "not-json";
                };
                respondJson(x,400,body);
            } else if(method.equals("DELETE") && path.equals("/storage/v1/object/gate-evidence")){
                assertThat(new String(x.getRequestBody().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8)).isEqualTo("{\"prefixes\":[\""+LEGACY_KEY+"\"]}");
                respondJson(x,200,"[]");
            } else if(method.equals("HEAD") && path.equals("/storage/v1/object/authenticated/gate-evidence/"+LEGACY_KEY)){
                x.sendResponseHeaders(400,-1);x.close();
            } else if(method.equals("POST") && path.equals("/storage/v1/object/list/gate-evidence")){
                var json=new com.fasterxml.jackson.databind.ObjectMapper().readTree(x.getRequestBody());
                assertThat(json.get("prefix").asText()).isEqualTo("gate-v1");
                assertThat(json.get("search").asText()).isEqualTo(LEGACY_KEY.substring("gate-v1/".length()));
                assertThat(json.get("limit").asInt()).isEqualTo(1);
                assertThat(json.size()).isEqualTo(3);
                exactLists.incrementAndGet();
                String body=switch(listMode.get()){
                    case "empty" -> "[]";
                    case "nonempty" -> "[{\"name\":\""+LEGACY_KEY.substring("gate-v1/".length())+"\"}]";
                    default -> "{\"unexpected\":[]}";
                };
                respondJson(x,200,body);
            } else {x.sendResponseHeaders(405,-1);x.close();}
        });
        server.start();return server;
    }
    private static SupabaseGateEvidenceStore localStore(HttpServer server){
        return new SupabaseGateEvidenceStore(URI.create("http://127.0.0.1:"+server.getAddress().getPort()+"/storage/v1/"),
                "synthetic-test-only",HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build());
    }

    @Test void exactLegacyNotFoundJsonIsMissingButGeneric400IsNot() throws Exception {
        var mode=new AtomicReference<>("exact");
        var server=legacyServer(mode,new AtomicReference<>("empty"),new AtomicInteger());
        try {
            var store=localStore(server);
            assertThat(store.read(LEGACY_KEY)).isEmpty();
            for(String bad:java.util.List.of("generic","wrong-message","malformed")){
                mode.set(bad);assertThatThrownBy(()->store.read(LEGACY_KEY)).isInstanceOf(ApiException.class);
            }
        } finally {server.stop(0);}
    }

    @Test void legacyHead400RequiresExactBoundedEmptyMetadataList() throws Exception {
        var listMode=new AtomicReference<>("empty");var lists=new AtomicInteger();
        var server=legacyServer(new AtomicReference<>("exact"),listMode,lists);
        try {
            var store=localStore(server);
            store.delete(LEGACY_KEY);assertThat(lists.get()).isEqualTo(1);
            listMode.set("nonempty");assertThatThrownBy(()->store.delete(LEGACY_KEY)).isInstanceOf(ApiException.class);
            listMode.set("malformed");assertThatThrownBy(()->store.delete(LEGACY_KEY)).isInstanceOf(ApiException.class);
            assertThat(lists.get()).isEqualTo(3);
        } finally {server.stop(0);}
    }
    @Test void privateAdapterUsesOnlyExactPathsNoUpsertNoRedirectAndBoundedResponses() throws Exception {
        assertThat(SupabaseGateEvidenceStore.trustedBase("a".repeat(20))).isEqualTo(
                URI.create("https://"+"a".repeat(20)+".supabase.co/storage/v1/"));
        assertThatThrownBy(()->SupabaseGateEvidenceStore.trustedBase("evil.test/path")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(()->new SupabaseGateEvidenceStore(true,"a".repeat(20),"")).isInstanceOf(IllegalStateException.class);
        var disabled=new SupabaseGateEvidenceStore(false,"","");
        assertThatThrownBy(()->disabled.read("gate-v1/00000000-0000-0000-0000-000000000001.jpg")).isInstanceOf(ApiException.class);
        var server=HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(),0),0);
        String key="gate-v1/00000000-0000-0000-0000-000000000001.jpg";
        byte[] jpeg=GateEvidenceIntegrationTest.syntheticJpeg(Color.BLUE);
        var object=new AtomicReference<byte[]>();
        var redirected=new AtomicInteger();
        var responseMode=new AtomicReference<>("normal");
        server.createContext("/redirect",x->{redirected.incrementAndGet();x.sendResponseHeaders(200,-1);x.close();});
        server.createContext("/storage/v1/bucket/gate-evidence",x->{
            try {
                assertThat(x.getRequestHeaders().getFirst("apikey")).isEqualTo("synthetic-test-only");
                String body="{\"id\":\"gate-evidence\",\"name\":\"gate-evidence\",\"public\":"
                        +responseMode.get().equals("public")+",\"file_size_limit\":524288,\"allowed_mime_types\":[\"image/jpeg\"]}";
                byte[] bytes=body.getBytes(java.nio.charset.StandardCharsets.UTF_8);
                x.sendResponseHeaders(200,bytes.length);x.getResponseBody().write(bytes);
            } finally {x.close();}
        });
        server.createContext("/storage/v1/object/",x->{
            try {
                String path=x.getRequestURI().getPath();
                assertThat(x.getRequestHeaders().getFirst("apikey")).isEqualTo("synthetic-test-only");
                assertThat(x.getRequestHeaders().getFirst("Authorization")).isNull();
                if(responseMode.get().equals("redirect")){
                    x.getResponseHeaders().set("Location","/redirect");x.sendResponseHeaders(302,-1);return;
                }
                if(x.getRequestMethod().equals("POST")){
                    assertThat(path).isEqualTo("/storage/v1/object/gate-evidence/"+key);
                    assertThat(x.getRequestHeaders().getFirst("x-upsert")).isEqualTo("false");
                    assertThat(x.getRequestHeaders().getFirst("Content-Type")).isEqualTo("image/jpeg");
                    if(object.compareAndSet(null,x.getRequestBody().readAllBytes())) x.sendResponseHeaders(201,-1);
                    else x.sendResponseHeaders(409,-1);
                } else if(x.getRequestMethod().equals("GET")){
                    assertThat(path).isEqualTo("/storage/v1/object/authenticated/gate-evidence/"+key);
                    byte[] data=responseMode.get().equals("large")?new byte[GateEvidenceImage.MAX_BYTES+1]:object.get();
                    if(data==null){x.sendResponseHeaders(404,-1);return;}
                    x.getResponseHeaders().set("Content-Type","image/jpeg");x.sendResponseHeaders(200,data.length);x.getResponseBody().write(data);
                } else if(x.getRequestMethod().equals("HEAD")){
                    assertThat(path).isEqualTo("/storage/v1/object/authenticated/gate-evidence/"+key);
                    x.sendResponseHeaders(object.get()==null?404:200,-1);
                } else if(x.getRequestMethod().equals("DELETE")){
                    assertThat(path).isEqualTo("/storage/v1/object/gate-evidence");
                    assertThat(new String(x.getRequestBody().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8))
                            .isEqualTo("{\"prefixes\":[\""+key+"\"]}");
                    object.set(null);x.sendResponseHeaders(200,-1);
                } else x.sendResponseHeaders(405,-1);
            } finally {x.close();}
        });
        server.start();
        try {
            var store=new SupabaseGateEvidenceStore(URI.create("http://127.0.0.1:"+server.getAddress().getPort()+"/storage/v1/"),
                    "synthetic-test-only",HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build());
            store.putIfAbsent(key,jpeg);store.putIfAbsent(key,new byte[]{1});
            assertThat(store.read(key).orElseThrow()).isEqualTo(jpeg);
            assertThatThrownBy(()->store.read("../other")).isInstanceOf(ApiException.class);
            responseMode.set("public");assertThatThrownBy(()->store.putIfAbsent(key,jpeg)).isInstanceOf(ApiException.class);
            assertThatThrownBy(()->store.read(key)).isInstanceOf(ApiException.class);
            responseMode.set("redirect");assertThatThrownBy(()->store.read(key)).isInstanceOf(ApiException.class);
            assertThat(redirected.get()).isZero();
            responseMode.set("large");assertThatThrownBy(()->store.read(key)).isInstanceOf(ApiException.class);
            responseMode.set("normal");store.delete(key);assertThat(store.read(key)).isEmpty();
        } finally {server.stop(0);}
    }
}

package com.smartpark.modules.identity.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import static org.assertj.core.api.Assertions.*;

class ResendEmailOtpSenderUnitTest {
    @Test void loopbackTransportValidatesProviderAcceptanceAndNeverRetriesOrFollows() throws Exception {
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        var requests=new AtomicInteger(); var mode=new AtomicInteger(); var body=new AtomicReference<String>();
        var authorization=new AtomicReference<String>();var idempotency=new AtomicReference<String>();
        server.createContext("/emails", exchange -> {
            requests.incrementAndGet();
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            idempotency.set(exchange.getRequestHeaders().getFirst("Idempotency-Key"));
            body.set(new String(exchange.getRequestBody().readAllBytes(),StandardCharsets.UTF_8));
            int status=switch(mode.get()){case 1->429;case 2->302;default->200;};
            if(mode.get()==2)exchange.getResponseHeaders().set("Location","http://127.0.0.1:"+server.getAddress().getPort()+"/redirect");
            byte[] response=(mode.get()==3?"{}":"{\"id\":\"synthetic-provider-id\"}").getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status,response.length);exchange.getResponseBody().write(response);exchange.close();
        });
        server.createContext("/redirect",exchange->{requests.incrementAndGet();exchange.sendResponseHeaders(500,-1);exchange.close();});
        server.start();
        try {
            URI endpoint=URI.create("http://127.0.0.1:"+server.getAddress().getPort()+"/emails");
            var mapper=new ObjectMapper();
            var client=HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();
            var transport=new ResendEmailOtpSender(true,"synthetic-test-key","sender@example.invalid",mapper,client,endpoint);
            UUID id=UUID.randomUUID();
            assertThat(transport.send(id,"recipient@example.invalid","123456")).isTrue();
            assertThat(authorization.get()).isEqualTo("Bearer synthetic-test-key");
            assertThat(idempotency.get()).isEqualTo("smartpark-email-otp-"+id);
            var parsed=mapper.readTree(body.get());
            assertThat(parsed.path("to").get(0).asText()).isEqualTo("recipient@example.invalid");
            assertThat(parsed.path("text").asText()).contains("123456");
            for(int m:new int[]{1,2,3}){mode.set(m);assertThat(transport.send(UUID.randomUUID(),"recipient@example.invalid","123456")).isFalse();}
            assertThat(requests.get()).isEqualTo(4);
            assertThat(new ResendEmailOtpSender(false,"","",mapper,client,endpoint).send(id,"recipient@example.invalid","123456")).isFalse();
            assertThat(requests.get()).isEqualTo(4);
            assertThatThrownBy(()->new ResendEmailOtpSender(true,"","",mapper,client,endpoint)).isInstanceOf(IllegalStateException.class);
            assertThatThrownBy(()->new ResendEmailOtpSender(true,"synthetic-test-key","sender@example.invalid",mapper,client,URI.create("http://remote.invalid/emails"))).isInstanceOf(IllegalArgumentException.class);
        } finally { server.stop(0); }
    }
}
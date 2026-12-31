package com.smartpark.modules.parking.service;

import com.fasterxml.jackson.databind.*;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import java.time.Instant;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class PartnerTariffApiIntegrationTest {
    static EmbeddedPostgres pg;
    @BeforeAll static void start()throws Exception{pg=EmbeddedPostgres.builder().start();}
    @AfterAll static void stop()throws Exception{if(pg!=null)pg.close();}
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r){
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres");r.add("spring.datasource.password",()->"postgres");
        r.add("smartpark.seed.enabled",()->"false");
    }
    @Autowired MockMvc mvc;@Autowired ObjectMapper mapper;@Autowired JdbcTemplate jdbc;@Autowired PasswordEncoder encoder;
    UUID lot,other;String owner,manager,guard,foreign;
    String base(UUID l){return "/api/v1/partner/lots/"+l+"/tariffs";}
    @BeforeEach void seed()throws Exception{
        lot=UUID.randomUUID();other=UUID.randomUUID();
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0),(?,?,?,0,0)",lot,"API "+lot,lot.toString(),other,"API "+other,other.toString());
        jdbc.update("INSERT INTO lot_capacities(lot_id,vehicle_type,capacity,reservation_quota) VALUES(?,'CAR',10,1),(?,'CAR',10,1)",lot,other);
        owner=login("OWNER",lot);manager=login("MANAGER",lot);guard=login("GUARD",lot);foreign=login("OWNER",other);
    }
    String login(String role,UUID scope)throws Exception{
        UUID id=UUID.randomUUID();String email=id+"@example.invalid";String password=UUID.randomUUID()+"Aa9!";
        jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,'Synthetic tariff actor',?)",id,email,"T-"+id.toString().substring(0,12),encoder.encode(password));
        jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,?,?)",id,scope,role);
        var r=mvc.perform(post("/api/v1/auth/login").contentType("application/json").content(mapper.writeValueAsString(Map.of("identifier",email,"password",password,"portal","PARTNER")))).andExpect(status().isOk()).andReturn();
        return json(r).path("accessToken").asText();
    }
    JsonNode json(MvcResult r)throws Exception{return mapper.readTree(r.getResponse().getContentAsString());}
    MvcResult call(String method,String path,String token,Map<String,?> body,int status)throws Exception{
        var req=switch(method){case "GET"->get(path);case "PATCH"->patch(path);default->post(path);};
        if(token!=null)req.header("Authorization","Bearer "+token);
        if(body!=null)req.contentType("application/json").content(mapper.writeValueAsString(body));
        return mvc.perform(req).andExpect(status().is(status)).andReturn();
    }
    Map<String,Object> draft(long price){return Map.of("vehicleType","CAR","blockMinutes",30,"priceVnd",price,"reason","Synthetic tariff test");}
    Map<String,Object> preview(Instant in,Instant out){return Map.of("entryAt",in.toString(),"exitAt",out.toString());}
    @Test void actualHttpDraftPreviewStaleUpdatePublishAndActiveQuote()throws Exception{
        var initial=call("GET",base(lot),owner,null,200);assertThat(json(initial).size()).isZero();assertThat(initial.getResponse().getHeader("Cache-Control")).contains("no-store");
        var created=call("POST",base(lot),manager,draft(1234),201);String id=json(created).path("id").asText();
        assertThat(json(created).path("version").asInt()).isEqualTo(1);
        Instant effective=Instant.now().plusSeconds(60).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        var p=call("POST",base(lot)+"/"+id+"/preview",owner,preview(effective,effective.plusSeconds(1801)),200);
        assertThat(json(p).path("amountVnd").asLong()).isEqualTo(2468);
        assertThat(json(p).path("simulation").asBoolean()).isTrue();assertThat(p.getResponse().getHeader("Cache-Control")).contains("no-store");
        var edit=Map.<String,Object>of("expectedBlockMinutes",30,"expectedPriceVnd",1234,"blockMinutes",60,"priceVnd",4321,"reason","Synthetic edit");
        call("PATCH",base(lot)+"/"+id,owner,edit,200);call("PATCH",base(lot)+"/"+id,owner,edit,409);
        var stale=Map.<String,Object>of("expectedBlockMinutes",30,"expectedPriceVnd",1234,"effectiveFrom",effective.toString(),"reason","Stale publish");
        call("POST",base(lot)+"/"+id+"/publish",owner,stale,409);
        var publish=Map.<String,Object>of("expectedBlockMinutes",60,"expectedPriceVnd",4321,"effectiveFrom",effective.toString(),"reason","Synthetic publish");
        call("POST",base(lot)+"/"+id+"/publish",owner,publish,200);
        call("PATCH",base(lot)+"/"+id,owner,edit,409);
        var active=call("POST",base(lot)+"/preview",owner,Map.of("vehicleType","CAR","entryAt",effective.toString(),"exitAt",effective.plusSeconds(3601).toString()),200);
        assertThat(json(active).path("amountVnd").asLong()).isEqualTo(8642);
        assertThat(json(active).path("tariffId").asText()).isEqualTo(id);
        assertThat(json(active).path("simulation").asBoolean()).isTrue();
        for(Instant nanos:List.of(effective.minusNanos(1),effective.plusNanos(1))){
            var bad=call("POST",base(lot)+"/preview",owner,Map.of("vehicleType","CAR","entryAt",nanos.toString(),"exitAt",effective.plusSeconds(1).toString()),422);
            assertThat(json(bad).path("message").asText()).contains("TIMESTAMP_PRECISION_MICROSECONDS");
            call("POST",base(lot)+"/"+id+"/preview",owner,preview(nanos,effective.plusSeconds(1)),422);
            call("POST",base(lot)+"/preview",owner,Map.of("vehicleType","CAR","entryAt",effective.toString(),"exitAt",nanos.plusSeconds(1).toString()),422);
            call("POST",base(lot)+"/"+id+"/preview",owner,preview(effective,nanos.plusSeconds(1)),422);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM parking_sessions WHERE lot_id=?",Integer.class,lot)).isZero();
        var list=json(call("GET",base(lot),owner,null,200));assertThat(list.get(0).path("status").asText()).isEqualTo("PUBLISHED");
        assertThat(list.get(0).path("priceVnd").asLong()).isEqualTo(4321);
    }
    @Test void authScopeAndUnsupportedLegacyFailClosed()throws Exception{
        call("GET",base(lot),null,null,401);call("GET",base(lot),guard,null,403);call("GET",base(lot),foreign,null,403);
        call("POST",base(lot),guard,draft(1000),403);call("POST",base(lot),foreign,draft(1000),403);
        var created=json(call("POST",base(lot),owner,draft(1000),201));String id=created.path("id").asText();
        Instant now=Instant.now().plusSeconds(60).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        call("POST",base(other)+"/"+id+"/preview",foreign,preview(now,now.plusSeconds(1)),404);
        UUID legacy=UUID.randomUUID();jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status) VALUES(?,?,'CAR',99,'PUBLISHED')",legacy,lot);
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,1000)",legacy);
        call("POST",base(lot)+"/"+legacy+"/preview",owner,preview(now,now.plusSeconds(1)),409);
        var list=json(call("GET",base(lot),owner,null,200));assertThat(list.findValuesAsText("unavailableReason")).contains("UNSCHEDULED");
        var conflict=call("POST",base(lot)+"/preview",owner,Map.of("vehicleType","CAR","entryAt",now.toString(),"exitAt",now.plusSeconds(1).toString()),409);
        assertThat(json(conflict).path("code").asText()).isEqualTo("VERSION_CONFLICT");
        call("POST",base(lot)+"/"+id+"/publish",owner,Map.of("expectedBlockMinutes",30,"expectedPriceVnd",1000,"effectiveFrom",now.toString(),"reason","Unsafe schedule"),409);
        call("POST",base(lot),owner,draft(-1),422);
    }
    private void expectInvalidRaw(String method,String path,String body)throws Exception{
        var request="PATCH".equals(method)?patch(path):post(path);
        var result=mvc.perform(request.header("Authorization","Bearer "+owner).contentType("application/json").content(body))
                .andExpect(status().isUnprocessableEntity()).andReturn();
        assertThat(json(result).path("code").asText()).isEqualTo("VALIDATION_ERROR");
        assertThat(json(result).path("requestId").asText()).isNotBlank();
    }
    @Test void strictNumericJsonRejectsFractionStringExponentAndUnsafePriceBeforeMutation()throws Exception{
        String path=base(lot);
        String draftJson="{\"vehicleType\":\"CAR\",\"blockMinutes\":30,\"priceVnd\":10,\"reason\":\"Numeric test\"}";
        for(String malformed:List.of("30.9","30.0","3e1","\"30\"","2147483648"))
            expectInvalidRaw("POST",path,draftJson.replace("30",malformed));
        for(String malformed:List.of("10.9","10.0","1e1","\"10\"","9007199254740992","9223372036854775808"))
            expectInvalidRaw("POST",path,draftJson.replace("10",malformed));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM tariffs WHERE lot_id=?",Integer.class,lot)).isZero();
        String id=json(call("POST",path,owner,draft(10),201)).path("id").asText();
        String item=path+"/"+id;
        String edit="{\"expectedBlockMinutes\":30,\"expectedPriceVnd\":10,\"blockMinutes\":60,\"priceVnd\":20,\"reason\":\"Numeric edit\"}";
        for(String pair:List.of("30","10","60","20"))
            for(String invalid:List.of(pair+".5",pair+".0","\""+pair+"\"",pair+"e0"))
                expectInvalidRaw("PATCH",item,edit.replace(":"+pair+",",":"+invalid+","));
        expectInvalidRaw("PATCH",item,edit.replace(":20,",":9007199254740992,"));
        expectInvalidRaw("PATCH",item,edit.replace(":10,",":9007199254740992,"));
        String publish="{\"expectedBlockMinutes\":30,\"expectedPriceVnd\":10,\"effectiveFrom\":\""+Instant.now().plusSeconds(60).truncatedTo(java.time.temporal.ChronoUnit.SECONDS)+"\",\"reason\":\"Numeric publish\"}";
        for(String pair:List.of("30","10"))
            for(String invalid:List.of(pair+".5",pair+".0","\""+pair+"\"",pair+"e0"))
                expectInvalidRaw("POST",item+"/publish",publish.replace(":"+pair+",",":"+invalid+","));
        expectInvalidRaw("POST",item+"/publish",publish.replace(":10,",":9007199254740992,"));
        assertThat(jdbc.queryForObject("SELECT price FROM tariff_rules WHERE tariff_id=?",Long.class,UUID.fromString(id))).isEqualTo(10L);
        assertThat(jdbc.queryForObject("SELECT status FROM tariffs WHERE id=?",String.class,UUID.fromString(id))).isEqualTo("DRAFT");
    }
    @Test void maxSafeAmountExactZeroAndOverflowPreviewAndLegacyDoNotPoisonList()throws Exception{
        long max=9_007_199_254_740_991L;
        String path=base(lot);
        String zero=json(call("POST",path,owner,draft(0),201)).path("id").asText();
        String id=json(call("POST",path,owner,draft(max),201)).path("id").asText();
        Instant in=Instant.now().plusSeconds(60).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        assertThat(json(call("POST",path+"/"+zero+"/preview",owner,preview(in,in.plusSeconds(1801)),200)).path("amountVnd").asLong()).isZero();
        assertThat(json(call("POST",path+"/"+id+"/preview",owner,preview(in,in.plusSeconds(1)),200)).path("amountVnd").asLong()).isEqualTo(max);
        var unsafe=call("POST",path+"/"+id+"/preview",owner,preview(in,in.plusSeconds(1801)),422);
        assertThat(json(unsafe).path("code").asText()).isEqualTo("VALIDATION_ERROR");
        call("POST",path+"/"+id+"/preview",owner,preview(in,in.plusSeconds(1800L*1025)),422);
        call("POST",path+"/"+id+"/publish",owner,Map.of("expectedBlockMinutes",30,"expectedPriceVnd",max,"effectiveFrom",in.toString(),"reason","Maximum safe publish"),200);
        call("POST",path+"/preview",owner,Map.of("vehicleType","CAR","entryAt",in.toString(),"exitAt",in.plusSeconds(1801).toString()),422);
        var legacy=UUID.randomUUID();jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status) VALUES(?,?,'CAR',99,'DRAFT')",legacy,lot);
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,?)",legacy,max+1);
        var list=json(call("GET",path,owner,null,200));
        assertThat(list).hasSize(3);
        for(var row:list){if(row.path("id").asText().equals(legacy.toString())){
            assertThat(row.path("supported").asBoolean()).isFalse();assertThat(row.path("priceVnd").isNull()).isTrue();
        }else if(row.path("id").asText().equals(id))assertThat(row.path("priceVnd").asLong()).isEqualTo(max);}
        call("POST",path+"/"+legacy+"/preview",owner,preview(in,in.plusSeconds(1)),422);
    }
}

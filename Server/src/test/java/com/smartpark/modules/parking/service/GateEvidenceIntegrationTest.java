package com.smartpark.modules.parking.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.modules.parking.repository.GateEvidenceRepository;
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
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import javax.imageio.ImageIO;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"smartpark.gate-evidence.enabled=true","smartpark.gate-evidence.quota-bytes=2048"})
@AutoConfigureMockMvc
@ActiveProfiles("test")
class GateEvidenceIntegrationTest {
    static EmbeddedPostgres pg;
    @BeforeAll static void start() throws Exception { pg=EmbeddedPostgres.builder().start(); }
    @AfterAll static void stop() throws Exception { if(pg!=null) pg.close(); }
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres");
        r.add("spring.datasource.password",()->"postgres");
        r.add("smartpark.seed.enabled",()->"false");
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder password;
    @Autowired GateEvidenceService service;
    @Autowired GateEvidenceRepository repository;
    @MockitoBean GateEvidenceStore store;
    final Map<String,byte[]> objects=new ConcurrentHashMap<>();
    final AtomicBoolean unknownPut=new AtomicBoolean(), readFails=new AtomicBoolean(), deleteFails=new AtomicBoolean();
    UUID lot,otherLot,user,otherUser,driver,entry,exit,tariff;
    String ownerToken,otherToken,driverToken;
    byte[] jpeg;

    @BeforeEach void seed() throws Exception {
        jdbc.execute("TRUNCATE TABLE users,lots,audit_logs RESTART IDENTITY CASCADE");
        objects.clear();unknownPut.set(false);readFails.set(false);deleteFails.set(false);
        doAnswer(a -> {
            objects.putIfAbsent(a.getArgument(0),a.getArgument(1));
            if (unknownPut.get()) throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE);
            return null;
        }).when(store).putIfAbsent(anyString(),any());
        when(store.read(anyString())).thenAnswer(a -> {
            if (readFails.get()) throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE);
            return Optional.ofNullable(objects.get(a.getArgument(0)));
        });
        doAnswer(a -> {
            if (deleteFails.get()) throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE);
            objects.remove(a.getArgument(0)); return null;
        }).when(store).delete(anyString());
        lot=UUID.randomUUID();otherLot=UUID.randomUUID();user=UUID.randomUUID();otherUser=UUID.randomUUID();driver=UUID.randomUUID();
        entry=UUID.randomUUID();exit=UUID.randomUUID();tariff=UUID.randomUUID();
        String hash=password.encode("SyntheticPass9");
        jdbc.update("""
          INSERT INTO users(id,email,phone,smart_id,full_name,password_hash)
          VALUES(?, 'owner@example.invalid','0000000001','SP-EV-1','Synthetic owner',?),
                (?, 'other@example.invalid','0000000002','SP-EV-2','Synthetic other',?),
                (?, 'driver@example.invalid','0000000003','SP-EV-3','Synthetic driver',?)
          """,user,hash,otherUser,hash,driver,hash);
        jdbc.update("""
          INSERT INTO lots(id,name,address,latitude,longitude)
          VALUES(?,'Synthetic lot A','Synthetic A',0,0),(?,'Synthetic lot B','Synthetic B',0,0)
          """,lot,otherLot);
        jdbc.update("""
          INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,?,'OWNER'),(?,?,'OWNER'),(?,NULL,'DRIVER')
          """,user,lot,otherUser,otherLot,driver);
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'IN','ENTRY'),(?,?,'OUT','EXIT')",entry,lot,exit,lot);
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status) VALUES(?,?,'CAR',1,'PUBLISHED')",tariff,lot);
        jdbc.update("INSERT INTO lot_capacities(lot_id,vehicle_type,capacity,reservation_quota) VALUES(?,'CAR',20,0)",lot);
        ownerToken=login("owner@example.invalid","PARTNER");
        otherToken=login("other@example.invalid","PARTNER");
        driverToken=login("driver@example.invalid","GO");
        jpeg=syntheticJpeg(Color.BLUE);
    }

    static byte[] syntheticJpeg(Color color) throws Exception {
        var image=new BufferedImage(48,32,BufferedImage.TYPE_INT_RGB);
        var g=image.createGraphics(); g.setColor(color);g.fillRect(0,0,48,32);g.dispose();
        var out=new ByteArrayOutputStream(); ImageIO.write(image,"JPEG",out); image.flush();
        return out.toByteArray();
    }
    String login(String email,String portal) throws Exception {
        var result=mvc.perform(post("/api/v1/auth/login").contentType("application/json")
                .content(mapper.writeValueAsString(Map.of("identifier",email,"password","SyntheticPass9","portal",portal))))
                .andExpect(status().isOk()).andReturn();
        return json(result).get("accessToken").asText();
    }
    JsonNode json(MvcResult r)throws Exception {return mapper.readTree(r.getResponse().getContentAsString());}
    UUID session(int n) {
        UUID id=UUID.randomUUID();
        jdbc.update("""
          INSERT INTO parking_sessions(id,lot_id,entry_gate_id,tariff_id,plate_normalized,vehicle_type)
          VALUES(?,?,?,?,?,'CAR')
          """,id,lot,entry,tariff,"TEST"+n);
        return id;
    }
    String path(UUID l,UUID s) {return "/api/v1/partner/lots/"+l+"/sessions/"+s+"/evidence";}
    MvcResult upload(UUID l,UUID s,String dir,UUID key,byte[] bytes,String token)throws Exception {
        return mvc.perform(post(path(l,s)+"/"+dir).contentType("image/jpeg").content(bytes)
                .header("Idempotency-Key",key).header("Authorization","Bearer "+token)).andReturn();
    }
    UUID image(MvcResult r)throws Exception {assertThat(r.getResponse().getStatus()).isEqualTo(201);return UUID.fromString(json(r).get("imageId").asText());}
    int count(String sql,Object...args) {return jdbc.queryForObject(sql,Integer.class,args);}
    void expireLease(UUID image) {jdbc.update("UPDATE gate_evidence SET lease_until=now()-interval '120 seconds' WHERE image_id=?",image);}
    void age(UUID image,int days) {
        jdbc.update("UPDATE images SET captured_at=now()-(? * interval '1 day'),delete_after=now()-(? * interval '1 day') WHERE id=?",
                days,days-30,image);
    }

    @Test void committedEntryAndExitAreIndependentAndTenantScoped() throws Exception {
        // Real entry endpoint creates the business event, not the storage API.
        var created=mvc.perform(post("/api/v1/partner/lots/"+lot+"/sessions/entry")
                .header("Authorization","Bearer "+ownerToken).contentType("application/json")
                .content("{\"plate\":\"30K-123.45\",\"vehicleType\":\"CAR\"}"))
                .andExpect(status().isOk()).andReturn();
        UUID session=UUID.fromString(json(created).get("id").asText());
        UUID key=UUID.randomUUID();
        assertThat(upload(lot,session,"EXIT",UUID.randomUUID(),jpeg,ownerToken).getResponse().getStatus()).isEqualTo(422);
        assertThat(upload(lot,session,"ENTRY",key,jpeg,otherToken).getResponse().getStatus()).isEqualTo(403);
        assertThat(upload(otherLot,session,"ENTRY",key,jpeg,otherToken).getResponse().getStatus()).isEqualTo(404);
        assertThat(upload(lot,session,"ENTRY",key,jpeg,driverToken).getResponse().getStatus()).isEqualTo(403);
        verifyNoInteractions(store);
        UUID image=image(upload(lot,session,"ENTRY",key,jpeg,ownerToken));
        assertThat(upload(lot,session,"ENTRY",key,jpeg,ownerToken).getResponse().getStatus()).isEqualTo(200);
        assertThat(upload(lot,session,"ENTRY",key,syntheticJpeg(Color.RED),ownerToken).getResponse().getStatus()).isEqualTo(409);
        assertThat(upload(lot,session,"ENTRY",UUID.randomUUID(),jpeg,ownerToken).getResponse().getStatus()).isEqualTo(409);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE image_id=? AND gate_id=? AND state='READY'",image,entry)).isEqualTo(1);
        mvc.perform(get(path(lot,session)).header("Authorization","Bearer "+ownerToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].imageId").value(image.toString()))
                .andExpect(jsonPath("$[0].storageKey").doesNotExist()).andExpect(header().string("Cache-Control","no-store"));
        mvc.perform(get(path(lot,session)+"/"+image+"/content").header("Authorization","Bearer "+ownerToken))
                .andExpect(status().isOk()).andExpect(content().contentType("image/jpeg"))
                .andExpect(header().string("Cache-Control","no-store"))
                .andExpect(content().bytes(GateEvidenceImage.canonicalize(jpeg)));
        mvc.perform(get(path(otherLot,session)+"/"+image+"/content").header("Authorization","Bearer "+otherToken))
                .andExpect(status().isNotFound());
        assertThat(count("SELECT count(*) FROM audit_logs WHERE action='GATE_EVIDENCE_VIEW' AND entity_id=?",image)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='ACTIVE'",session)).isEqualTo(1);
        // Real local synthetic pay/exit handlers remain a separate two-step transition.
        mvc.perform(post("/api/v1/partner/lots/"+lot+"/sessions/"+session+"/pay")
                .header("Authorization","Bearer "+ownerToken).contentType("application/json")
                .content(mapper.writeValueAsString(Map.of("exitPlate","30K-123.45","qrToken",json(created).get("ticketQrCode").asText()))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PAID"));
        assertThat(upload(lot,session,"EXIT",UUID.randomUUID(),jpeg,ownerToken).getResponse().getStatus()).isEqualTo(422);
        mvc.perform(post("/api/v1/partner/lots/"+lot+"/sessions/"+session+"/exit")
                .header("Authorization","Bearer "+ownerToken).contentType("application/json")
                .content("{\"exitPlate\":\"30K-123.45\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED"));
        UUID exitKey=UUID.randomUUID();
        readFails.set(true);
        assertThat(upload(lot,session,"EXIT",exitKey,jpeg,ownerToken).getResponse().getStatus()).isEqualTo(503);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='COMPLETED'",session)).isEqualTo(1);
        UUID pending=jdbc.queryForObject("SELECT image_id FROM gate_evidence WHERE session_id=? AND direction='EXIT'",UUID.class,session);
        expireLease(pending);readFails.set(false);
        UUID exitImage=image(upload(lot,session,"EXIT",exitKey,jpeg,ownerToken));
        assertThat(exitImage).isEqualTo(pending);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE image_id=? AND gate_id=? AND direction='EXIT'",exitImage,exit)).isEqualTo(1);
        assertThatThrownBy(()->jdbc.update("UPDATE gate_evidence SET gate_id=? WHERE image_id=?",entry,exitImage))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=? AND lot_id=?",user,lot);
        mvc.perform(get(path(lot,session)+"/"+image+"/content").header("Authorization","Bearer "+ownerToken))
                .andExpect(status().isForbidden());
    }

    @Test void lostPutReplyResumesSameIntentAndOnlyExactBytesBecomeReady() throws Exception {
        UUID session=session(1),key=UUID.randomUUID();
        unknownPut.set(true);readFails.set(true);
        assertThat(upload(lot,session,"ENTRY",key,jpeg,ownerToken).getResponse().getStatus()).isEqualTo(503);
        UUID image=jdbc.queryForObject("SELECT image_id FROM gate_evidence WHERE session_id=?",UUID.class,session);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE state='RESERVED'")).isEqualTo(1);
        assertThat(objects).hasSize(1);
        assertThat(repository.reservedBytes()).isEqualTo(GateEvidenceImage.canonicalize(jpeg).length);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='ACTIVE'",session)).isEqualTo(1);
        assertThat(upload(lot,session,"ENTRY",key,jpeg,ownerToken).getResponse().getStatus()).isEqualTo(503);
        assertThat(upload(lot,session,"ENTRY",key,syntheticJpeg(Color.RED),ownerToken).getResponse().getStatus()).isEqualTo(409);
        expireLease(image); readFails.set(false);
        assertThat(image(upload(lot,session,"ENTRY",key,jpeg,ownerToken))).isEqualTo(image);
        assertThat(objects).hasSize(1);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE state='READY'")).isEqualTo(1);
    }

    @Test void revokedGrantDuringStorageWriteCannotFinalizeOrReturnPhoto() throws Exception {
        UUID session=session(7), key=UUID.randomUUID();
        doAnswer(a -> {
            objects.put(a.getArgument(0),a.getArgument(1));
            jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=? AND lot_id=?",user,lot);
            return null;
        }).when(store).putIfAbsent(anyString(),any());
        assertThat(upload(lot,session,"ENTRY",key,jpeg,ownerToken).getResponse().getStatus()).isEqualTo(403);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE state='RESERVED'")).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE state='READY'")).isZero();
        assertThat(objects).hasSize(1);
        assertThat(repository.reservedBytes()).isPositive();
        assertThat(upload(lot,session,"ENTRY",key,jpeg,ownerToken).getResponse().getStatus()).isEqualTo(403);
    }

    @Test void wrongRemoteDigestIsNeverReleasedAndReservationSurvives() throws Exception {
        UUID session=session(8), key=UUID.randomUUID();
        byte[] wrong=GateEvidenceImage.canonicalize(syntheticJpeg(Color.RED));
        when(store.read(anyString())).thenReturn(Optional.of(wrong));
        assertThat(upload(lot,session,"ENTRY",key,jpeg,ownerToken).getResponse().getStatus()).isEqualTo(503);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE state='RESERVED'")).isEqualTo(1);
        mvc.perform(get(path(lot,session)).header("Authorization","Bearer "+ownerToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
    }
    @Test void populatedV014UpgradePreservesLegacyImagesAndSessions() throws Exception {
        String db="evidence_upgrade_probe";
        try(var conn=java.sql.DriverManager.getConnection(pg.getJdbcUrl("postgres","postgres"),"postgres","postgres");
            var stmt=conn.createStatement()){stmt.execute("CREATE DATABASE "+db);}
        String url=pg.getJdbcUrl("postgres",db);
        var flyway=org.flywaydb.core.Flyway.configure().dataSource(url,"postgres","postgres")
                .locations("classpath:db/migration").target("014").load();
        flyway.migrate();
        var other=new JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(url,"postgres","postgres"));
        UUID l=UUID.randomUUID(),g=UUID.randomUUID(),t=UUID.randomUUID(),s=UUID.randomUUID(),i=UUID.randomUUID();
        other.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,'Legacy','Synthetic',0,0)",l);
        other.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'IN','ENTRY')",g,l);
        other.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status) VALUES(?,?,'CAR',1,'PUBLISHED')",t,l);
        other.update("INSERT INTO parking_sessions(id,lot_id,entry_gate_id,tariff_id,plate_normalized,vehicle_type) VALUES(?,?,?,?,'LEGACY1','CAR')",s,l,g,t);
        other.update("INSERT INTO images(id,lot_id,session_id,source,storage_key,delete_after) VALUES(?,?,?,'LEGACY','legacy-not-managed.jpg',now()-interval '1 day')",i,l,s);
        org.flywaydb.core.Flyway.configure().dataSource(url,"postgres","postgres").locations("classpath:db/migration").load().migrate();
        assertThat(other.queryForObject("SELECT count(*) FROM images WHERE id=? AND storage_key='legacy-not-managed.jpg' AND deleted_at IS NULL",Integer.class,i)).isEqualTo(1);
        assertThat(other.queryForObject("SELECT count(*) FROM parking_sessions WHERE id=?",Integer.class,s)).isEqualTo(1);
        assertThat(other.queryForObject("SELECT count(*) FROM gate_evidence",Integer.class)).isZero();
        assertThat(other.queryForObject("SELECT count(*) FROM flyway_schema_history WHERE version='015' AND success",Integer.class)).isEqualTo(1);
    }

    @Test void revokedGrantDuringReadNeverReturnsImage() throws Exception {
        UUID session=session(9), image=image(upload(lot,session,"ENTRY",UUID.randomUUID(),jpeg,ownerToken));
        when(store.read(anyString())).thenAnswer(a -> {
            jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=? AND lot_id=?",user,lot);
            return Optional.of(objects.get(a.getArgument(0)));
        });
        mvc.perform(get(path(lot,session)+"/"+image+"/content").header("Authorization","Bearer "+ownerToken))
                .andExpect(status().isForbidden());
        assertThat(count("SELECT count(*) FROM audit_logs WHERE action='GATE_EVIDENCE_VIEW' AND entity_id=?",image)).isEqualTo(1);
    }
    @Test void authoritativeTombstoneBlocksReplayAndProviderReadButStillPurgesManagedObject() throws Exception {
        UUID session=session(80),key=UUID.randomUUID(),image=image(upload(lot,session,"ENTRY",key,jpeg,ownerToken));
        long reserved=repository.reservedBytes();
        clearInvocations(store);
        jdbc.update("UPDATE images SET deleted_at=now() WHERE id=?",image);
        mvc.perform(get(path(lot,session)).header("Authorization","Bearer "+ownerToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get(path(lot,session)+"/"+image+"/content").header("Authorization","Bearer "+ownerToken))
                .andExpect(status().isNotFound());
        assertThat(upload(lot,session,"ENTRY",key,jpeg,ownerToken).getResponse().getStatus()).isEqualTo(404);
        verifyNoInteractions(store);
        assertThat(repository.reservedBytes()).isEqualTo(reserved);
        age(image,31);
        assertThat(service.cleanupOne()).isTrue();
        assertThat(objects).isEmpty();
        assertThat(repository.reservedBytes()).isZero();
    }

    @Test void tombstoneDuringPutPreventsVerificationReadAndActivation() throws Exception {
        UUID session=session(81),key=UUID.randomUUID();
        doAnswer(a -> {
            objects.put(a.getArgument(0),a.getArgument(1));
            jdbc.update("UPDATE images SET deleted_at=now() WHERE session_id=?",session);
            return null;
        }).when(store).putIfAbsent(anyString(),any());
        assertThat(upload(lot,session,"ENTRY",key,jpeg,ownerToken).getResponse().getStatus()).isEqualTo(404);
        verify(store,never()).read(anyString());
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE state='READY'")).isZero();
        assertThat(repository.reservedBytes()).isPositive();
    }

    @Test void providerReadBudgetDebitsWorstCaseEvenForFailedOrCorruptReads() throws Exception {
        UUID session=session(82),key=UUID.randomUUID(),image=image(upload(lot,session,"ENTRY",key,jpeg,ownerToken));
        java.time.Instant since=java.time.Instant.now().minusSeconds(60);
        assertThat(repository.dailyReadBytes(since)).isEqualTo(GateEvidenceImage.MAX_BYTES);
        when(store.read(anyString())).thenReturn(Optional.of(new byte[GateEvidenceImage.MAX_BYTES]));
        mvc.perform(get(path(lot,session)+"/"+image+"/content").header("Authorization","Bearer "+ownerToken))
                .andExpect(status().isServiceUnavailable());
        assertThat(repository.dailyReadBytes(since)).isEqualTo(2L*GateEvidenceImage.MAX_BYTES);
        // Near hard rolling cap, even a tiny expected image cannot initiate an unbudgeted provider GET.
        jdbc.update("""
            INSERT INTO audit_logs(actor_id,lot_id,action,entity_type,entity_id,after_data,request_id)
            VALUES(?,?,'GATE_EVIDENCE_VERIFY','IMAGE',?,jsonb_build_object('bytes',?::bigint),?)
            """,user,lot,image,100L*1024*1024-2L*GateEvidenceImage.MAX_BYTES-1024,UUID.randomUUID());
        clearInvocations(store);
        mvc.perform(get(path(lot,session)+"/"+image+"/content").header("Authorization","Bearer "+ownerToken))
                .andExpect(status().isTooManyRequests());
        verifyNoInteractions(store);
    }
    @Test void malformedImageAndHistoricalCaptureRejectedWithoutStorage() throws Exception {
        UUID session=session(2);
        assertThat(upload(lot,session,"ENTRY",UUID.randomUUID(),new byte[]{1,2,3},ownerToken).getResponse().getStatus()).isEqualTo(422);
        assertThat(upload(lot,session,"ENTRY",UUID.randomUUID(),new byte[GateEvidenceImage.MAX_BYTES+1],ownerToken).getResponse().getStatus()).isEqualTo(422);
        mvc.perform(post(path(lot,session)+"/ENTRY").contentType("text/plain").content("not a jpeg")
                .header("Authorization","Bearer "+ownerToken).header("Idempotency-Key",UUID.randomUUID())).andExpect(status().isUnsupportedMediaType());
        jdbc.update("UPDATE parking_sessions SET entry_at=now()-interval '16 minutes' WHERE id=?",session);
        assertThat(upload(lot,session,"ENTRY",UUID.randomUUID(),jpeg,ownerToken).getResponse().getStatus()).isEqualTo(422);
        verifyNoInteractions(store);
        assertThat(count("SELECT count(*) FROM gate_evidence")).isZero();
    }

    @Test void concurrentReservationQuotaCountsPendingAndNeverOverbooks() throws Exception {
        int max=2048/GateEvidenceImage.canonicalize(jpeg).length;
        assertThat(max).isBetween(1,3);
        java.util.List<UUID> sessions=new ArrayList<>();
        for(int n=0;n<=max;n++) sessions.add(session(100+n));
        readFails.set(true);
        var pool=Executors.newFixedThreadPool(sessions.size());
        var barrier=new CyclicBarrier(sessions.size());
        try {
            var tasks=sessions.stream().map(s -> pool.submit(() -> {
                barrier.await(10,TimeUnit.SECONDS);
                return upload(lot,s,"ENTRY",UUID.randomUUID(),jpeg,ownerToken).getResponse().getStatus();
            })).toList();
            java.util.List<Integer> results=new ArrayList<>();
            for(var f:tasks)results.add(f.get(30,TimeUnit.SECONDS));
            assertThat(results).containsOnly(503,409);
            assertThat(results.stream().filter(x->x==503).count()).isEqualTo(max);
            assertThat(count("SELECT count(*) FROM gate_evidence WHERE state='RESERVED'")).isEqualTo(max);
            assertThat(repository.reservedBytes()).isLessThanOrEqualTo(2048);
        } finally {pool.shutdownNow();}
    }

    @Test void retentionUsesOnlyLinkedComplaintAndDeletionIsConfirmedBeforeQuotaRelease() throws Exception {
        UUID session=session(3), image=image(upload(lot,session,"ENTRY",UUID.randomUUID(),jpeg,ownerToken));
        long bytes=repository.reservedBytes();
        age(image,31);
        // Unrelated open complaint does not extend retention.
        UUID unrelated=session(4);
        jdbc.update("INSERT INTO support_tickets(user_id,lot_id,session_id,subject,status) VALUES(?,?,?,'Synthetic unrelated','OPEN')",driver,lot,unrelated);
        mvc.perform(get(path(lot,session)+"/"+image+"/content").header("Authorization","Bearer "+ownerToken)).andExpect(status().isNotFound());
        UUID complaint=UUID.randomUUID();
        jdbc.update("INSERT INTO support_tickets(id,user_id,lot_id,session_id,subject,status) VALUES(?,?,?,?,'Synthetic linked','OPEN')",complaint,driver,lot,session);
        mvc.perform(get(path(lot,session)+"/"+image+"/content").header("Authorization","Bearer "+ownerToken)).andExpect(status().isOk());
        assertThat(service.cleanupOne()).isFalse();
        jdbc.update("UPDATE support_tickets SET status='CLOSED',closed_at=now()-interval '6 days' WHERE id=?",complaint);
        assertThat(service.cleanupOne()).isFalse();
        jdbc.update("UPDATE support_tickets SET closed_at=now()-interval '8 days' WHERE id=?",complaint);
        mvc.perform(get(path(lot,session)+"/"+image+"/content").header("Authorization","Bearer "+ownerToken)).andExpect(status().isNotFound());
        // Even a still-open linked complaint cannot extend beyond hard 90-day cap.
        jdbc.update("UPDATE support_tickets SET status='OPEN',closed_at=NULL WHERE id=?",complaint);age(image,91);
        mvc.perform(get(path(lot,session)).header("Authorization","Bearer "+ownerToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        deleteFails.set(true);
        assertThatThrownBy(service::cleanupOne).isInstanceOf(ApiException.class);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE image_id=? AND state='DELETING'",image)).isEqualTo(1);
        assertThat(repository.reservedBytes()).isEqualTo(bytes);
        assertThat(objects).hasSize(1);
        assertThat(service.cleanupOne()).isFalse(); // stale cleanup cannot race active lease
        expireLease(image);deleteFails.set(false);
        assertThat(service.cleanupOne()).isTrue();
        assertThat(objects).isEmpty();
        assertThat(repository.reservedBytes()).isZero();
        assertThat(count("SELECT count(*) FROM images WHERE id=? AND deleted_at IS NOT NULL",image)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE image_id=? AND state='DELETED'",image)).isEqualTo(1);
        assertThat(service.cleanupOne()).isFalse();
        clearInvocations(store);
        assertThat(upload(lot,session,"ENTRY",UUID.randomUUID(),jpeg,ownerToken).getResponse().getStatus()).isEqualTo(404);
        verifyNoInteractions(store);
        assertThat(repository.reservedBytes()).isZero();
    }
}

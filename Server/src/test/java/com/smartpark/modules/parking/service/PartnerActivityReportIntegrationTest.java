package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.JwtService;
import com.smartpark.common.security.SmartParkPrincipal;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.annotation.DirtiesContext;
import java.net.URI;
import java.net.http.*;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties="smartpark.test.partner-activity-cloud=true")
@DirtiesContext(classMode=DirtiesContext.ClassMode.AFTER_CLASS)
class PartnerActivityReportIntegrationTest extends BookedEntryIntegrationTest {
    @Autowired PartnerActivityReportService reports;
    @Autowired JwtService jwt;
    @LocalServerPort int port;
    final LocalDate date=LocalDate.now(PartnerActivityReportService.HANOI).minusDays(1);
    final Instant start=date.atStartOfDay(PartnerActivityReportService.HANOI).toInstant();

    void allowManager(){
        jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,?,'MANAGER')",guard,lot);
        principal(guard,RoleName.MANAGER,lot);
    }
    UUID row(String status,Instant arrived,Instant departed){
        UUID id=UUID.randomUUID();
        jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,plate_normalized,entry_gate_id,exit_gate_id,tariff_id,entry_at,exit_at,
                  vehicle_type,status,total_fee,base_fee,ticket_qr_code)
                VALUES(?,?,?,?,?,?,?,?,'CAR',?,5000,5000,?)
                """,id,lot,"REPORT"+id.toString().replace("-","").substring(0,12),gate,departed==null?null:exitGate,tariff,
                Timestamp.from(arrived),departed==null?null:Timestamp.from(departed),status,"R"+id.toString().substring(0,24));
        return id;
    }
    UUID payment(UUID session,String purpose,String status,long amount){
        UUID id=UUID.randomUUID();
        jdbc.update("""
                INSERT INTO payments(id,lot_id,user_id,session_id,purpose,amount,provider,auth_method,status,idempotency_key,paid_at)
                VALUES(?,?,?,?,?,?,'WALLET','PIN',?,?,?)
                """,id,lot,driver,session,purpose,amount,status,"report-"+id,Timestamp.from(start.plusSeconds(10)));
        return id;
    }
    @Test void fullDayCountsIndependentOfListLimitAndNoPaidMarkerMoney(){
        allowManager();
        for(int i=0;i<82;i++)row("COMPLETED",start.plusSeconds(i),start.plusSeconds(i+100));
        row("COMPLETED",start.minusNanos(1000),start);
        row("CANCELLED",start,null);row("PAID",start,null);
        row("ACTIVE",start.plusSeconds(86400),null);
        var report=reports.get(lot,date,date);
        assertThat(report.days()).singleElement().satisfies(day->{assertThat(day.entries()).isEqualTo(83);assertThat(day.exits()).isEqualTo(83);});
        assertThat(report.currentPresence().paidWaitingExit()).isOne();
        assertThat(report.currentPresence().active()).isOne();
        assertThat(report.parkingPaymentRecords()).isEmpty();
        assertThat(report.reconciledCashVnd()).isNull();assertThat(report.netRevenueVnd()).isNull();
        assertThat(report.currentCapacity().available()).isZero();
    }
    @Test void paymentLineageAndRefundAndScope(){
        allowManager(); UUID session=row("COMPLETED",start,start.plusSeconds(20));
        payment(session,"PARKING_FEE","PAID",5000);payment(session,"ASSISTED_TOPUP","PAID",12345);
        payment(session,"PARKING_FEE","REFUNDED",12345);
        UUID refunded=payment(session,"PARKING_FEE","PAID",9000);
        jdbc.update("INSERT INTO refunds(payment_id,amount,method,reason,status,requested_by,request_key) VALUES(?,9000,'WALLET','Synthetic','COMPLETED',?,?)",refunded,guard,UUID.randomUUID());
        var report=reports.get(lot,date,date);
        assertThat(report.parkingPaymentRecords()).singleElement().satisfies(record->{
            assertThat(record.channel()).isEqualTo("WALLET");assertThat(record.count()).isOne();assertThat(record.recordedAmountVnd()).isEqualTo("5000");
        });
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isEqualTo(4);
        reject(()->reports.get(other,date,date),ErrorCode.FORBIDDEN);
        reject(()->reports.get(lot,date.minusDays(31),date),ErrorCode.VALIDATION_ERROR);
        assertThat(reports.get(lot,date.minusDays(30),date).days()).hasSize(31);
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=? AND lot_id=? AND role='MANAGER'",guard,lot);
        reject(()->reports.get(lot,date,date),ErrorCode.FORBIDDEN);
    }
    private String token(RoleName role){
        UUID sid=UUID.randomUUID();
        jdbc.update("""
                INSERT INTO auth_sessions(id,user_id,family_id,portal,refresh_token_hash,device_label,expires_at)
                VALUES(?,?,?,'PARTNER',?,'synthetic test',?)
                """,sid,guard,UUID.randomUUID(),sid.toString(),Timestamp.from(Instant.now().plusSeconds(600)));
        return jwt.issueAccessToken(new SmartParkPrincipal(guard,"SYNTHETIC",role.portalType(),sid,List.of(new SmartParkPrincipal.RoleGrant(role,lot))));
    }
    private void call(String method,String path,String bearer,int expected)throws Exception{
        var req=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path)).method(method,HttpRequest.BodyPublishers.noBody());
        if(bearer!=null)req.header("Authorization","Bearer "+bearer);
        var response=HttpClient.newHttpClient().send(req.build(),HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(expected);
        assertThat(response.headers().firstValue("Cache-Control").orElse("")).contains("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
    }
    @Test void realPrivateHttpNoGuardReportAndStrictDateScope()throws Exception {
        allowManager();String path="/api/v1/partner/lots/"+lot+"/reports/activity";
        String query="?from="+date+"&to="+date,managerToken=token(RoleName.MANAGER);
        call("GET",path+query,managerToken,200);call("GET",path+query,null,401);
        call("GET",path+query,token(RoleName.GUARD),403);
        call("GET",path,managerToken,422);call("GET",path+query+"&from="+date,managerToken,422);
        call("GET",path+"?from=2026-02-30&to=2026-02-30",managerToken,422);
        call("POST",path+query,managerToken,405);call("HEAD",path+query,managerToken,405);
        assertThat(count("SELECT count(*) FROM payments WHERE lot_id=?",lot)).isZero();
    }
}

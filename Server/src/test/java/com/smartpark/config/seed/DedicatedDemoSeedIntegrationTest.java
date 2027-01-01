package com.smartpark.config.seed;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.domain.PortalType;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

class DedicatedDemoSeedIntegrationTest {
    @Test void defaultOffAndProductionCannotActivateSeeder() {
        var context = new ApplicationContextRunner()
                .withUserConfiguration(DedicatedDemoSeedRunner.class)
                .withBean(JdbcTemplate.class, () -> org.mockito.Mockito.mock(JdbcTemplate.class))
                .withBean(PasswordEncoder.class, BCryptPasswordEncoder::new)
                .withBean(Clock.class, Clock::systemUTC);
        context.withPropertyValues("spring.profiles.active=demo").run(c ->
                assertThat(c).doesNotHaveBean(DedicatedDemoSeedRunner.class));
        context.withPropertyValues("spring.profiles.active=prod,demo","smartpark.demo.seed.enabled=true").run(c ->
                assertThat(c).doesNotHaveBean(DedicatedDemoSeedRunner.class));
        context.withPropertyValues("spring.profiles.active=demo","smartpark.demo.seed.enabled=true").run(c ->
                assertThat(c).hasSingleBean(DedicatedDemoSeedRunner.class));
    }

    @Test void guardedDatasetIsIdempotentAndTenantScoped() throws Exception {
        String database = "smartpark_demo_fixture";
        String marker = UUID.randomUUID().toString().replace("-","").repeat(2);
        String password = UUID.randomUUID().toString();
        var encoder = new BCryptPasswordEncoder();
        try (var pg = EmbeddedPostgres.builder().setServerConfig("unix_socket_directories", "").start()) {
            try(var c=pg.getPostgresDatabase().getConnection(); var q=c.createStatement()) {
                q.execute("create database "+database);
            }
            var ds = new DriverManagerDataSource(pg.getJdbcUrl("postgres",database),"postgres","postgres");
            Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
            var db = new JdbcTemplate(ds);
            var tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
            var clock = Clock.fixed(Instant.parse("2026-12-31T05:00:00Z"), ZoneOffset.UTC);
            var runner = new DedicatedDemoSeedRunner(db,encoder,database,marker,password,clock);

            assertThatThrownBy(() -> tx.executeWithoutResult(s -> runner.run(null))).isInstanceOf(IllegalStateException.class);
            assertThat(count(db,"users")).isZero();
            db.execute("create table public.smartpark_demo_seed_guard(marker text not null,seeded_at timestamptz)");
            db.update("insert into public.smartpark_demo_seed_guard(marker) values (?)",marker);
            var wrongMarker = new DedicatedDemoSeedRunner(db,encoder,database,"0".repeat(64),password,clock);
            assertThatThrownBy(() -> tx.executeWithoutResult(s -> wrongMarker.run(null))).isInstanceOf(IllegalStateException.class);
            assertThat(count(db,"lots")).isZero();

            db.update("insert into users(email,phone,smart_id,full_name,password_hash) values ('other@example.invalid','0000009999','SP-OTHER','Other fixture',?)",encoder.encode(password));
            assertThatThrownBy(() -> tx.executeWithoutResult(s -> runner.run(null))).isInstanceOf(IllegalStateException.class);
            assertThat(count(db,"users")).isEqualTo(1);
            assertThat(count(db,"lots")).isZero();
            db.update("delete from users");
            tx.executeWithoutResult(s -> runner.run(null));

            assertThat(count(db,"users")).isEqualTo(23);
            assertThat(count(db,"lots")).isEqualTo(6);
            assertThat(count(db,"parking_sessions")).isEqualTo(384);
            assertThat(count(db,"payments")).isEqualTo(366);
            assertThat(db.queryForObject("select count(distinct role) from user_roles",Long.class)).isEqualTo(8);
            assertThat(db.queryForObject("select count(distinct lot_type) from lots where status='ACTIVE'",Long.class)).isEqualTo(6);
            assertThat(db.queryForObject("select count(distinct operating_mode) from lots",Long.class)).isEqualTo(3);
            assertThat(db.queryForObject("select count(*) from lot_capabilities where enabled=true and capability='PHOTO_CAPTURE' and lot_id in(select id from lots where operating_mode='MANUAL')",Long.class)).isZero();
            assertThat(db.queryForList("select count(*) from parking_sessions group by lot_id",Long.class)).containsOnly(64L);
            assertThat(db.queryForObject("select count(*) from parking_sessions where exit_at is not null and (entry_at>=paid_at or paid_at>exit_at)",Long.class)).isZero();
            assertThat(db.queryForObject("select count(*) from parking_sessions where status='COMPLETED' and exit_at is not null",Long.class)).isEqualTo(360);
            assertThat(db.queryForObject("select count(*) from parking_sessions where status in ('ACTIVE','AWAITING_PAYMENT','PAID','EXCEPTION')",Long.class)).isEqualTo(24);
            assertThat(db.queryForObject("""
                select count(*) from lot_capacities c where c.capacity < (
                    select count(*) from parking_sessions s where s.lot_id=c.lot_id and s.vehicle_type=c.vehicle_type and s.status in ('ACTIVE','AWAITING_PAYMENT','PAID','EXCEPTION')
                ) + (select count(*) from capacity_holds h where h.lot_id=c.lot_id and h.vehicle_type=c.vehicle_type and h.status='HELD')
                """,Long.class)).isZero();
            assertThat(db.queryForObject("select count(*) from payments p join parking_sessions s on p.session_id=s.id where p.amount<>s.total_fee or p.paid_at<>s.paid_at or p.lot_id<>s.lot_id",Long.class)).isZero();
            assertThat(db.queryForObject("select count(*) from shifts sh where sh.status='RECONCILED' and sh.expected_cash<>(select sum(p.amount) from payments p where p.shift_id=sh.id)",Long.class)).isZero();
            assertThat(count(db,"images")).isZero();
            assertThat(count(db,"topup_orders")).isZero();
            assertThat(count(db,"wallet_transactions")).isZero();
            assertThat(db.queryForObject("select count(*) from users where phone_verified or two_fa_enabled",Long.class)).isZero();
            assertThat(db.queryForObject("select count(*) from parking_sessions where user_id=(select id from users where email='driver@smartpark.invalid')",Long.class)).isEqualTo(7);

            var owner = db.queryForMap("select u.id,u.smart_id,u.password_hash,r.lot_id from users u join user_roles r on r.user_id=u.id where email='owner-0@smartpark.invalid'");
            UUID lot = (UUID)owner.get("lot_id");
            assertThat(encoder.matches(password,(String)owner.get("password_hash"))).isTrue();
            var principal = new SmartParkPrincipal((UUID)owner.get("id"),(String)owner.get("smart_id"),
                    PortalType.PARTNER,UUID.randomUUID(),List.of(new SmartParkPrincipal.RoleGrant(RoleName.OWNER,lot)));
            var auth = new TenantAuthorizationService();
            try {
                SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(principal,null,List.of()));
                assertThat(auth.requirePartnerLotAccess(lot,RoleName.OWNER)).isEqualTo(principal);
                UUID other = db.queryForObject("select id from lots where id<>? limit 1",UUID.class,lot);
                assertThatThrownBy(() -> auth.requirePartnerLotAccess(other,RoleName.OWNER)).isInstanceOf(ApiException.class);
                assertThatThrownBy(auth::requireControlRole).isInstanceOf(ApiException.class);
            } finally { SecurityContextHolder.clearContext(); }

            var prior = db.queryForList("select id from parking_sessions order by id",UUID.class);
            db.update("update users set full_name='DEMO edited' where email='owner-0@smartpark.invalid'");
            tx.executeWithoutResult(s -> runner.run(null));
            assertThat(db.queryForList("select id from parking_sessions order by id",UUID.class)).isEqualTo(prior);
            assertThat(db.queryForObject("select full_name from users where email='owner-0@smartpark.invalid'",String.class)).isEqualTo("DEMO edited");
            assertThat(count(db,"payments")).isEqualTo(366);

            db.update("insert into users(email,phone,smart_id,full_name,password_hash) values ('added@example.invalid','0000009999','SP-ADDED','Added fixture',?)",encoder.encode(password));
            assertThatThrownBy(() -> tx.executeWithoutResult(s -> runner.run(null))).isInstanceOf(IllegalStateException.class);
            assertThat(count(db,"users")).isEqualTo(24);
            assertThat(count(db,"parking_sessions")).isEqualTo(384);
        }
    }
    private long count(JdbcTemplate db,String table) {
        return db.queryForObject("select count(*) from "+table,Long.class);
    }
}

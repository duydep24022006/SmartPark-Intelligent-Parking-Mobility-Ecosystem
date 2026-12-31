package com.smartpark.modules.contract;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.api.GlobalExceptionHandler;
import com.smartpark.common.domain.PortalType;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.marketing.controller.ControlMarketingController;
import com.smartpark.modules.marketing.dto.request.CreateCampaignRequest;
import com.smartpark.modules.marketing.service.MarketingLoyaltyService;
import com.smartpark.modules.pass.controller.PartnerServicePlanController;
import com.smartpark.modules.pass.dto.request.CreateServicePlanRequest;
import com.smartpark.modules.pass.service.PartnerServicePlanService;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.validation.beanvalidation.LocalValidatorFactoryBean;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Narrow create-contract tests: isolated PostgreSQL, synthetic configuration, no live authentication. */
class CreatePlanCampaignContractTest {
    private static final UUID LOT = UUID.fromString("00000000-0000-0000-0000-000000000071");
    private static final UUID ACTOR = UUID.fromString("00000000-0000-0000-0000-000000000072");
    private static final Instant NOW = Instant.parse("2026-12-31T00:00:00Z");
    private static final Clock CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);
    private static final String PASS_PATH = "/api/v1/partner/lots/" + LOT + "/services";
    private static final String CAMPAIGN_PATH = "/api/v1/super-admin/marketing/campaigns";
    private static final ObjectMapper JSON = new ObjectMapper().registerModule(new JavaTimeModule());
    private static EmbeddedPostgres postgres;
    private static JdbcTemplate jdbc;
    private static TransactionTemplate tx;
    private static LocalValidatorFactoryBean validator;

    @BeforeAll
    static void startFixtures() throws Exception {
        postgres = EmbeddedPostgres.builder().setServerConfig("listen_addresses", "127.0.0.1")
                .setServerConfig("unix_socket_directories", "").start();
        Flyway.configure().dataSource(postgres.getJdbcUrl("postgres", "postgres"), "postgres", "postgres")
                .locations("classpath:db/migration").load().migrate();
        var dataSource = postgres.getPostgresDatabase();
        jdbc = new JdbcTemplate(dataSource);
        tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        validator = new LocalValidatorFactoryBean();
        validator.afterPropertiesSet();
    }

    @AfterAll
    static void stopFixtures() throws Exception {
        if (validator != null) validator.close();
        if (postgres != null) postgres.close();
    }

    private static CreateServicePlanRequest pass(String name, Integer days) {
        return new CreateServicePlanRequest(name, "CAR", 10000, days);
    }

    private static CreateCampaignRequest campaign(String code, String title, String sponsor, Integer days, Instant until) {
        return new CreateCampaignRequest(code, title, sponsor, "FIXED_VND", 1000, 1000L,
                10, NOW, until, days);
    }

    private static Stream<Arguments> textCases() {
        return Stream.of("name", "title", "partnerName").flatMap(field -> {
            int max = field.equals("title") ? 150 : 100;
            return Stream.of(
                    Arguments.of(field, "A".repeat(max - 1), true),
                    Arguments.of(field, "A".repeat(max), true),
                    Arguments.of(field, "A".repeat(max + 1), false),
                    Arguments.of(field, "A".repeat(max + 50), false),
                    Arguments.of(field, "A".repeat(max - 1) + "\u1ebf", true),
                    Arguments.of(field, "A".repeat(max - 1) + "e\u0302\u0301", false),
                    Arguments.of(field, "A".repeat(max - 2) + "\ud83d\ude97", true),
                    Arguments.of(field, "A".repeat(max - 1) + "\ud83d\ude97", false)
            );
        });
    }

    @ParameterizedTest(name = "{0}: text boundary case {index}")
    @MethodSource("textCases")
    void realMvcTextBoundary(String field, String value, boolean accepted) throws Exception {
        var passService = mock(PartnerServicePlanService.class);
        var marketing = mock(MarketingLoyaltyService.class);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(
                        new PartnerServicePlanController(passService), new ControlMarketingController(marketing))
                .setControllerAdvice(new GlobalExceptionHandler()).setValidator(validator).build();
        boolean isPass = field.equals("name");
        Object body = isPass ? pass(value, 30)
                : campaign("SYNTHCASE", field.equals("title") ? value : "Mẫu",
                field.equals("partnerName") ? value : "Mẫu", 30, null);
        var result = mvc.perform(post(isPass ? PASS_PATH : CAMPAIGN_PATH).contentType(APPLICATION_JSON)
                .content(JSON.writeValueAsBytes(body)));
        if (accepted) {
            result.andExpect(status().isOk());
            if (isPass) verify(passService).createService(eq(LOT), any(CreateServicePlanRequest.class));
            else verify(marketing).createCampaign(any(CreateCampaignRequest.class));
        } else {
            result.andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                    .andExpect(jsonPath("$.fieldErrors[0].field").value(field));
            verifyNoInteractions(passService, marketing);
        }
    }

    private static Stream<Arguments> passDays() {
        return Stream.of(Arguments.of((Integer) null, true), Arguments.of(0, false), Arguments.of(1, true),
                Arguments.of(365, true), Arguments.of(366, false), Arguments.of(3650, false));
    }

    @ParameterizedTest(name = "pass days {0}")
    @MethodSource("passDays")
    void realMvcPassDays(Integer days, boolean accepted) throws Exception {
        var service = mock(PartnerServicePlanService.class);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new PartnerServicePlanController(service))
                .setControllerAdvice(new GlobalExceptionHandler()).setValidator(validator).build();
        var result = mvc.perform(post(PASS_PATH).contentType(APPLICATION_JSON).content(JSON.writeValueAsBytes(pass("Mẫu", days))));
        if (accepted) {
            result.andExpect(status().isOk());
            verify(service).createService(eq(LOT), any(CreateServicePlanRequest.class));
        } else {
            result.andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                    .andExpect(jsonPath("$.fieldErrors[0].field").value("validDays"));
            verifyNoInteractions(service);
        }
    }

    @Test
    void explicitMarketingDateDoesNotInheritTheServicePlanDaysLimit() throws Exception {
        var service = mock(MarketingLoyaltyService.class);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new ControlMarketingController(service))
                .setControllerAdvice(new GlobalExceptionHandler()).setValidator(validator).build();
        Instant explicit = NOW.plusSeconds(400L * 86400);
        for (Integer ignoredDays : new Integer[]{366, 3650, null}) {
            mvc.perform(post(CAMPAIGN_PATH).contentType(APPLICATION_JSON)
                    .content(JSON.writeValueAsBytes(campaign("EXPLICIT", null, null, ignoredDays, explicit))))
                    .andExpect(status().isOk());
        }
        verify(service, times(3)).createCampaign(any(CreateCampaignRequest.class));
    }

    private static TenantAuthorizationService fixtureAuthorization() {
        var auth = mock(TenantAuthorizationService.class);
        var partner = new SmartParkPrincipal(ACTOR, "SYNTH", PortalType.PARTNER, null,
                List.of(new SmartParkPrincipal.RoleGrant(RoleName.OWNER, LOT)));
        var control = new SmartParkPrincipal(ACTOR, "SYNTH", PortalType.CONTROL, null,
                List.of(new SmartParkPrincipal.RoleGrant(RoleName.SYS_ADMIN, null)));
        when(auth.requirePartnerLotAccess(eq(LOT), any(RoleName[].class))).thenReturn(partner);
        when(auth.requireControlRole(any(RoleName[].class))).thenReturn(control);
        return auth;
    }

    private static void inRollback(Runnable operation) {
        try {
            tx.executeWithoutResult(status -> {
                status.setRollbackOnly();
                jdbc.update("INSERT INTO lots (id,name,address,latitude,longitude) VALUES (?,?,?,?,?)",
                        LOT, "SP27 synthetic lot", "Synthetic address", 21.0, 105.0);
                operation.run();
            });
        } finally {
            assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM lots WHERE id=?", Integer.class, LOT));
            assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM pass_plans", Integer.class));
            assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM promotions", Integer.class));
        }
    }

    private static Stream<Arguments> excessiveServiceTexts() {
        return Stream.of(
                Arguments.of("name", "A".repeat(101)), Arguments.of("name", "A".repeat(150)),
                Arguments.of("title", "A".repeat(151)), Arguments.of("title", "A".repeat(200)),
                Arguments.of("partnerName", "A".repeat(101)), Arguments.of("partnerName", "A".repeat(150)),
                Arguments.of("name", "A".repeat(99) + "\ud83d\ude97"),
                Arguments.of("title", "A".repeat(149) + "e\u0302\u0301"),
                Arguments.of("partnerName", "A".repeat(99) + "\ud83d\ude97"));
    }

    @ParameterizedTest(name = "{0}: direct service invalid text {index}")
    @MethodSource("excessiveServiceTexts")
    void serviceRejectsBeforeJdbcAndAudit(String field, String value) {
        var audit = mock(AuditService.class);
        var database = mock(JdbcTemplate.class);
        var auth = fixtureAuthorization();
        var plan = new PartnerServicePlanService(database, auth, audit);
        var marketing = new MarketingLoyaltyService(database, auth, audit, CLOCK);
        ApiException error = assertThrows(ApiException.class, () -> {
            if (field.equals("name")) plan.createService(LOT, pass(value, 30));
            else marketing.createCampaign(campaign("SYNTHCASE", field.equals("title") ? value : "Mẫu",
                    field.equals("partnerName") ? value : "Mẫu", 30, null));
        });
        assertEquals(ErrorCode.VALIDATION_ERROR, error.errorCode());
        assertEquals(field, error.fieldErrors().getFirst().field());
        verifyNoInteractions(database, audit);
    }

    @ParameterizedTest(name = "{0}: real PostgreSQL no invalid insert {index}")
    @MethodSource("excessiveServiceTexts")
    void invalidTextLeavesDisposableDatabaseAndAuditUntouched(String field, String value) {
        inRollback(() -> {
            var auth = fixtureAuthorization();
            var audit = mock(AuditService.class);
            var plan = new PartnerServicePlanService(jdbc, auth, audit);
            var marketing = new MarketingLoyaltyService(jdbc, auth, audit, CLOCK);
            ApiException error = assertThrows(ApiException.class, () -> {
                if (field.equals("name")) plan.createService(LOT, pass(value, 30));
                else marketing.createCampaign(campaign("INVALIDTEXT", field.equals("title") ? value : "Mẫu",
                        field.equals("partnerName") ? value : "Mẫu", 30, null));
            });
            assertEquals(ErrorCode.VALIDATION_ERROR, error.errorCode());
            assertEquals(field, error.fieldErrors().getFirst().field());
            assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM pass_plans", Integer.class));
            assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM promotions", Integer.class));
            verifyNoInteractions(audit);
        });
    }

    @Test
    void acceptedTextIsActuallyStoredAndDefaultsAreUnchanged() {
        inRollback(() -> {
            var auth = fixtureAuthorization();
            var audit = mock(AuditService.class);
            var plan = new PartnerServicePlanService(jdbc, auth, audit);
            var marketing = new MarketingLoyaltyService(jdbc, auth, audit, CLOCK);
            String name = "A".repeat(99) + "\u1ebf";
            var created = plan.createService(LOT, pass(" " + name + " ", null));
            assertEquals(name, jdbc.queryForObject("SELECT name FROM pass_plans WHERE id=?", String.class, created.id()));
            assertEquals(30, created.validDays());
            String title = "B".repeat(148) + "\ud83d\ude97";
            String sponsor = "C".repeat(99) + "\u1ebf";
            var promo = marketing.createCampaign(campaign("SYNTHBOUND", title, sponsor, 365, null));
            assertEquals(title, jdbc.queryForObject("SELECT title FROM promotions WHERE id=?", String.class, promo.id()));
            assertEquals(sponsor, jdbc.queryForObject("SELECT partner_name FROM promotions WHERE id=?", String.class, promo.id()));
            var defaults = marketing.createCampaign(campaign("SYNTHDEFAULT", " ", null, null, null));
            assertEquals("Chiến dịch SYNTHDEFAULT", jdbc.queryForObject("SELECT title FROM promotions WHERE id=?", String.class, defaults.id()));
            assertEquals("SmartPark", jdbc.queryForObject("SELECT partner_name FROM promotions WHERE id=?", String.class, defaults.id()));
            assertEquals(NOW.plusSeconds(30L * 86400), defaults.validUntil());
        });
    }

    @Test
    void directServiceValidDaysAndExplicitMarketingUntilPreserveExistingPolicy() {
        inRollback(() -> {
            var auth = fixtureAuthorization();
            var audit = mock(AuditService.class);
            var plan = new PartnerServicePlanService(jdbc, auth, audit);
            var marketing = new MarketingLoyaltyService(jdbc, auth, audit, CLOCK);
            assertEquals(1, plan.createService(LOT, pass("One day", 1)).validDays());
            assertEquals(365, plan.createService(LOT, pass("365 days", 365)).validDays());
            for (int days : new int[]{0, 366, 3650}) {
                ApiException ex = assertThrows(ApiException.class, () -> plan.createService(LOT, pass("Rejected", days)));
                assertEquals(ErrorCode.VALIDATION_ERROR, ex.errorCode());
            }
            assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM pass_plans", Integer.class));
            for (int days : new int[]{0, 366}) {
                ApiException ex = assertThrows(ApiException.class, () -> marketing.createCampaign(campaign("REJECT"+days, null, null, days, null)));
                assertEquals(ErrorCode.VALIDATION_ERROR, ex.errorCode());
            }
            var one = marketing.createCampaign(campaign("DAYSONE", null, null, 1, null));
            assertEquals(NOW.plusSeconds(86400), one.validUntil());
            Instant explicit = NOW.plusSeconds(400L * 86400);
            var date = marketing.createCampaign(campaign("EXPLICITDATE", null, null, 366, explicit));
            assertEquals(explicit, date.validUntil());
            assertEquals(ErrorCode.VALIDATION_ERROR, assertThrows(ApiException.class,
                    () -> marketing.createCampaign(campaign("REJECTDATE", null, null, 30, NOW))).errorCode());
            assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM promotions", Integer.class));
        });
    }

    @Test
    void actualDuplicateCodeStillReturnsVersionConflict() {
        inRollback(() -> {
            var auth = fixtureAuthorization();
            var audit = mock(AuditService.class);
            var marketing = new MarketingLoyaltyService(jdbc, auth, audit, CLOCK);
            marketing.createCampaign(campaign("SYNTHDUP", null, null, 30, null));
            assertEquals(ErrorCode.VERSION_CONFLICT, assertThrows(ApiException.class,
                    () -> marketing.createCampaign(campaign("SYNTHDUP", null, null, 30, null))).errorCode());
        });
    }
}

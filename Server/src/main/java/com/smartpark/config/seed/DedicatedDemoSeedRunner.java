package com.smartpark.config.seed;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.stream.IntStream;

/**
 * Explicit, disposable demo only. The operator provisions the database and guard table
 * independently; neither migrations nor this runner create the guard. Never use prod.
 * Guard schema: public.smartpark_demo_seed_guard(marker text not null, seeded_at timestamptz).
 * Control demo accounts deliberately require normal OTP enrollment before actual login.
 * No OTP delivery, provider calls, images, QR tokens or real accounts are created here.
 */
@Component
@Profile("demo & !prod & !dev & !test")
@ConditionalOnProperty(prefix = "smartpark.demo.seed", name = "enabled", havingValue = "true")
public class DedicatedDemoSeedRunner implements ApplicationRunner {
    private static final List<String> TYPES = List.of("HOUSEHOLD", "MINI_APARTMENT", "RESIDENTIAL",
            "OFFICE", "COMMERCIAL", "PUBLIC");
    private static final List<String> FLAGS = List.of("MANUAL_ENTRY", "QR_SCAN", "PHOTO_CAPTURE",
            "RESIDENT_MANAGEMENT", "MONTHLY_PASS", "GUEST_PARKING", "CASH_PAYMENT", "WALLET_PAYMENT",
            "RESERVATION", "SHIFT_MANAGEMENT", "MULTI_GATE", "ALPR", "AUTO_BARRIER");
    private final JdbcTemplate db;
    private final PasswordEncoder encoder;
    private final String database, marker, password;
    private final Clock clock;

    public DedicatedDemoSeedRunner(JdbcTemplate db, PasswordEncoder encoder,
            @Value("${smartpark.demo.seed.database:}") String database,
            @Value("${smartpark.demo.seed.marker:}") String marker,
            @Value("${smartpark.demo.seed.password:}") String password,
            Clock clock) {
        this.db = db;
        this.encoder = encoder;
        this.database = database;
        this.marker = marker;
        this.password = password;
        this.clock = clock;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments ignored) {
        if (!database.matches("smartpark_demo_[a-z0-9_]{1,32}") || !marker.matches("[a-f0-9]{64}")
                || !database.equals(db.queryForObject("select current_database()", String.class))
                || !Boolean.TRUE.equals(db.queryForObject(
                        "select to_regclass('public.smartpark_demo_seed_guard') is not null", Boolean.class))) {
            throw rejected();
        }
        // Serialize concurrent seed attempts and block an account/lot insertion during provisioning.
        db.execute("LOCK TABLE public.smartpark_demo_seed_guard, users, lots IN SHARE ROW EXCLUSIVE MODE");
        var guards = db.query("select marker,seeded_at from public.smartpark_demo_seed_guard limit 2",
                (rs, row) -> new Guard(rs.getString(1), rs.getTimestamp(2)));
        if (guards.size() != 1 || !marker.equals(guards.getFirst().marker())) throw rejected();

        var expectedUsers = users();
        var expectedLots = IntStream.range(0, 6).mapToObj(i -> id("lot-" + i)).toList();
        if (guards.getFirst().seededAt() != null) {
            // Never repair, reset passwords, or append rows after first seed. User changes stay intact.
            if (!sameIds("users", expectedUsers.stream().map(Account::id).toList())
                    || !sameIds("lots", expectedLots)) throw rejected();
            return;
        }
        if (!empty("users") || !empty("lots") || !empty("parking_sessions") || !empty("payments")
                || !empty("wallets") || !empty("auth_sessions")
                || password.length() < 12 || password.getBytes(StandardCharsets.UTF_8).length > 72) throw rejected();

        var anchor = clock.instant();

        for (int i = 0; i < expectedUsers.size(); i++) {
            var account = expectedUsers.get(i);
            db.update("""
                    INSERT INTO users(id,email,phone,smart_id,full_name,password_hash,phone_verified)
                    VALUES (?,?,?,?,?,?,false)
                    """, account.id(), account.name() + "@smartpark.invalid", "000000" + String.format(Locale.ROOT,"%04d", i),
                    "SP-DEMO-" + String.format(Locale.ROOT,"%03d", i), "DEMO " + account.name(), encoder.encode(password));
        }

        UUID driver = id("user-driver");
        db.update("INSERT INTO wallets(id,user_id) VALUES (?,?)", id("wallet-driver"), driver);
        for (int i = 0; i < TYPES.size(); i++) seedLot(i, anchor);
        UUID reservation = id("reservation-driver");
        db.update("""
                INSERT INTO reservations(id,lot_id,user_id,vehicle_id,arrival_at,hold_until,status,vehicle_type)
                VALUES (?,?,?,?,?,?,'CONFIRMED','MOTORBIKE')
                """, reservation, id("lot-2"), driver, id("vehicle-2"),
                Timestamp.from(anchor.plusSeconds(1800)), Timestamp.from(anchor.plusSeconds(3600)));
        db.update("""
                INSERT INTO capacity_holds(id,lot_id,vehicle_type,reservation_id,status,expires_at)
                VALUES (?,?,'MOTORBIKE',?,'HELD',?)
                """, id("hold-driver"), id("lot-2"), reservation, Timestamp.from(anchor.plusSeconds(3600)));
        for (var account : expectedUsers) {
            db.update("INSERT INTO user_roles(id,user_id,lot_id,role,status) VALUES (?,?,?,?, 'ACTIVE')",
                    id("role-" + account.name()), account.id(), account.lot() == null ? null : id("lot-" + account.lot()), account.role());
        }
        db.update("UPDATE public.smartpark_demo_seed_guard SET seeded_at=? WHERE marker=?",
                Timestamp.from(anchor), marker);
    }

    private void seedLot(int i, Instant anchor) {
        UUID lot = id("lot-" + i);
        boolean manual = i < 2;
        boolean automated = i >= 4;
        boolean residential = i == 1 || i == 2;
        String mode = manual ? "MANUAL" : automated ? "AUTOMATED" : "SEMI_AUTOMATED";
        db.update("""
                INSERT INTO lots(id,name,address,latitude,longitude,status,lot_type,environment,operating_mode,ui_preset)
                VALUES (?,?,?,?,?,'ACTIVE',?,?,?,?)
                """, lot, "DEMO " + TYPES.get(i), "Synthetic Hanoi location " + (i + 1),
                21.01 + i * 0.005, 105.81 + i * 0.005, TYPES.get(i), i == 0 || i == 5 ? "OUTDOOR" : "INDOOR",
                mode, manual ? "LITE" : automated ? "ADVANCED" : "STANDARD");
        for (String flag : FLAGS) {
            boolean enabled = switch (flag) {
                case "MANUAL_ENTRY", "GUEST_PARKING", "CASH_PAYMENT" -> true;
                case "QR_SCAN", "PHOTO_CAPTURE", "SHIFT_MANAGEMENT", "WALLET_PAYMENT", "RESERVATION" -> !manual;
                case "RESIDENT_MANAGEMENT", "MONTHLY_PASS" -> residential;
                case "MULTI_GATE", "ALPR", "AUTO_BARRIER" -> automated;
                default -> false;
            };
            db.update("INSERT INTO lot_capabilities(id,lot_id,capability,enabled) VALUES (?,?,?,?)",
                    id("cap-" + i + "-" + flag), lot, flag, enabled);
        }
        UUID in = id("in-" + i), out = manual ? in : id("out-" + i);
        db.update("INSERT INTO gates(id,lot_id,code,direction) VALUES (?,?,?,?)",
                in, lot, "DEMO-IN", manual ? "BOTH" : "ENTRY");
        if (!manual) db.update("INSERT INTO gates(id,lot_id,code,direction) VALUES (?,?,'DEMO-OUT','EXIT')", out, lot);
        for (String vehicle : (i == 0 ? List.of("MOTORBIKE") : List.of("MOTORBIKE","CAR"))) {
            UUID tariff = id("tariff-" + i + "-" + vehicle);
            int cap = vehicle.equals("CAR") ? 24 + i * 4 : 40 + i * 12;
            db.update("INSERT INTO lot_capacities(id,lot_id,vehicle_type,capacity,reservation_quota) VALUES (?,?,?,?,?)",
                    id("capacity-" + i + "-" + vehicle), lot, vehicle, cap, manual ? 0 : 4);
            db.update("""
                    INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from)
                    VALUES (?,?,?,1,'PUBLISHED',?)
                    """, tariff, lot, vehicle, Timestamp.from(anchor.minusSeconds(35L*86400)));
            db.update("""
                    INSERT INTO tariff_rules(id,tariff_id,rule_type,day_mask,block_minutes,price)
                    VALUES (?,?,'ELAPSED_BLOCK',127,60,?)
                    """, id("tariff-rule-" + i + "-" + vehicle), tariff, vehicle.equals("CAR") ? 20000 : 5000);
        }

        db.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES (?,?,?,'MOTORBIKE')",
                id("vehicle-" + i), id("user-driver"), "DEMODRV" + i);
        // 60 completed visits per lot over the last 30 days plus four present vehicles.
        // Cash receipts are explicitly synthetic, with one reconciled historical shift per day.
        for (int day = 1; day <= 30; day++) {
            var date = anchor.atZone(ZoneId.of("Asia/Ho_Chi_Minh")).toLocalDate().minusDays(day);
            Instant opened = date.atTime(7,0).atZone(ZoneId.of("Asia/Ho_Chi_Minh")).toInstant();
            UUID shift = id("shift-" + i + "-" + day);
            int sum = i == 0 ? 10000 : 25000;
            db.update("""
                    INSERT INTO shifts(id,lot_id,guard_id,opened_at,closed_at,expected_cash,counted_cash,difference,status)
                    VALUES (?,?,?,?,?,?,?,0,'RECONCILED')
                    """, shift, lot, id("user-guard-" + i), Timestamp.from(opened),
                    Timestamp.from(opened.plusSeconds(12*3600)), sum, sum);
            for (int time = 0; time < 2; time++) {
                String vehicle = i != 0 && time == 1 ? "CAR" : "MOTORBIKE";
                Instant entered = opened.plusSeconds((time == 0 ? 1 : 9)*3600);
                session(i, day*2+time, vehicle, in, out, "COMPLETED", entered, entered.plusSeconds(3600), shift);
            }
        }
        UUID shift = id("shift-open-" + i);
        db.update("INSERT INTO shifts(id,lot_id,guard_id,opened_at,status) VALUES (?,?,?,?,'OPEN')",
                shift, lot, id("user-guard-" + i), Timestamp.from(anchor.minusSeconds(4*3600)));
        for (int n = 0; n < 4; n++) {
            String status = List.of("ACTIVE","AWAITING_PAYMENT","PAID","EXCEPTION").get(n);
            String vehicle = i != 0 && n % 2 == 1 ? "CAR" : "MOTORBIKE";
            session(i, 100+n, vehicle, in, null, status, anchor.minusSeconds(3600),
                    n == 2 ? anchor.minusSeconds(60) : null, shift);
        }
    }

    private void session(int lotNumber, int number, String vehicle, UUID in, UUID out, String status,
            Instant entry, Instant paid, UUID shift) {
        UUID lot = id("lot-" + lotNumber), session = id("session-" + lotNumber + "-" + number);
        int fee = vehicle.equals("CAR") ? 20000 : 5000;
        boolean driverVisit = number == 2 || (lotNumber == 0 && number == 100);
        UUID driver = driverVisit ? id("user-driver") : null;
        UUID driverVehicle = driverVisit ? id("vehicle-" + lotNumber) : null;
        String plate = driverVisit ? "DEMODRV" + lotNumber : "DEMO"+lotNumber+String.format(Locale.ROOT,"%03d",number);
        db.update("""
                INSERT INTO parking_sessions(id,lot_id,user_id,vehicle_id,plate_normalized,entry_gate_id,exit_gate_id,tariff_id,
                    status,entry_at,paid_at,exit_at,base_fee,total_fee,vehicle_type,parking_note,created_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'DEMO synthetic visit',?)
                """, session, lot, driver, driverVehicle, plate, in, out,
                id("tariff-" + lotNumber + "-" + vehicle), status, Timestamp.from(entry),
                paid == null ? null : Timestamp.from(paid), out == null ? null : Timestamp.from(paid),
                fee, fee, vehicle, Timestamp.from(entry));
        if (paid != null) {
            db.update("""
                    INSERT INTO payments(id,lot_id,user_id,session_id,shift_id,purpose,amount,provider,auth_method,status,idempotency_key,paid_at,created_at)
                    VALUES (?,?,?,?,?,'PARKING_FEE',?,'CASH','CASH','PAID',?,?,?)
                    """, id("payment-" + lotNumber + "-" + number), lot, driver, session, shift, fee,
                    "demo-session-" + session, Timestamp.from(paid), Timestamp.from(paid));
        }
    }

    private static List<Account> users() {
        List<Account> list = new ArrayList<>();
        for (String role : List.of("SYS_ADMIN","SYS_ACCOUNTANT","SYS_SUPPORT","DRIVER","GUEST")) {
            list.add(account(role.toLowerCase(Locale.ROOT), role, null));
        }
        for (int i = 0; i < TYPES.size(); i++) {
            for (String role : List.of("OWNER","MANAGER","GUARD")) {
                list.add(account(role.toLowerCase(Locale.ROOT)+"-"+i, role, i));
            }
        }
        return List.copyOf(list);
    }
    private static Account account(String name, String role, Integer lot) {
        return new Account(id("user-"+name), name, role, lot);
    }
    private boolean empty(String table) {
        return Boolean.TRUE.equals(db.queryForObject("SELECT NOT EXISTS(SELECT 1 FROM "+table+")",Boolean.class));
    }
    private boolean sameIds(String table, List<UUID> expected) {
        var actual=db.query("SELECT id FROM "+table+" LIMIT "+(expected.size()+1),(rs,n)->rs.getObject(1,UUID.class));
        return actual.size()==expected.size() && actual.containsAll(expected);
    }
    private static UUID id(String label) {
        return UUID.nameUUIDFromBytes(("smartpark-dedicated-demo-v1:"+label).getBytes(StandardCharsets.UTF_8));
    }
    private static IllegalStateException rejected() {
        return new IllegalStateException("Demo seed refused: dedicated database, marker and empty/exact manifest required");
    }
    private record Guard(String marker, Timestamp seededAt) {}
    private record Account(UUID id, String name, String role, Integer lot) {}
}

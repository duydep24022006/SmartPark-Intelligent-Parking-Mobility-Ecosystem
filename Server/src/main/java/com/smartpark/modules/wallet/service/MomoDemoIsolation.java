package com.smartpark.modules.wallet.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/** Opt-in attestation for a separately provisioned disposable demo database; never migrated into ordinary DBs. */
@Component
final class MomoDemoIsolation {
    private final MomoSandbox gateway;
    private final JdbcTemplate db;
    private final String database,marker;
    private final Set<UUID> allowed;

    MomoDemoIsolation(MomoSandbox gateway, JdbcTemplate db,
            @Value("${smartpark.momo.sandbox.dedicated-demo.database:}") String database,
            @Value("${smartpark.momo.sandbox.dedicated-demo.marker:}") String marker,
            @Value("${smartpark.momo.sandbox.dedicated-demo.user-ids:}") String allowlist) {
        this.gateway=gateway; this.db=db; this.database=database; this.marker=marker;
        Set<UUID> parsed=new HashSet<>();
        try {
            for (String item:allowlist.split(",",-1)) {
                UUID id=UUID.fromString(item);
                if (!id.toString().equals(item) || !parsed.add(id)) throw new IllegalArgumentException();
            }
            if (parsed.size()>50) parsed.clear();
        } catch (IllegalArgumentException invalid) { parsed.clear(); }
        allowed=Set.copyOf(parsed);
    }

    boolean permits(UUID user) {
        if (!gateway.dedicatedDemo()) return true;
        if (!allowed.contains(user) || !database.matches("smartpark_momo_demo_[a-z0-9_]{1,32}")
                || !marker.matches("[a-f0-9]{64}")) return false;
        try {
            if (!database.equals(db.queryForObject("select current_database()",String.class))
                    || !Boolean.TRUE.equals(db.queryForObject(
                        "select to_regclass('public.smartpark_momo_demo_guard') is not null",Boolean.class))) return false;
            var markers=db.queryForList("select marker from public.smartpark_momo_demo_guard limit 2",String.class);
            if (!markers.equals(java.util.List.of(marker))) return false;
            // Any newly registered or imported account outside the synthetic manifest disables the demo channel.
            var users=db.query("select id from users limit 51",(rs,n)->rs.getObject(1,UUID.class));
            return users.contains(user) && allowed.containsAll(users) && users.size()<=50;
        } catch (DataAccessException unavailable) { return false; }
    }
}

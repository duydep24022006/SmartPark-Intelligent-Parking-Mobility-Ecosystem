package com.smartpark.modules.wallet.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Independent, manually provisioned disposable VNPAY demo database attestation. */
@Component
final class VnpayDemoIsolation {
    private final VnpaySandbox gateway;
    private final JdbcTemplate db;
    private final String database,marker;
    private final Set<UUID> allowed;

    VnpayDemoIsolation(VnpaySandbox gateway,JdbcTemplate db,
            @Value("${smartpark.vnpay.sandbox.dedicated-demo.database:}") String database,
            @Value("${smartpark.vnpay.sandbox.dedicated-demo.marker:}") String marker,
            @Value("${smartpark.vnpay.sandbox.dedicated-demo.user-ids:}") String allowlist) {
        this.gateway=gateway;this.db=db;this.database=database;this.marker=marker;
        Set<UUID> parsed=new HashSet<>();
        try {
            for(String item:allowlist.split(",",-1)){
                UUID id=UUID.fromString(item);
                if(!id.toString().equals(item)||!parsed.add(id))throw new IllegalArgumentException();
            }
            if(parsed.size()>50)parsed.clear();
        }catch(IllegalArgumentException invalid){parsed.clear();}
        allowed=Set.copyOf(parsed);
    }

    boolean permits(UUID user){
        if(!gateway.dedicatedDemo())return true;
        if(!allowed.contains(user)||!database.matches("smartpark_vnpay_demo_[a-z0-9_]{1,32}")
                ||!marker.matches("[a-f0-9]{64}"))return false;
        try{
            if(!database.equals(db.queryForObject("select current_database()",String.class))
                    ||!Boolean.TRUE.equals(db.queryForObject("select to_regclass('public.smartpark_vnpay_demo_guard') is not null",Boolean.class)))return false;
            if(!db.queryForList("select marker from public.smartpark_vnpay_demo_guard limit 2",String.class).equals(List.of(marker)))return false;
            var users=db.query("select id from users limit 51",(rs,n)->rs.getObject(1,UUID.class));
            if(!users.contains(user)||!allowed.containsAll(users)||users.size()>50)return false;
            return Boolean.TRUE.equals(db.queryForObject("""
                    select exists(select 1 from users u join user_roles r on r.user_id=u.id
                      where u.id=? and u.status='ACTIVE' and r.role='DRIVER' and r.status='ACTIVE' and r.lot_id is null)
                    """,Boolean.class,user));
        }catch(DataAccessException unavailable){return false;}
    }
}

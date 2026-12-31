package com.smartpark.modules.identity.repository;

import com.smartpark.common.domain.PortalType;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.SmartParkPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;

@Repository
public class StagingPrivilegedEmailOtpRepository {
    private final JdbcTemplate jdbc;
    public StagingPrivilegedEmailOtpRepository(JdbcTemplate jdbc){this.jdbc=jdbc;}
    public record Account(UUID id,String email,String passwordHash,String status,boolean mustChangePassword,
                          Instant lockedUntil,List<SmartParkPrincipal.RoleGrant> grants) {
        public boolean eligible(Instant now) {
            return "ACTIVE".equals(status) && !mustChangePassword
                    && (lockedUntil==null || !lockedUntil.isAfter(now)) && !grants.isEmpty();
        }
    }

    public Account account(String email,PortalType portal,boolean lock) {
        var rows=jdbc.query("""
            SELECT id,email,password_hash,status,must_change_password,locked_until FROM users
            WHERE lower(email)=?
            """+(lock?" FOR UPDATE":""),(rs,n)->new Account(rs.getObject("id",UUID.class),
                rs.getString("email"),rs.getString("password_hash"),rs.getString("status"),
                rs.getBoolean("must_change_password"),rs.getTimestamp("locked_until")==null?null:rs.getTimestamp("locked_until").toInstant(),List.of()),email);
        // Never choose an arbitrary row when legacy case-insensitive email collisions exist.
        if(rows.size()!=1)return null;
        Account row=rows.getFirst();
        var all=jdbc.query("""
            SELECT role,lot_id FROM user_roles WHERE user_id=? AND status='ACTIVE'
            """+(lock?" FOR UPDATE":""),(rs,n)->new SmartParkPrincipal.RoleGrant(RoleName.valueOf(rs.getString("role")),
                rs.getObject("lot_id",UUID.class)),row.id());
        var grants=all.stream().filter(g->g.role().portalType()==portal).toList();
        if(grants.stream().anyMatch(g->g.role().requiresLotScope()!=(g.lotId()!=null))
                || new HashSet<>(grants).size()!=grants.size())return null;
        return new Account(row.id(),row.email(),row.passwordHash(),row.status(),row.mustChangePassword(),row.lockedUntil(),grants);
    }

    public void failed(UUID user,Instant now) {
        jdbc.update("""
            UPDATE users SET failed_login_count=failed_login_count+1,
                locked_until=CASE WHEN failed_login_count+1>=5 THEN ? ELSE locked_until END WHERE id=?
            """,Timestamp.from(now.plusSeconds(15*60)),user);
    }
}

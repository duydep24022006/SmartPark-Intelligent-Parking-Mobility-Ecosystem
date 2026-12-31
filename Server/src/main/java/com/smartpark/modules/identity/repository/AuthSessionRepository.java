package com.smartpark.modules.identity.repository;

import com.smartpark.modules.identity.entity.AuthSessionEntity;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public interface AuthSessionRepository extends JpaRepository<AuthSessionEntity, UUID> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM AuthSessionEntity s WHERE s.refreshTokenHash = :refreshTokenHash")
    Optional<AuthSessionEntity> findByRefreshTokenHash(@Param("refreshTokenHash") String refreshTokenHash);

    // Scalar lookup only: acquire the account lock before loading/rotating the session.
    @Query("SELECT s.userId FROM AuthSessionEntity s WHERE s.refreshTokenHash = :hash")
    Optional<UUID> findUserIdForToken(@Param("hash") String hash);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE AuthSessionEntity s SET s.revokedAt = :now WHERE s.familyId = :familyId AND s.revokedAt IS NULL")
    int revokeFamily(@Param("familyId") UUID familyId, @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE AuthSessionEntity s SET s.revokedAt = :now WHERE s.userId = :userId AND s.revokedAt IS NULL")
    int revokeAllForUser(@Param("userId") UUID userId, @Param("now") Instant now);
}

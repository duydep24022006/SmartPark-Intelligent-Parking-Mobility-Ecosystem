package com.smartpark.modules.identity.repository;

import com.smartpark.modules.identity.entity.UserEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;
import java.util.UUID;

public interface UserRepository extends JpaRepository<UserEntity, UUID> {

    @Query("SELECT u FROM UserEntity u WHERE LOWER(u.email) = LOWER(:identifier) OR u.phone = :identifier OR UPPER(u.smartId) = UPPER(:identifier)")
    Optional<UserEntity> findByIdentifier(@Param("identifier") String identifier);
}

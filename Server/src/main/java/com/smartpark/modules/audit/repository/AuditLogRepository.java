package com.smartpark.modules.audit.repository;

import com.smartpark.modules.audit.entity.AuditLogEntity;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface AuditLogRepository extends JpaRepository<AuditLogEntity, UUID> {
    List<AuditLogEntity> findByActorIdOrderByCreatedAtDesc(UUID actorId);
}

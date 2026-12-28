package com.smartpark.modules.lot.repository;

import com.smartpark.modules.lot.entity.LotCapabilityEntity;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface LotCapabilityRepository extends JpaRepository<LotCapabilityEntity, UUID> {
    List<LotCapabilityEntity> findByLotIdOrderByCapabilityAsc(UUID lotId);
}

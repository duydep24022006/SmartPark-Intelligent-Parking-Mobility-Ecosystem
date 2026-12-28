package com.smartpark.modules.lot.repository;

import com.smartpark.modules.lot.entity.LotCapacityEntity;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface LotCapacityRepository extends JpaRepository<LotCapacityEntity, UUID> {
    List<LotCapacityEntity> findByLotIdOrderByVehicleTypeAsc(UUID lotId);
}

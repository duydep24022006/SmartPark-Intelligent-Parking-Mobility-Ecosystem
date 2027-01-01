package com.smartpark.modules.parking.dto.response;

import java.util.List;
import java.util.UUID;

/** Configuration snapshot only: not capacity, camera health or physical gate authorization. */
public record WalkInGateDirectoryDto(UUID lotId,boolean entryConfigured,PhotoMode photoMode,
                                    boolean ocrConfigured,List<Gate> gates) {
    public enum PhotoMode { PHOTO_REQUIRED, NO_CAMERA, PHOTO_UNAVAILABLE, UNKNOWN }
    public record Gate(UUID gateId,String code,String direction){}
}

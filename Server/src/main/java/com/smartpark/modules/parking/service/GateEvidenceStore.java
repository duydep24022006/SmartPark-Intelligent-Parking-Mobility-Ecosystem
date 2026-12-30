package com.smartpark.modules.parking.service;

import java.util.Optional;

/** Private object store boundary. No URLs or provider credentials cross it. */
public interface GateEvidenceStore {
    void putIfAbsent(String key, byte[] jpeg);
    Optional<byte[]> read(String key);
    void delete(String key);
}

package com.smartpark.modules.parking.dto.response;

import com.smartpark.modules.parking.service.PartnerHandoverSnapshotService;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** Recorded-only read contract. Null money denotes unknown, never zero or settled. */
public record PartnerHandoverDto(UUID lotId,Instant asOf,boolean shiftManagementEnabled,boolean photoCaptureEnabled,
                                 Presence presence,List<Attention> attention,boolean attentionTruncated,
                                 OwnShift ownShift,Long lotRecordedOpenShiftCount,EntryEvidence entryEvidence,
                                 long recordedManualMissingEntry,RecordedExceptions exceptions) {
    public record Presence(long total,long active,long awaitingPayment,long paidWaitingExit,long exception,
                           long pendingPrice,long knownTheftLocked,long attentionTotal) {}
    public record Attention(UUID sessionId,String plate,Instant entryAt,String status,String pricingStatus,
                            Long recordedFeeVnd,boolean knownTheftLocked) {}
    public record AssistedReceipts(long verifiedCount,Long verifiedAmountVnd,String coverage) {}
    public record OwnShift(String state,UUID shiftId,Instant openedAt,Long openingCashVnd,Long countedCashVnd,
                           Long expectedCashVnd,Long differenceVnd,AssistedReceipts assistedTopups,
                           Long recordedParkingCashPaymentCount,Long verifiedParkingCashVnd) {}
    public record EntryEvidence(long retainedReady,long reserved,long unavailable,long noAssociation) {}
    public record RecordedExceptions(long openSessionExceptions,long openDeviceIncidents,boolean completeQueue) {}

    public static PartnerHandoverDto from(PartnerHandoverSnapshotService.Snapshot source) {
        var p=source.presence();var s=source.ownShift();var a=s.assistedTopups();
        var e=source.entryEvidence();var x=source.exceptions();
        return new PartnerHandoverDto(source.lotId(),source.asOf(),source.shiftManagementEnabled(),source.photoCaptureEnabled(),
                new Presence(p.total(),p.active(),p.awaitingPayment(),p.paidWaitingExit(),p.exception(),p.pendingPrice(),p.knownTheftLocked(),p.attentionTotal()),
                source.attention().stream().map(row->new Attention(row.sessionId(),row.plate(),row.entryAt(),row.status(),row.pricingStatus(),
                        row.recordedFeeVnd(),row.knownTheftLocked())).toList(),source.attentionTruncated(),
                new OwnShift(s.state().name(),s.shiftId(),s.openedAt(),s.openingCashVnd(),s.countedCashVnd(),s.expectedCashVnd(),s.differenceVnd(),
                        a==null?null:new AssistedReceipts(a.verifiedCount(),a.verifiedAmountVnd(),a.coverage().name()),
                        s.recordedParkingCashPaymentCount(),s.verifiedParkingCashVnd()),source.lotRecordedOpenShiftCount(),
                new EntryEvidence(e.retainedReady(),e.reserved(),e.unavailable(),e.noAssociation()),source.recordedManualMissingEntry(),
                new RecordedExceptions(x.openSessionExceptions(),x.openDeviceIncidents(),x.completeQueue()));
    }
}

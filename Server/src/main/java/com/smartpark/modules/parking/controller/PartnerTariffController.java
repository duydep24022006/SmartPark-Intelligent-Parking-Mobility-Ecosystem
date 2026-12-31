package com.smartpark.modules.parking.controller;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.parking.dto.PartnerTariffDtos.*;
import com.smartpark.modules.parking.service.*;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/partner/lots/{lotId}/tariffs")
public class PartnerTariffController {
    private final TenantAuthorizationService auth;
    private final ParkingTariffCatalog catalog;
    private final ParkingTariffPublicationService publication;
    private final ParkingTariffQuoteService quotes;
    public PartnerTariffController(TenantAuthorizationService auth,ParkingTariffCatalog catalog,
            ParkingTariffPublicationService publication,ParkingTariffQuoteService quotes){
        this.auth=auth;this.catalog=catalog;this.publication=publication;this.quotes=quotes;
    }
    private void authorize(UUID lot){auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER);}
    private static <T> ResponseEntity<T> ok(T data){return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(data);}

    @GetMapping public ResponseEntity<List<Summary>> list(@PathVariable UUID lotId){
        authorize(lotId);return ok(catalog.listForLot(lotId).stream().map(this::summary).toList());
    }
    private Summary summary(ParkingTariffCatalog.ManagementSnapshot snapshot){
        var v=snapshot.version();String reason=null;ParkingTariffCatalog.Rule rule=null;
        try{rule=quotes.supportedRule(v,snapshot.rules());}
        catch(ParkingTariffQuoteService.QuoteUnavailable e){reason=e.failure().name();}
        if(!"DRAFT".equals(snapshot.status())&&v.effectiveFrom()==null)reason="UNSCHEDULED";
        else if(v.effectiveFrom()!=null&&v.effectiveTo()!=null&&!v.effectiveTo().isAfter(v.effectiveFrom()))reason="INVALID_WINDOW";
        return new Summary(v.id(),v.vehicleType(),v.version(),snapshot.status(),v.effectiveFrom(),v.effectiveTo(),
                rule==null?null:rule.type(),rule==null?null:rule.blockMinutes(),rule==null?null:rule.priceVnd(),reason==null,reason);
    }
    @PostMapping public ResponseEntity<ParkingTariffPublicationService.Draft> create(@PathVariable UUID lotId,@Valid @RequestBody DraftRequest request){
        authorize(lotId);
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
                .body(publication.createDraft(lotId,request.vehicleType(),request.blockMinutes(),request.priceVnd(),request.reason()));
    }
    @PatchMapping("/{tariffId}") public ResponseEntity<ParkingTariffPublicationService.Draft> update(@PathVariable UUID lotId,@PathVariable UUID tariffId,@Valid @RequestBody UpdateRequest request){
        authorize(lotId);return ok(publication.replaceDraft(lotId,tariffId,request.blockMinutes(),request.priceVnd(),request.reason(),
                new ParkingTariffPublicationService.ExpectedRule(request.expectedBlockMinutes(),request.expectedPriceVnd())));
    }
    @PostMapping("/{tariffId}/publish") public ResponseEntity<ParkingTariffPublicationService.Published> publish(@PathVariable UUID lotId,@PathVariable UUID tariffId,@Valid @RequestBody PublishRequest request){
        authorize(lotId);return ok(publication.publish(lotId,tariffId,request.effectiveFrom(),request.reason(),
                new ParkingTariffPublicationService.ExpectedRule(request.expectedBlockMinutes(),request.expectedPriceVnd())));
    }
    @PostMapping("/{tariffId}/preview") public ResponseEntity<Preview> previewVersion(@PathVariable UUID lotId,@PathVariable UUID tariffId,@Valid @RequestBody PreviewRequest request){
        authorize(lotId);
        try{
            var snapshot=catalog.findForLot(lotId,tariffId);
            if(!"DRAFT".equals(snapshot.status())&&snapshot.version().effectiveFrom()==null)
                throw new ApiException(ErrorCode.VERSION_CONFLICT,"Biểu phí chưa có lịch công bố hợp lệ: UNSCHEDULED");
            return ok(toPreview(quotes.preview(snapshot.version(),snapshot.rules(),request.entryAt(),request.exitAt())));
        }catch(ParkingTariffCatalog.TariffUnavailable e){throw new ApiException(ErrorCode.NOT_FOUND);}
        catch(ParkingTariffQuoteService.QuoteUnavailable e){throw quoteInvalid(e.failure().name());}
        catch(ParkingTariffCatalog.TimestampPrecisionException e){throw quoteInvalid("TIMESTAMP_PRECISION_MICROSECONDS");}
        catch(IllegalArgumentException|ArithmeticException e){throw quoteInvalid("INVALID_DURATION_OR_AMOUNT");}
    }
    @PostMapping("/preview") public ResponseEntity<Preview> previewActive(@PathVariable UUID lotId,@Valid @RequestBody ActivePreviewRequest request){
        authorize(lotId);
        try{return ok(toPreview(quotes.quote(lotId,request.vehicleType(),request.entryAt(),request.exitAt())));}
        catch(ParkingTariffCatalog.TariffUnavailable e){throw new ApiException(ErrorCode.VERSION_CONFLICT,"Không có biểu phí được công bố hợp lệ tại thời điểm yêu cầu: "+e.failure().name());}
        catch(ParkingTariffQuoteService.QuoteUnavailable e){throw quoteInvalid(e.failure().name());}
        catch(ParkingTariffCatalog.TimestampPrecisionException e){throw quoteInvalid("TIMESTAMP_PRECISION_MICROSECONDS");}
        catch(IllegalArgumentException|ArithmeticException e){throw quoteInvalid("INVALID_DURATION_OR_AMOUNT");}
    }
    private static Preview toPreview(ParkingTariffQuoteService.Quote quote){
        return new Preview(quote.tariff().id(),quote.tariff().vehicleType(),quote.tariff().version(),quote.entryAt(),quote.exitAt(),quote.amountVnd(),true);
    }
    private static ApiException quoteInvalid(String reason){return new ApiException(ErrorCode.VALIDATION_ERROR,"Không thể tính thử biểu phí này với quy tắc hiện được hỗ trợ: "+reason);}
}
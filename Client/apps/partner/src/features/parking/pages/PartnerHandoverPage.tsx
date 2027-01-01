"use client";

import Link from "next/link";
import { useCallback } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { PartnerShell } from "@/components/PartnerShell";
import { usePartner } from "@/providers/PartnerContext";
import { useForegroundRead } from "@/hooks/useForegroundRead";
import { parseHandover, type HandoverSnapshot, type HandoverAttention } from "../types/handover-state";

const formatMoney=(v:number|null)=>v===null?"Chưa xác nhận":new Intl.NumberFormat("vi-VN").format(v)+" đ";
const formatDate=(v:string)=>new Date(v).toLocaleString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"});
const statusText:Record<HandoverAttention["status"],string>={
  ACTIVE:"Trong bãi",AWAITING_PAYMENT:"Chờ thanh toán",PAID:"Đã đánh dấu trả phí, chưa ra",EXCEPTION:"Ngoại lệ",
};

function CountCard({label,value}:{label:string;value:number}){
  return <div className="min-w-0 rounded-lg border border-border-default bg-surface p-3">
    <p className="text-label-sm text-text-secondary">{label}</p>
    <p className="mt-1 break-words font-title text-2xl font-semibold text-primary-navy">{value.toLocaleString("vi-VN")}</p>
  </div>;
}
function Field({label,value}:{label:string;value:string|number}){
  return <div className="min-w-0 rounded-md bg-surface-subtle p-2.5">
    <dt className="text-label-sm text-text-secondary">{label}</dt>
    <dd className="mt-1 break-words font-semibold text-text-main">{value}</dd>
  </div>;
}
function AttentionList({snapshot}:{snapshot:HandoverSnapshot}){
  return <section className="rounded-lg border border-border-default bg-surface p-3 sm:p-5" aria-labelledby="handover-attention">
    <h2 id="handover-attention" className="scroll-mt-24 font-title text-lg font-semibold text-primary-navy">Việc cần chú ý</h2>
    <p className="mt-1 text-sm text-text-secondary">
      {snapshot.attention.length} / {snapshot.presence.attentionTotal} phiên cần chú ý{snapshot.attentionTruncated?" • hiển thị 20 phiên cũ nhất":""}.
      Đây là danh sách ghi nhận, chưa phải hàng đợi xử lý đầy đủ.
    </p>
    {snapshot.attention.length===0?<p className="mt-4 text-sm text-text-secondary">Không có phiên cần chú ý được ghi nhận.</p>:
      <ul className="mt-3 divide-y divide-border-default" aria-label="Các phiên cần chú ý">
        {snapshot.attention.map(row=><li key={row.sessionId} data-handover-row className="grid min-w-0 grid-cols-1 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] sm:items-start">
          <div className="min-w-0">
            <p className="break-all font-semibold text-primary-navy">{row.plate}</p>
            <p className="text-sm text-text-secondary">Vào {formatDate(row.entryAt)}</p>
          </div>
          <div className="min-w-0">
            <p className="break-words font-semibold text-text-main">{statusText[row.status]}</p>
            {row.knownTheftLocked&&<p className="text-sm font-semibold text-on-error-bg">Có cờ khóa chống trộm</p>}
          </div>
          <div className="min-w-0 text-sm">
            <p className="text-text-secondary">Phí ghi nhận</p>
            <p className="font-semibold text-text-main">{row.pricingStatus==="PENDING_CALCULATION"?"Chờ tính phí":formatMoney(row.recordedFeeVnd)}</p>
          </div>
        </li>)}
      </ul>}
  </section>;
}
function ShiftSummary({snapshot,manager}:{snapshot:HandoverSnapshot;manager:boolean}){
  const shift=snapshot.ownShift,receipt=shift.assistedTopups;
  return <section className="rounded-lg border border-border-default bg-surface p-3 sm:p-5" aria-labelledby="handover-shift">
    <h2 id="handover-shift" className="scroll-mt-24 font-title text-lg font-semibold text-primary-navy">Ca của tôi</h2>
    <p className="mt-1 text-sm text-text-secondary">{snapshot.shiftManagementEnabled?"Quản lý ca được cấu hình tại bãi.":"Quản lý ca chưa được bật tại bãi."}</p>
    <p className="mt-2 font-semibold text-text-main">{shift.state==="NO_OPEN_SHIFT"?"Chưa có ca mở được ghi nhận":`Ca mở ghi nhận lúc ${formatDate(shift.openedAt!)}`}</p>
    {manager&&snapshot.lotRecordedOpenShiftCount!==null&&<p className="mt-1 text-sm text-text-secondary">Số ca mở được ghi nhận tại bãi: {snapshot.lotRecordedOpenShiftCount}</p>}
    <dl className="mt-3 grid grid-cols-2 gap-2">
      <Field label="Tiền đầu ca" value={formatMoney(shift.openingCashVnd)}/>
      <Field label="Tiền đã kiểm đếm" value={formatMoney(shift.countedCashVnd)}/>
      <Field label="Tiền dự kiến" value={formatMoney(shift.expectedCashVnd)}/>
      <Field label="Chênh lệch" value={formatMoney(shift.differenceVnd)}/>
    </dl>
    {receipt&&<div className="mt-4 rounded-md border border-border-default p-3">
      <h3 className="font-semibold text-primary-navy">Nạp hộ trước đây có bản ghi xác minh</h3>
      <p className="mt-1 text-sm text-text-secondary">Số bản ghi: {receipt.verifiedCount}</p>
      <p className="mt-1 font-semibold">{formatMoney(receipt.verifiedAmountVnd)}</p>
      <p className="mt-1 text-sm text-text-secondary">
        {receipt.coverage==="NONE_RECORDED"?"Chưa có bản ghi nạp hộ trước đây.":
         receipt.coverage==="UNKNOWN_PROVENANCE"?"Có bản ghi thiếu hoặc mâu thuẫn thông tin đối soát, chưa xác nhận số tiền.":
         "Chỉ là tổng số tiền của các bản ghi đã xác minh; không phải số tiền mặt thực tế trong ca."}
      </p>
    </div>}
    <p className="mt-3 text-sm text-text-secondary">Bản ghi thanh toán gửi xe bằng tiền mặt: {shift.recordedParkingCashPaymentCount??"Chưa xác nhận"}. Tổng tiền mặt gửi xe: {formatMoney(shift.verifiedParkingCashVnd)}.</p>
    <p className="mt-2 text-sm text-text-secondary">Chưa có xác nhận kiểm đếm hoặc đối soát tiền mặt. Trang này không mở, đóng hay xác nhận bàn giao ca.</p>
  </section>;
}
function RecordedChecks({snapshot}:{snapshot:HandoverSnapshot}){
  const e=snapshot.entryEvidence,x=snapshot.exceptions;
  return <section className="rounded-lg border border-border-default bg-surface p-3 sm:p-5" aria-labelledby="handover-checks">
    <h2 id="handover-checks" className="scroll-mt-24 font-title text-lg font-semibold text-primary-navy">Ảnh và ngoại lệ ghi nhận</h2>
    <p className="mt-1 text-sm text-text-secondary">{snapshot.photoCaptureEnabled?"Bãi đang bật chức năng chụp ảnh.":"Bãi không bật chức năng chụp ảnh."} Dữ liệu ảnh dưới đây chỉ là trạng thái lưu giữ ghi nhận, không xác minh kết nối kho ảnh.</p>
    <dl className="mt-3 grid grid-cols-2 gap-2">
      <Field label="Ảnh vào còn lưu giữ" value={e.retainedReady}/>
      <Field label="Ảnh chưa hoàn tất lưu" value={e.reserved}/>
      <Field label="Ảnh không còn sẵn có" value={e.unavailable}/>
      <Field label="Không có ảnh liên kết" value={e.noAssociation}/>
      <Field label="Ghi nhận vào thủ công thiếu ảnh" value={snapshot.recordedManualMissingEntry}/>
      <Field label="Ngoại lệ phiên đang mở" value={x.openSessionExceptions}/>
      <Field label="Sự cố thiết bị đang mở" value={x.openDeviceIncidents}/>
    </dl>
    <p className="mt-3 text-sm text-text-secondary">Không có ảnh liên kết không đồng nghĩa bắt buộc thiếu ảnh. Chỉ phản ánh bản ghi hiện có; chưa phải hàng đợi ngoại lệ đầy đủ.</p>
  </section>;
}
export default function PartnerHandoverPage(){
  const {currentUser,currentLot,selectedLotId,role,backendConnected,offlineMode,offlineQueueCount,loadState,gateWorkspaceRevision,readHandover}=usePartner();
  const operatorId=currentUser?.userId??"";
  const permitted=Boolean(operatorId&&selectedLotId&&backendConnected&&!offlineMode&&loadState.lots==="ready"&&
    currentUser?.grants.some(g=>g.lotId===selectedLotId&&g.role===role&&["OWNER","MANAGER","GUARD"].includes(g.role)));
  const key=permitted?JSON.stringify([operatorId,selectedLotId,role,gateWorkspaceRevision]):null;
  const manager=role==="OWNER"||role==="MANAGER";
  const read=useCallback(async(signal:AbortSignal)=>{
    const response=await readHandover(selectedLotId,role,operatorId,signal);
    const parsed=response.ok?parseHandover(response.data,selectedLotId):null;
    return {status:response.status,data:parsed&&(!manager||parsed.lotRecordedOpenShiftCount!==null)?parsed:null};
  },[readHandover,selectedLotId,role,operatorId,manager]);
  const result=useForegroundRead(key,read);
  const snapshot=result.data;
  return <PartnerShell title="Bàn giao ca" actions={<>
    <Link href="/operations" className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-label-sm"><ArrowLeft className="h-4 w-4" aria-hidden="true"/>Vận hành</Link>
    <button type="button" disabled={!permitted||result.refreshing||["offline","paused","loading"].includes(result.status)} onClick={result.refresh}
      className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-primary-navy px-3 text-label-sm text-white disabled:opacity-50">
      <RefreshCw className="h-4 w-4" aria-hidden="true"/>Tải lại bản ghi</button>
  </>}>
    <div className="min-w-0 space-y-4" data-handover-page>
      <header><h2 className="font-title text-xl font-semibold text-primary-navy">Tình hình bãi cần bàn giao</h2>
        <p className="text-sm text-text-secondary">{currentLot.id===selectedLotId?currentLot.name:"Bãi đang chọn"} • Chỉ xem bản ghi, không xác nhận bàn giao.</p>
      </header>
      {!permitted?<p role="status" className="rounded-lg border border-border-default bg-surface p-4 text-text-secondary">Chưa xác nhận quyền hoặc kết nối tới bãi hiện tại. Không hiển thị dữ liệu trước đó.</p>:
        result.status==="loading"?<p role="status" className="rounded-lg border border-border-default bg-surface p-4">Đang tải bản ghi bàn giao…</p>:
        result.status==="offline"||result.status==="paused"?<p role="status" className="rounded-lg border border-border-default bg-surface p-4">Mất kết nối hoặc đang tạm dừng. Không hiển thị bản ghi trước đó.</p>:
        !snapshot?<p role="alert" className="rounded-lg border border-border-default bg-surface p-4">{result.status==="forbidden"?"Không có quyền xem bản ghi bàn giao.":"Không thể xác nhận dữ liệu bàn giao. Vui lòng tải lại."}</p>:null}
      {snapshot&&<>
        <p className="text-sm text-text-secondary" role="status">{result.refreshing?"Đang cập nhật · ":""}Dữ liệu lúc {formatDate(snapshot.asOf)} (giờ Việt Nam) · Tự cập nhật khoảng 30 giây khi đang mở.</p>
        {offlineQueueCount>0&&<p role="status" className="text-sm text-text-secondary">Bản ghi máy chủ không gồm lượt ghi tạm đang chờ đồng bộ.</p>}
        <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5" aria-label="Số phiên ghi nhận còn trong bãi">
          <CountCard label="Xe còn trong bãi" value={snapshot.presence.total}/>
          <CountCard label="Chờ thanh toán" value={snapshot.presence.awaitingPayment}/>
          <CountCard label="Đã đánh dấu trả phí, chưa ra" value={snapshot.presence.paidWaitingExit}/>
          <CountCard label="Chờ tính phí" value={snapshot.presence.pendingPrice}/>
          <CountCard label="Có ngoại lệ" value={snapshot.presence.exception}/>
        </section>
        <p className="text-sm text-text-secondary">Theo trạng thái phiên đã ghi nhận, không phải xác nhận xe đã ra hay số tiền đã thu. Chờ tính phí có thể trùng với các nhóm khác.</p>
        <nav aria-label="Đi tới mục bàn giao" className="flex flex-wrap gap-2 text-sm">
          <a href="#handover-attention" className="rounded-md border border-border-default bg-surface px-3 py-2 font-semibold text-action-blue focus-visible:ring-2 focus-visible:ring-action-blue">Việc cần chú ý</a>
          <a href="#handover-shift" className="rounded-md border border-border-default bg-surface px-3 py-2 font-semibold text-action-blue focus-visible:ring-2 focus-visible:ring-action-blue">Ca của tôi · {snapshot.ownShift.state==="NO_OPEN_SHIFT"?"Chưa có ca":"Ca mở ghi nhận"}</a>
          <a href="#handover-checks" className="rounded-md border border-border-default bg-surface px-3 py-2 font-semibold text-action-blue focus-visible:ring-2 focus-visible:ring-action-blue">Ảnh và ngoại lệ</a>
        </nav>
        <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <AttentionList snapshot={snapshot}/>
          <div className="min-w-0 space-y-4">
            <ShiftSummary snapshot={snapshot} manager={manager}/>
            <RecordedChecks snapshot={snapshot}/>
          </div>
        </div>
      </>}
    </div>
  </PartnerShell>;
}

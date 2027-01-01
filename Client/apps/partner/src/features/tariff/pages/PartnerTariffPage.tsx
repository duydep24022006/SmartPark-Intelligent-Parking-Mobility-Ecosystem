"use client";

// A08/A09, UC31: elapsed-block tariffs only. No parking session or payment is created.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatVnd } from "@smartpark/ui";
import { PartnerShell } from "@/components/PartnerShell";
import { usePartner } from "@/providers/PartnerContext";
import {
  VEHICLE_TYPES, isVehicleType, validTariffList, validReceipt, validSimulation,
  type VehicleType, type TariffVersion, type TariffScope, type TariffAction,
  type TariffSimulation,
} from "../api/partner-tariff-api";

const labels: Record<VehicleType,string> = {
  CAR:"Ô tô", MOTORBIKE:"Xe máy", BICYCLE:"Xe đạp", EBIKE:"Xe đạp điện", TRUCK:"Xe tải",
};
const panel = "rounded-xl border border-border-default bg-surface p-4";
const input = "min-h-[44px] w-full rounded-md border border-border-strong bg-surface px-3 text-sm";
const button = "min-h-[44px] rounded-md bg-action-blue px-4 text-sm font-semibold text-white disabled:opacity-50";
const secondary = "min-h-[44px] rounded-md border border-border-strong px-3 text-sm font-semibold text-primary-navy disabled:opacity-50";
const dateText = (value: string | null) => value === null ? "—" : new Date(value).toLocaleString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"});
function status(row:TariffVersion) {
  if(row.status==="DRAFT")return "Bản nháp";
  if(row.status==="ARCHIVED")return "Lưu trữ";
  if(row.effectiveTo && Date.parse(row.effectiveTo)<=Date.now())return "Hết hiệu lực";
  if(row.effectiveFrom && Date.parse(row.effectiveFrom)>Date.now())return "Đã lên lịch";
  return row.effectiveFrom ? "Đang hiệu lực" : "Chưa xác nhận thời điểm";
}
function whole(raw:string,min:number) {
  if(!/^\d+$/.test(raw))return null;
  const n=Number(raw); return Number.isSafeInteger(n)&&n>=min?n:null;
}
function localISO(value:string) {
  if(!value)return null;
  const d=new Date(value);return Number.isFinite(d.getTime())?d.toISOString():null;
}
function reasonValid(value:string) {return value.trim().length>=5&&value.trim().length<=300;}
function editable(row:TariffVersion) {
  return row.supported && row.status==="DRAFT" && row.blockMinutes!==null && row.priceVnd!==null;
}
export default function PartnerTariffPage() {
  const { currentLot, selectedLotId, currentUser, role, backendConnected, offlineMode, loadState } = usePartner();
  const grant = currentUser?.grants.find(g=>g.lotId===selectedLotId && g.role===role && (g.role==="OWNER"||g.role==="MANAGER"));
  const permitted = grant && (role==="OWNER"||role==="MANAGER") && currentLot.id===selectedLotId && selectedLotId;
  const ready = permitted && backendConnected && !offlineMode && loadState.lots==="ready" && currentUser?.userId;
  return <PartnerShell title="Biểu phí & lịch sử giá">
    {!backendConnected || offlineMode ? <p role="status" className={panel}>Không thể tải biểu phí khi chưa kết nối hoặc đang ngoại tuyến.</p>
      : loadState.lots==="loading" || loadState.lots==="idle" ? <p role="status" className={panel}>Đang tải quyền bãi xe…</p>
      : !ready ? <p role="alert" className={panel}>Chưa có quyền quản lý biểu phí tại bãi xe đã chọn hoặc dữ liệu quyền chưa được xác nhận.</p>
      : <TariffPanel key={currentUser.userId+":"+selectedLotId+":"+role} scope={{lotId:selectedLotId,operatorId:currentUser.userId,role}} lotName={currentLot.name} />}
  </PartnerShell>;
}
function TariffPanel({scope,lotName}:{scope:TariffScope;lotName:string}) {
  const { tariffRequestLive } = usePartner();
  const [rows,setRows]=useState<TariffVersion[]>([]);
  const [state,setState]=useState<"loading"|"ready"|"error">("loading");
  const [notice,setNotice]=useState<{ok:boolean;text:string}|null>(null);
  const [busy,setBusy]=useState(false);
  const pending=useRef(false),alive=useRef(false),readVersion=useRef(0);
  const [vehicle,setVehicle]=useState<VehicleType|"">("");
  const [block,setBlock]=useState("");
  const [price,setPrice]=useState("");
  const [reason,setReason]=useState("");
  const [selected,setSelected]=useState<TariffVersion|null>(null);
  const [publishAt,setPublishAt]=useState("");
  const [publishReason,setPublishReason]=useState("");
  const [confirm,setConfirm]=useState(false);
  const [previewTarget,setPreviewTarget]=useState("ACTIVE");
  const [previewVehicle,setPreviewVehicle]=useState<VehicleType|"">("");
  const [entry,setEntry]=useState("");
  const [exit,setExit]=useState("");
  const [simulation,setSimulation]=useState<TariffSimulation|null>(null);
  function clearSelection() {
    setSelected(null);setVehicle("");setBlock("");setPrice("");setReason("");
    setPublishAt("");setPublishReason("");setConfirm(false);setSimulation(null);setPreviewTarget("ACTIVE");
  }
  async function load() {
    const generation=++readVersion.current;
    setState("loading");setRows([]);clearSelection();
    const res=await tariffRequestLive(scope,{kind:"list"});
    if(!alive.current||readVersion.current!==generation)return false;
    if(res.ok && validTariffList(res.data)){setRows(res.data);setState("ready");return true;}
    setState("error");setNotice({ok:false,text:"Không thể xác nhận danh sách biểu phí. Vui lòng tải lại."});return false;
  }
  useEffect(()=>{
    alive.current=true;
    void load();
    return ()=>{alive.current=false;};
    // Scope is immutable for this keyed panel; on lot/user/role switch a new panel mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  function choose(row:TariffVersion) {
    if(!editable(row)||busy||state!=="ready")return;
    setSelected(row);setVehicle(row.vehicleType);setBlock(String(row.blockMinutes));setPrice(String(row.priceVnd));
    setReason("");setPublishAt("");setPublishReason("");setConfirm(false);setSimulation(null);
  }
  function problem(text:string){setNotice({ok:false,text});}
  async function run(action:TariffAction) {
    if(pending.current||state!=="ready")return;
    pending.current=true;setBusy(true);setNotice(null);setSimulation(null);
    try {
      const res=await tariffRequestLive(scope,action);
      if(!alive.current)return;
      if(!res.ok){
        const conflict=res.status===409;
        if(conflict){const refreshed=await load();if(alive.current)problem(refreshed?"Biểu phí đã thay đổi hoặc không còn hợp lệ. Đã tải lại; kiểm tra phiên bản mới trước khi thao tác.":"Biểu phí đã thay đổi hoặc không còn hợp lệ. Chưa tải lại được danh sách; vui lòng thử tải lại.");}
        else if(res.status===401||res.status===403||res.status===404){setRows([]);clearSelection();setState("error");problem("Không thể xác nhận quyền hoặc phiên bản biểu phí. Vui lòng tải lại.");}
        else if(res.status===422)problem("Dữ liệu không hợp lệ hoặc quy tắc chưa được hỗ trợ. Kiểm tra lại giá, thời gian và lý do.");
        else {
          if(action.kind!=="preview-version"&&action.kind!=="preview-active"){setRows([]);clearSelection();setState("error");}
          problem("Không thể xác nhận kết quả. Không tự gửi lại; hãy tải lại danh sách trước khi thử tiếp.");
        }
        return;
      }
      if(action.kind==="preview-version"||action.kind==="preview-active"){
        if(validSimulation(res.data,action))setSimulation(res.data);
        else problem("Không thể xác nhận kết quả mô phỏng.");
        return;
      }
      if(!validReceipt(res.data,action)){
        setRows([]);clearSelection();setState("error");problem("Chưa xác nhận kết quả ghi dữ liệu. Hãy tải lại trước khi thao tác tiếp.");return;
      }
      const receipt=res.data;
      const refreshed=await load();
      if(alive.current)setNotice({ok:true,text:(action.kind==="publish"?"Đã ghi nhận công bố":"Đã ghi nhận bản nháp")+" phiên bản "+receipt.version+(refreshed?".":". Chưa tải lại được danh sách; cần tải lại.")});
    } finally {pending.current=false;if(alive.current)setBusy(false);}
  }
  function saveDraft(e:FormEvent) {
    e.preventDefault();
    const blockMinutes=whole(block,1),priceVnd=whole(price,0);
    if(!isVehicleType(vehicle)||blockMinutes===null||blockMinutes>2147483647||priceVnd===null||!reasonValid(reason))return problem("Chọn loại xe, số phút nguyên dương, giá VND nguyên không âm và lý do 5–300 ký tự.");
    const payload={blockMinutes,priceVnd,reason:reason.trim()};
    if(selected && editable(selected)){
      void run({kind:"edit",id:selected.id,payload:{...payload,expectedBlockMinutes:selected.blockMinutes!,expectedPriceVnd:selected.priceVnd!}});
    } else if(!selected)void run({kind:"create",payload:{...payload,vehicleType:vehicle}});
  }
  function publish(e:FormEvent) {
    e.preventDefault();
    if(!selected||!editable(selected))return problem("Chỉ công bố bản nháp được hỗ trợ.");
    const effectiveFrom=localISO(publishAt);
    if(!effectiveFrom||Date.parse(effectiveFrom)<=Date.now()||!reasonValid(publishReason)||!confirm)return problem("Chọn thời điểm có hiệu lực trong tương lai, nhập lý do và xác nhận công bố.");
    if(whole(block,1)!==selected.blockMinutes||whole(price,0)!==selected.priceVnd)return problem("Lưu thay đổi bản nháp trước khi công bố.");
    void run({kind:"publish",id:selected.id,payload:{expectedBlockMinutes:selected.blockMinutes!,expectedPriceVnd:selected.priceVnd!,effectiveFrom,reason:publishReason.trim()}});
  }
  function preview(e:FormEvent) {
    e.preventDefault();const entryAt=localISO(entry),exitAt=localISO(exit);
    if(!entryAt||!exitAt||Date.parse(exitAt)<Date.parse(entryAt))return problem("Chọn giờ vào và giờ ra hợp lệ; giờ ra không được trước giờ vào.");
    if(previewTarget==="ACTIVE"){
      if(!isVehicleType(previewVehicle))return problem("Chọn loại xe để mô phỏng biểu phí đang hiệu lực.");
      void run({kind:"preview-active",payload:{vehicleType:previewVehicle,entryAt,exitAt}});
    } else if(rows.some(row=>row.id===previewTarget&&row.supported)){
      void run({kind:"preview-version",id:previewTarget,payload:{entryAt,exitAt}});
    } else problem("Phiên bản không được hỗ trợ.");
  }
  return <div className="flex min-w-0 flex-col gap-4">
    <section className={panel}>
      <h2 className="text-lg font-semibold">Biểu phí tại {lotName}</h2>
      <p className="mt-2 text-sm text-text-secondary">Phí theo mốc thời gian đã trôi qua. Lịch sử hiển thị giờ Việt Nam (UTC+7). Bản đã công bố không chỉnh sửa trực tiếp. Mốc giờ ngày lễ, qua đêm, phút miễn phí và các quy tắc khác chưa được hỗ trợ trong chức năng này.</p>
      <button type="button" className={secondary+" mt-3"} disabled={busy||state==="loading"} onClick={()=>{setNotice(null);void load();}}>Tải lại biểu phí</button>
    </section>
    {notice?<p role={notice.ok?"status":"alert"} className={panel+" break-words"}>{notice.text}</p>:null}
    <section className={panel+" space-y-3"}>
      <h2 className="text-lg font-semibold">Phiên bản & lịch sử</h2>
      {state==="loading"?<p role="status">Đang tải danh sách biểu phí…</p>:state==="error"?<p role="status">Danh sách chưa được xác nhận.</p>:rows.length===0?<p role="status">Bãi xe chưa có biểu phí.</p>:
        <ul className="grid gap-3 lg:grid-cols-2">
          {rows.map(row=><li key={row.id} className="min-w-0 rounded-lg border border-border-default p-3">
            <h3 className="font-semibold">{labels[row.vehicleType]} · Phiên bản {row.version}</h3>
            <p className="text-sm">{status(row)}</p>
            <p className="text-sm">Từ {dateText(row.effectiveFrom)} · Đến {dateText(row.effectiveTo)}</p>
            {row.supported?<p className="font-semibold">{formatVnd(row.priceVnd!)} / {row.blockMinutes} phút</p>:<p className="break-words text-sm text-text-secondary">Quy tắc cũ chưa được hỗ trợ: {row.unavailableReason||"Chưa xác định"}</p>}
            {editable(row)?<button type="button" disabled={busy} className={secondary+" mt-2"} onClick={()=>choose(row)}>Chỉnh sửa bản nháp {row.version} · {labels[row.vehicleType]}</button>:null}
          </li>)}
        </ul>}
    </section>
    {state==="ready"?<div className="grid min-w-0 gap-4 xl:grid-cols-2">
      <form onSubmit={saveDraft} className={panel+" flex min-w-0 flex-col gap-3"}>
        <h2 className="text-lg font-semibold">{selected?"Chỉnh sửa bản nháp "+selected.version:"Tạo bản nháp"}</h2>
        <label className="text-sm">Loại xe<select aria-label="Loại xe" className={input} disabled={busy||!!selected} value={vehicle} onChange={e=>setVehicle(isVehicleType(e.target.value)?e.target.value:"")}>
          <option value="">Chọn loại xe</option>{VEHICLE_TYPES.map(v=><option key={v} value={v}>{labels[v]}</option>)}</select></label>
        <label className="text-sm">Số phút mỗi mốc<input className={input} inputMode="numeric" value={block} onChange={e=>setBlock(e.target.value)} disabled={busy} /></label>
        <label className="text-sm">Giá mỗi mốc (VND)<input className={input} inputMode="numeric" value={price} onChange={e=>setPrice(e.target.value)} disabled={busy} /></label>
        <label className="text-sm">Lý do tạo / sửa<textarea className={input+" py-2"} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy} maxLength={300}/></label>
        <button type="submit" className={button} disabled={busy}>{selected?"Lưu bản nháp":"Tạo bản nháp"}</button>
        {selected?<button type="button" className={secondary} disabled={busy} onClick={clearSelection}>Hủy chọn bản nháp</button>:null}
      </form>
      {selected?<form onSubmit={publish} className={panel+" flex min-w-0 flex-col gap-3"}>
        <h2 className="text-lg font-semibold">Công bố · Phiên bản {selected.version}</h2>
        <p className="text-sm">Giá đã lưu: {formatVnd(selected.priceVnd!)} / {selected.blockMinutes} phút. Thay đổi giá phải lưu trước khi công bố.</p>
        <label className="text-sm">Hiệu lực từ (giờ địa phương của thiết bị)<input type="datetime-local" className={input} value={publishAt} onChange={e=>setPublishAt(e.target.value)} disabled={busy}/></label>
        <label className="text-sm">Lý do công bố<textarea className={input+" py-2"} value={publishReason} onChange={e=>setPublishReason(e.target.value)} disabled={busy} maxLength={300}/></label>
        <label className="flex min-h-[44px] items-start gap-2 text-sm"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)} disabled={busy}/>Tôi xác nhận công bố biểu phí này tại bãi đã chọn.</label>
        <button type="submit" className={button} disabled={busy||!confirm}>Công bố biểu phí</button>
      </form>:null}
      <form onSubmit={preview} className={panel+" flex min-w-0 flex-col gap-3"}>
        <h2 className="text-lg font-semibold">Tính thử phí (mô phỏng)</h2>
        <p className="text-sm text-text-secondary">Chỉ mô phỏng, không ghi nhận phiên gửi xe, không thu tiền.</p>
        <label className="text-sm">Biểu phí mô phỏng<select aria-label="Biểu phí mô phỏng" className={input} value={previewTarget} disabled={busy} onChange={e=>{setPreviewTarget(e.target.value);setSimulation(null);}}>
          <option value="ACTIVE">Biểu phí đang hiệu lực tại giờ vào</option>{rows.filter(row=>row.supported).map(row=><option value={row.id} key={row.id}>{labels[row.vehicleType]} · phiên bản {row.version} · {status(row)}</option>)}</select></label>
        {previewTarget==="ACTIVE"?<label className="text-sm">Loại xe mô phỏng<select aria-label="Loại xe mô phỏng" className={input} value={previewVehicle} disabled={busy} onChange={e=>{setPreviewVehicle(isVehicleType(e.target.value)?e.target.value:"");setSimulation(null);}}><option value="">Chọn loại xe</option>{VEHICLE_TYPES.map(v=><option value={v} key={v}>{labels[v]}</option>)}</select></label>:null}
        <label className="text-sm">Giờ vào mô phỏng (giờ thiết bị)<input type="datetime-local" className={input} value={entry} disabled={busy} onChange={e=>{setEntry(e.target.value);setSimulation(null);}}/></label>
        <label className="text-sm">Giờ ra mô phỏng (giờ thiết bị)<input type="datetime-local" className={input} value={exit} disabled={busy} onChange={e=>{setExit(e.target.value);setSimulation(null);}}/></label>
        <button type="submit" className={button} disabled={busy}>Tính thử</button>
        {simulation?<div role="status" className="rounded-md bg-surface-subtle p-3"><strong>Kết quả mô phỏng: {formatVnd(simulation.amountVnd)}</strong><p className="text-sm">{labels[simulation.vehicleType]} · phiên bản {simulation.version}. Không phát sinh thanh toán.</p></div>:null}
      </form>
    </div>:null}
  </div>;
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePartner } from "@/providers/PartnerContext";
import { isUuid, normalizeEvidencePlate, prepareGatePhoto, type EvidenceDirection, type EvidenceScope } from "../api/gate-evidence";
import type { PartnerSessionApi } from "../types/session-state";

type Draft = { photo: Blob; requestId: string; scopeKey: string; direction: EvidenceDirection; selectedSessionId: string; confirmedPlate: string | null };
type CommitAttempt = { ownerEpoch: number; draft: Draft|null };
type Pending = { ownerKey: string; ownerEpoch: number; photo: Blob; requestId: string; scope: EvidenceScope; sessionId: string; direction: EvidenceDirection; plate: string; state: "uploading" | "failed" | "saved"; message: string };

/** Draft is in memory only. The committed gate action is never replayed to upload evidence. */
export function useGateEvidence(direction: EvidenceDirection, selectedSessionId: string, plate: string) {
  const {backendConnected,offlineMode,currentUser,selectedLotId,role,uploadEvidenceLive}=usePartner();
  const operatorId=currentUser?.userId??"";
  const scope={lotId:selectedLotId,operatorId};
  const authorized=backendConnected && !offlineMode && isUuid(selectedLotId) && Boolean(operatorId) && Boolean(currentUser?.grants.some(g=>g.lotId===selectedLotId && ["OWNER","MANAGER","GUARD"].includes(g.role)));
  const ownerKey=`${operatorId}|${selectedLotId}|${role}|${authorized?"online":"blocked"}`;
  const scopeKey=`${ownerKey}|${direction}|${selectedSessionId}`;
  const ownerEpochRef=useRef({key:ownerKey,epoch:0});
  if(ownerEpochRef.current.key!==ownerKey)ownerEpochRef.current={key:ownerKey,epoch:ownerEpochRef.current.epoch+1};
  const liveRef=useRef({ownerKey,scopeKey,plate:normalizeEvidencePlate(plate),authorized});
  liveRef.current={ownerKey,scopeKey,plate:normalizeEvidencePlate(plate),authorized};
  const [draft,setDraft]=useState<Draft|null>(null),draftRef=useRef<Draft|null>(null);
  const [pending,setPending]=useState<Pending|null>(null),pendingRef=useRef<Pending|null>(null);
  const [preparing,setPreparing]=useState(false),[notice,setNotice]=useState("");
  const [commitNotice,setCommitNotice]=useState<{ownerKey:string;text:string}|null>(null);
  const generation=useRef(0),active=useRef(true);
  const replaceDraft=useCallback((next:Draft|null)=>{draftRef.current=next;setDraft(next);},[]);
  const replacePending=useCallback((next:Pending|null)=>{pendingRef.current=next;setPending(next);},[]);
  useEffect(()=>{active.current=true;return()=>{active.current=false;draftRef.current=null;pendingRef.current=null;};},[]);
  useEffect(()=>{generation.current++;replaceDraft(null);setPreparing(false);setNotice("");},[scopeKey,replaceDraft]);
  useEffect(()=>{replacePending(null);setCommitNotice(null);},[ownerKey,replacePending]);
  // A changed plate invalidates confirmation, not the preview for the same entry draft.
  const normalizedPlate=normalizeEvidencePlate(plate);
  useEffect(()=>{const current=draftRef.current;if(current?.confirmedPlate && current.confirmedPlate!==normalizedPlate)replaceDraft({...current,confirmedPlate:null});},[normalizedPlate,replaceDraft]);
  const capture=async(dataUrl:string)=>{
    if(!liveRef.current.authorized || liveRef.current.scopeKey!==scopeKey)return;
    const id=++generation.current;setPreparing(true);replaceDraft(null);setNotice("");
    try{
      const photo=await prepareGatePhoto(dataUrl);
      if(!active.current || generation.current!==id || liveRef.current.scopeKey!==scopeKey || !liveRef.current.authorized)return;
      replaceDraft({photo,requestId:crypto.randomUUID(),scopeKey,direction,selectedSessionId,confirmedPlate:null});
    }catch(e){if(active.current&&generation.current===id)setNotice(e instanceof Error?e.message:"Không thể chuẩn bị ảnh.");}
    finally{if(active.current&&generation.current===id)setPreparing(false);}
  };
  function confirmDraft(){
    const current=draftRef.current,toConfirm=liveRef.current.plate;
    if(!current || !liveRef.current.authorized || current.scopeKey!==liveRef.current.scopeKey || !toConfirm || pendingRef.current?.state==="uploading" || pendingRef.current?.state==="failed")return;
    replaceDraft({...current,confirmedPlate:toConfirm});setNotice("");
  }
  function discardDraft(){generation.current++;replaceDraft(null);setPreparing(false);setNotice("");}
  // Snapshot only at deliberate gate action; never bind an OCR-selected different session.
  function snapshotForCommit():CommitAttempt{
    const current=draftRef.current;
    const draft=current && liveRef.current.authorized && current.scopeKey===liveRef.current.scopeKey && current.confirmedPlate===liveRef.current.plate &&
      pendingRef.current?.state!=="uploading" && pendingRef.current?.state!=="failed" ? current:null;
    return {ownerEpoch:ownerEpochRef.current.epoch,draft};
  }
  async function send(p:Pending){
    if(!active.current || liveRef.current.ownerKey!==ownerKey || p.ownerEpoch!==ownerEpochRef.current.epoch || !liveRef.current.authorized)return;
    const uploading={...p,state:"uploading" as const,message:"Đang lưu ảnh bằng chứng…"};replacePending(uploading);
    const result=await uploadEvidenceLive(p.scope,p.sessionId,p.direction,p.photo,p.requestId);
    if(!active.current || liveRef.current.ownerKey!==ownerKey || p.ownerEpoch!==ownerEpochRef.current.epoch || pendingRef.current?.requestId!==p.requestId)return;
    if(result.ok){replacePending({...p,photo:new Blob(),state:"saved",message:"Máy chủ xác nhận đã lưu ảnh bằng chứng."});}
    else if(result.status===401 || result.status===403){replacePending(null);discardDraft();setCommitNotice({ownerKey,text:result.message});}
    else replacePending({...p,state:"failed",message:result.message});
  }
  function afterCommit(attempt:CommitAttempt, session:PartnerSessionApi|undefined){
    // Always drop the current draft once the gate action is confirmed; retain only
    // an explicitly bound upload attempt when server response matches every key.
    if(!active.current || liveRef.current.ownerKey!==ownerKey)return;
    if(attempt.ownerEpoch!==ownerEpochRef.current.epoch){setCommitNotice({ownerKey,text:"Phiên xác thực đã thay đổi trong thao tác cổng; ảnh cũ chưa lưu."});return;}
    const captured=attempt.draft;
    if(!liveRef.current.authorized){setCommitNotice({ownerKey,text:"Chưa có quyền hoặc kết nối để lưu ảnh."});return;}
    const hadDraft=Boolean(draftRef.current);discardDraft();
    if(!captured){setCommitNotice({ownerKey,text:!session?"Chưa có xác nhận phiên từ máy chủ; ảnh chưa lưu.":hadDraft?`Phiên ${session.plate} đã xử lý. Ảnh chưa được xác nhận nên chưa lưu.`:`Phiên ${session.plate} đã xử lý, chưa có ảnh bằng chứng.`});return;}
    if(!session || !isUuid(session.id) || session.lotId!==scope.lotId || normalizeEvidencePlate(session.plate)!==captured.confirmedPlate ||
        (captured.direction==="EXIT" && (session.id!==captured.selectedSessionId || session.status!=="COMPLETED")) ||
        (captured.direction==="ENTRY" && session.status!=="ACTIVE") || liveRef.current.ownerKey!==ownerKey){
      setCommitNotice({ownerKey,text:"Phiên đã xử lý nhưng chưa xác nhận được liên kết ảnh. Ảnh chưa lưu."});return;
    }
    setCommitNotice(null);
    const pendingAttempt:Pending={ownerKey,ownerEpoch:attempt.ownerEpoch,photo:captured.photo,requestId:captured.requestId,scope,sessionId:session.id,direction:captured.direction,plate:session.plate,state:"failed",message:"Ảnh đã xác nhận, chưa lưu."};
    replacePending(pendingAttempt);
    if(liveRef.current.authorized)void send(pendingAttempt);
  }
  function retry(){const p=pendingRef.current;if(p?.state==="failed" && liveRef.current.authorized && liveRef.current.ownerKey===ownerKey)void send(p);}
  function clearPending(){if(pendingRef.current?.state!=="uploading")replacePending(null);}
  const shownDraft=draft?.scopeKey===scopeKey&&authorized?draft:null;
  const shownPending=authorized&&pending?.ownerKey===ownerKey?pending:null;
  return {authorized,preparing,notice,commitNotice:commitNotice?.ownerKey===ownerKey?commitNotice.text:"",draft:shownDraft,pending:shownPending,capture,confirmDraft,discardDraft,snapshotForCommit,afterCommit,retry,clearPending,normalizedPlate};
}

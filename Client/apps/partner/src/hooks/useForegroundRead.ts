"use client";

import {useCallback,useEffect,useRef,useState} from "react";

type ReadResult<T>={status:number;data:T|null};
type ReadStatus="blocked"|"offline"|"paused"|"loading"|"ready"|"forbidden"|"error";
type View<T>={scope:string;status:ReadStatus;data:T|null;receivedAt:number|null;refreshing:boolean};
const POLL_MS=30_000;
const READ_TIMEOUT_MS=15_000;

/** One foreground GET stream per mounted page. Not an action/authorization proof. */
export function useForegroundRead<T>(scope:string|null,read:(signal:AbortSignal)=>Promise<ReadResult<T>>){
  const [view,setView]=useState<View<T>|null>(null);
  const refreshRef=useRef<()=>void>(()=>{});
  const refresh=useCallback(()=>refreshRef.current(),[]);

  useEffect(()=>{
    let active=true;
    let timer:number|undefined;
    let timeout:number|undefined;
    let request:AbortController|null=null;
    if(!scope){setView(null);return;}
    const empty=(status:ReadStatus):View<T>=>({scope,status,data:null,receivedAt:null,refreshing:false});
    const clearTimer=()=>{if(timer!==undefined){window.clearTimeout(timer);timer=undefined;}};
    const clearReadTimeout=()=>{if(timeout!==undefined){window.clearTimeout(timeout);timeout=undefined;}};
    const stop=()=>{
      clearTimer();
      clearReadTimeout();
      if(request){request.abort();request=null;}
    };
    const available=()=>document.visibilityState==="visible"&&navigator.onLine;
    const run=()=>{
      if(!active||request||!available())return;
      clearTimer();
      const controller=new AbortController();
      request=controller;
      setView(previous=>previous?.scope===scope&&previous.status==="ready"
        ? {...previous,refreshing:true}:empty("loading"));
      const owns=()=>active&&request===controller&&!controller.signal.aborted;
      let denied=false;
      timeout=window.setTimeout(()=>{
        if(!owns())return;
        request=null;
        timeout=undefined;
        controller.abort();
        setView(empty("error"));
        if(available())timer=window.setTimeout(run,POLL_MS);
      },READ_TIMEOUT_MS);
      void read(controller.signal).then(result=>{
        if(!owns())return;
        if(result.status===200&&result.data!==null)
          setView({scope,status:"ready",data:result.data,receivedAt:Date.now(),refreshing:false});
        else{
          denied=result.status===401||result.status===403;
          setView(empty(denied?"forbidden":"error"));
        }
      }).catch(()=>{if(owns())setView(empty("error"));}).finally(()=>{
        if(!owns())return;
        clearReadTimeout();
        request=null;
        if(!denied&&available())timer=window.setTimeout(run,POLL_MS);
      });
    };
    const environmentChanged=()=>{
      if(!available()){
        stop();
        setView(empty(navigator.onLine?"paused":"offline"));
      }else run();
    };
    setView(empty("loading"));
    refreshRef.current=run;
    document.addEventListener("visibilitychange",environmentChanged);
    window.addEventListener("online",environmentChanged);
    window.addEventListener("offline",environmentChanged);
    environmentChanged();
    return()=>{
      active=false;stop();
      if(refreshRef.current===run)refreshRef.current=()=>{};
      document.removeEventListener("visibilitychange",environmentChanged);
      window.removeEventListener("online",environmentChanged);
      window.removeEventListener("offline",environmentChanged);
    };
  },[scope,read]);

  const visible=scope&&view?.scope===scope?view:null;
  return {
    status:visible?.status??(scope?"loading":"blocked") as ReadStatus,
    data:visible?.data??null,
    receivedAt:visible?.receivedAt??null,
    refreshing:visible?.refreshing??false,
    refresh,
  };
}

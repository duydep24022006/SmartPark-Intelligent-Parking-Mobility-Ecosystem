"use client";

import { createContext, useContext, useEffect, useState, type ReactNode, type Dispatch, type SetStateAction } from "react";
import { usePathname } from "next/navigation";
import type { ControlOtpChallenge, ControlOtpCredentials } from "../api/email-otp";

export type PendingControlOtp = ControlOtpCredentials & { challengeId: string; expiresAt: number; resendAt: number };
const Context = createContext<{ enabled: boolean; pending: PendingControlOtp | null; setPending: Dispatch<SetStateAction<PendingControlOtp | null>> } | null>(null);
export function makePending(credentials: ControlOtpCredentials, challenge: ControlOtpChallenge): PendingControlOtp {
  const now = Date.now();
  return { ...credentials, challengeId: challenge.challengeId, expiresAt: now + challenge.expiresInSeconds * 1000, resendAt: now + challenge.retryAfterSeconds * 1000 };
}
export function ControlOtpFlowProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const pathname = usePathname();
  const [pending, setPending] = useState<PendingControlOtp | null>(null);
  useEffect(() => {
    if (pathname !== "/login/verify") setPending(null);
  }, [pathname]);
  return <Context.Provider value={{ enabled, pending, setPending }}>{children}</Context.Provider>;
}
export function useControlOtpFlow() {
  const context = useContext(Context);
  if (!context) throw new Error("Control OTP provider is missing");
  return context;
}

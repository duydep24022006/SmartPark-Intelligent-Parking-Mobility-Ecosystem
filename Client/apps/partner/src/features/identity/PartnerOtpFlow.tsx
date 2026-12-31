"use client";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { PartnerOtpChallenge } from "./partner-otp-api";

export interface PendingPartnerOtp {
  email: string;
  password: string;
  challenge: PartnerOtpChallenge;
  expiresAt: number;
  retryAt: number;
}
export function makePendingPartnerOtp(email: string, password: string, challenge: PartnerOtpChallenge): PendingPartnerOtp {
  const now = Date.now();
  return {email, password, challenge, expiresAt: now + challenge.expiresInSeconds * 1000, retryAt: now + challenge.retryAfterSeconds * 1000};
}
const Context = createContext<{enabled: boolean; pending: PendingPartnerOtp | null; setPending: (pending: PendingPartnerOtp | null) => void} | null>(null);
export function PartnerOtpFlow({children, enabled}: {children: ReactNode; enabled: boolean}) {
  const [pending, setPending] = useState<PendingPartnerOtp | null>(null);
  return <Context.Provider value={{enabled, pending, setPending}}>{children}</Context.Provider>;
}
export function usePartnerOtpFlow() {
  const value = useContext(Context);
  if (!value) throw new Error("PartnerOtpFlow required");
  return value;
}
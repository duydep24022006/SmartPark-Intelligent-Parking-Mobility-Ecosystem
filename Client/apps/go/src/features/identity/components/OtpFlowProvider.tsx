"use client";

import { createContext, useContext, useEffect, useState, type ReactNode, type Dispatch, type SetStateAction } from "react";
import { usePathname } from "next/navigation";
import { OTP_ROUTES, type OtpPurpose, type OtpChallenge, type RegistrationDetails } from "../api/email-otp";

export type PendingOtp = {
  purpose: OtpPurpose;
  email: string;
  challengeId: string;
  expiresAt: number;
  resendAt: number;
  registration?: RegistrationDetails;
  // Login proof is transient, never persisted or passed through a URL.
  loginPassword?: string;
};
export function pendingOtp(purpose: OtpPurpose, email: string, challenge: OtpChallenge, registration?: RegistrationDetails): PendingOtp {
  const now = Date.now();
  return { purpose, email, challengeId: challenge.challengeId, expiresAt: now + challenge.expiresInSeconds * 1000, resendAt: now + challenge.retryAfterSeconds * 1000, registration };
}
export function pendingPasswordLogin(email: string, password: string, challenge: OtpChallenge): PendingOtp {
  return { ...pendingOtp("LOGIN", email, challenge), loginPassword: password };
}
export type PendingEnrollment = { smartId: string; email: string; currentPassword: string; challengeId: string; expiresAt: number; resendAt: number };
export const ENROLLMENT_VERIFY_ROUTE = "/profile/email-verification";
export function pendingEnrollment(smartId: string, email: string, currentPassword: string, challenge: OtpChallenge): PendingEnrollment {
  const now = Date.now();
  return { smartId,email,currentPassword,challengeId:challenge.challengeId,expiresAt:now+challenge.expiresInSeconds*1000,resendAt:now+challenge.retryAfterSeconds*1000 };
}
const OtpFlowContext = createContext<{
  flow: PendingOtp | null; setFlow: Dispatch<SetStateAction<PendingOtp | null>>;
  enrollment: PendingEnrollment | null; setEnrollment: Dispatch<SetStateAction<PendingEnrollment | null>>;
} | null>(null);

export function OtpFlowProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [flow, setFlow] = useState<PendingOtp | null>(null);
  const [enrollment, setEnrollment] = useState<PendingEnrollment | null>(null);
  // Transient in-memory handoff between separate routes; never URL, Web Storage or cookie.
  // Navigating away from the matching verification route discards the pending credentials.
  useEffect(() => { setFlow(current => current && pathname !== OTP_ROUTES[current.purpose].verify ? null : current); }, [pathname]);
  useEffect(() => { if(pathname !== ENROLLMENT_VERIFY_ROUTE) setEnrollment(null); }, [pathname]);
  return <OtpFlowContext.Provider value={{ flow, setFlow, enrollment, setEnrollment }}>{children}</OtpFlowContext.Provider>;
}

export function useOtpFlow() {
  const ctx = useContext(OtpFlowContext);
  if (!ctx) throw new Error("OTP flow provider is missing");
  return ctx;
}

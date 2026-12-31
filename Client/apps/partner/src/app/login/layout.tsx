import { type ReactNode } from "react";
import { PartnerOtpFlow } from "@/features/identity/PartnerOtpFlow";
import { partnerOtpEnabled } from "@/features/identity/partner-otp-config";

export const dynamic = "force-dynamic";
export default function LoginLayout({children}: {children: ReactNode}) {
  return <PartnerOtpFlow enabled={partnerOtpEnabled()}>{children}</PartnerOtpFlow>;
}
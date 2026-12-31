import type { ReactNode } from "react";
import { ControlOtpFlowProvider } from "@/features/identity/components/ControlOtpFlowProvider";

export const dynamic = "force-dynamic";
export default function LoginLayout({ children }: { children: ReactNode }) {
  const enabled = process.env.SMARTPARK_CONTROL_EMAIL_OTP_UI_ENABLED === "true" &&
    process.env.SMARTPARK_STAGING_PRIVILEGED_EMAIL_OTP_ENABLED === "true" &&
    process.env.SMARTPARK_STAGING_GATE_ENABLED === "true";
  return <ControlOtpFlowProvider enabled={enabled}>{children}</ControlOtpFlowProvider>;
}

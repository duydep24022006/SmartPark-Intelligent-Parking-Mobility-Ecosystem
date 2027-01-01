import GoOtpVerifyPage from "@/features/identity/pages/GoOtpVerifyPage";
import { strictGoEmailLoginEnabled } from "@/features/identity/strict-go-otp-config";

export const dynamic = "force-dynamic";
export default function Page() {
  return <GoOtpVerifyPage purpose="LOGIN" strictLogin={strictGoEmailLoginEnabled()} />;
}

import { redirect } from "next/navigation";
import GoOtpRequestPage from "@/features/identity/pages/GoOtpRequestPage";
import { strictGoEmailLoginEnabled } from "@/features/identity/strict-go-otp-config";

export const dynamic = "force-dynamic";
export default function Page() {
  if (strictGoEmailLoginEnabled()) redirect("/login");
  return <GoOtpRequestPage purpose="LOGIN" />;
}

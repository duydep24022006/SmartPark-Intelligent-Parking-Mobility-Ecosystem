import GoLoginPage from "@/features/identity/pages/GoLoginPage";
import { strictGoEmailLoginEnabled } from "@/features/identity/strict-go-otp-config";

export const dynamic = "force-dynamic";
export default function Page() {
  return <GoLoginPage strictLogin={strictGoEmailLoginEnabled()} />;
}

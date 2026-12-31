import "server-only";

export function partnerOtpEnabled(): boolean {
  return process.env.SMARTPARK_PARTNER_EMAIL_OTP_UI_ENABLED === "true" &&
    process.env.SMARTPARK_STAGING_PRIVILEGED_EMAIL_OTP_ENABLED === "true";
}

export function configuredPartnerOtpOrigins(): URL[] | null {
  const raw = process.env.SMARTPARK_STAGING_PARTNER_EMAIL_OTP_ALLOWED_ORIGINS;
  if (!raw?.trim()) return null;
  try {
    const origins = raw.split(",").map(value => {
      const input = value.trim();
      const url = new URL(input);
      if (url.protocol !== "https:" || url.hostname.includes("*") || url.username || url.password ||
          url.pathname !== "/" || url.search || url.hash ||
          (input !== url.origin && input !== url.origin + "/")) throw new Error("Invalid OTP origin");
      return url;
    });
    return [...new Map(origins.map(url => [url.origin, url])).values()];
  } catch { return null; }
}
"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

export interface RealQrCodeProps {
  /** Chuỗi dữ liệu thật sẽ mã hóa thành mã QR chuẩn ISO/IEC 18004 */
  value: string;
  /** Kích thước pixel (mặc định 184) */
  size?: number;
  /** Mô tả trợ năng */
  alt?: string;
  className?: string;
}

export function RealQrCode({
  value,
  size = 184,
  alt = "Mã QR SmartPass",
  className = "h-full w-full object-contain",
}: RealQrCodeProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const trimmed = value.trim();
    if (!trimmed) {
      setDataUrl(null);
      return;
    }
    QRCode.toDataURL(trimmed, {
      width: size * 2,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#0F2B4C",
        light: "#FFFFFF",
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-lg bg-surface-bg text-xs text-text-secondary">
        Đang tạo mã QR...
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={dataUrl} alt={alt} width={size} height={size} className={className} />
  );
}

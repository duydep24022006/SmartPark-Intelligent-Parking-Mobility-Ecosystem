"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Camera, CameraOff, ImageUp, Loader2, RefreshCw, ScanLine, ScanText } from "lucide-react";

type JsQrFn = typeof import("jsqr").default;
let cachedJsQrPromise: Promise<JsQrFn> | null = null;

function loadJsQr(): Promise<JsQrFn> {
  if (!cachedJsQrPromise) {
    cachedJsQrPromise = import("jsqr").then((mod) => mod.default);
  }
  return cachedJsQrPromise;
}

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement | HTMLCanvasElement) => Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorConstructorLike {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
}

interface AlprApiResponse {
  detected: boolean;
  plate: string | null;
  rawPlate?: string;
  confidence?: number;
  annotatedImage?: string | null;
  elapsedMs?: number;
  offline?: boolean;
  message?: string;
}

export interface LiveCameraScannerProps {
  /** Nhãn tiêu đề ngắn cho khung camera */
  title?: string;
  /** Nhãn nút mở camera */
  openButtonLabel?: string;
  /** Bật tự động nhận diện QR nếu trình duyệt hỗ trợ BarcodeDetector hoặc jsQR */
  enableQrScan?: boolean;
  /** Bật đọc biển số xe Việt Nam bằng AI ALPR cục bộ (YOLO-v9 + ONNX) */
  enablePlateOcr?: boolean;
  /** Đường dẫn API ALPR (mặc định /api/alpr) */
  alprEndpoint?: string;
  /** Partner may authenticate a scoped OCR request without exposing its bearer to this component. */
  requestPlateOcr?: (image: string, signal: AbortSignal) => Promise<Response>;
  /** Partner evidence capture rejects a decoded QR frame even when QR scanning is disabled. */
  rejectQrEvidence?: boolean;
  /** Callback khi quét được mã QR thật từ camera hoặc ảnh tải lên */
  onQrDetected?: (code: string) => void;
  /** Chỉ gọi sau khi người vận hành chủ động dùng gợi ý OCR. */
  onPlateDetected?: (plate: string, confidence: number, rawText: string) => void;
  /** Callback khi người dùng bấm chụp ảnh (trả về data URL JPEG) */
  onSnapshot?: (dataUrl: string) => void;
  /** Hủy ảnh tạm khi người dùng xóa hoặc bắt đầu khung ảnh mới. */
  onSnapshotDiscard?: () => void;
  /** Thay đổi khi ngữ cảnh hoặc nội dung biển số đã được chỉnh sửa. */
  analysisContextKey?: string;
  /** Chế độ gọn cho mobile */
  compact?: boolean;
}

async function decodeQrFromCanvas(canvas: HTMLCanvasElement): Promise<string | null> {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    const jsQR = await loadJsQr();
    const fullData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const fullRes = jsQR(fullData.data, canvas.width, canvas.height, {
      inversionAttempts: "attemptBoth",
    });
    if (fullRes?.data && fullRes.data.trim()) return fullRes.data.trim();
  } catch {
    // Ignore
  }
  return null;
}

export function LiveCameraScanner({
  title = "Camera thiết bị (Điện thoại / Webcam)",
  openButtonLabel = "Mở Camera",
  enableQrScan = true,
  enablePlateOcr = false,
  alprEndpoint = "/api/alpr",
  requestPlateOcr,
  rejectQrEvidence = false,
  onQrDetected,
  onPlateDetected,
  onSnapshot,
  onSnapshotDiscard,
  analysisContextKey = "",
  compact = false,
}: LiveCameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraGenerationRef = useRef(0);
  const analysisGenerationRef = useRef(0);
  const analysisControllerRef = useRef<AbortController | null>(null);
  const analysisContextRef = useRef(analysisContextKey);
  analysisContextRef.current = analysisContextKey;
  const scanTimerRef = useRef<number | null>(null);
  const lastCodeRef = useRef<string>("");
  const scanTickRef = useRef<number>(0);

  const [isOpen, setIsOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [qrScanActive, setQrScanActive] = useState(false);
  const [lastScanned, setLastScanned] = useState<string | null>(null);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [alprRunning, setAlprRunning] = useState(false);
  const [alprResult, setAlprResult] = useState<{
    plate: string | null;
    confidence: number | null;
    rawText?: string;
    elapsedMs: number;
    generation: number;
    context: string;
    message?: string;
  } | null>(null);

  const invalidateAnalysis = useCallback(() => {
    analysisGenerationRef.current += 1;
    analysisControllerRef.current?.abort();
    analysisControllerRef.current = null;
    setAlprRunning(false);
    setAlprResult(null);
  }, []);

  useEffect(() => {
    invalidateAnalysis();
  }, [analysisContextKey, enablePlateOcr, invalidateAnalysis]);

  function beginAnalysis() {
    invalidateAnalysis();
    setInfoMessage(null);
    setSnapshotUrl(null);
    onSnapshotDiscard?.();
    if (enablePlateOcr) setAlprRunning(true);
    return { generation: analysisGenerationRef.current, context: analysisContextKey };
  }

  const currentAnalysis = useCallback((frame: { generation: number; context: string }) =>
    analysisGenerationRef.current === frame.generation && analysisContextRef.current === frame.context, []);

  const stopCamera = useCallback(() => {
    invalidateAnalysis();
    // Cancel any unresolved permission request as well as an attached stream.
    cameraGenerationRef.current += 1;
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsOpen(false);
    setStarting(false);
    setQrScanActive(false);
  }, [invalidateAnalysis]);

  const runAnalysisOnCanvas = useCallback(
    async (canvas: HTMLCanvasElement, frame: { generation: number; context: string }) => {
      if (!currentAnalysis(frame)) return;
      const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
      // Preserve other consumers' existing non-OCR capture behavior. For
      // Partner evidence, decode locally first even when QR scanning is disabled.
      // Decoding no QR is not proof that the frame contains a vehicle.
      if (!enablePlateOcr && !rejectQrEvidence) {
        setSnapshotUrl(dataUrl);
        onSnapshot?.(dataUrl);
      }

      if (enableQrScan || rejectQrEvidence) {
        const qrFromSnap = await decodeQrFromCanvas(canvas);
        if (!currentAnalysis(frame)) return;
        if (qrFromSnap) {
          if (enableQrScan) {
            lastCodeRef.current = qrFromSnap;
            setLastScanned(qrFromSnap);
            onQrDetected?.(qrFromSnap);
          }
          if (enablePlateOcr || rejectQrEvidence) {
            if (!currentAnalysis(frame)) return;
            setAlprRunning(false);
            setInfoMessage(enableQrScan
              ? "Đã đọc mã QR. Hãy chụp ảnh phương tiện riêng để đọc biển số và chuẩn bị ảnh bằng chứng."
              : "Ảnh chứa mã QR. Chụp ảnh xe riêng, không dùng ảnh mã QR làm bằng chứng.");
            return;
          }
        }
      }

      if (!currentAnalysis(frame)) return;
      if (!enablePlateOcr) {
        if (rejectQrEvidence) {
          setSnapshotUrl(dataUrl);
          onSnapshot?.(dataUrl);
        }
        return;
      }
      setSnapshotUrl(dataUrl);
      onSnapshot?.(dataUrl);
      const controller = new AbortController();
      analysisControllerRef.current = controller;
      const timeout = window.setTimeout(() => controller.abort(), 30000);
      try {
        const resp = await (requestPlateOcr ? requestPlateOcr(dataUrl, controller.signal) : fetch(alprEndpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ image: dataUrl }),
          signal: controller.signal,
        }));
        const data = (await resp.json()) as AlprApiResponse;
        if (!currentAnalysis(frame)) return;

        if (!resp.ok || data.offline) {
          setAlprResult({ ...frame, plate: null, confidence: null, elapsedMs: 0,
            message: "Dịch vụ OCR tạm thời chưa phản hồi. Có thể chọn ảnh lại hoặc nhập biển số thủ công." });
          return;
        }
        // Confidence is informational until calibrated, never proof of a vehicle/session.
        const confidence = typeof data.confidence === "number" && Number.isFinite(data.confidence)
          && data.confidence >= 0 && data.confidence <= 100 ? data.confidence : null;
        const plate = data.detected === true && typeof data.plate === "string" && data.plate.trim()
          ? data.plate.trim() : null;
        setAlprResult({ ...frame, plate, confidence,
          rawText: typeof data.rawPlate === "string" ? data.rawPlate : undefined,
          elapsedMs: typeof data.elapsedMs === "number" && Number.isFinite(data.elapsedMs) && data.elapsedMs >= 0 ? data.elapsedMs : 0 });
      } catch {
        if (currentAnalysis(frame)) {
          setAlprResult({ ...frame, plate: null, confidence: null, elapsedMs: 0,
            message: "Không kết nối được OCR hoặc đã quá thời gian chờ. Có thể chọn ảnh lại hoặc nhập tay." });
        }
      } finally {
        window.clearTimeout(timeout);
        if (currentAnalysis(frame)) {
          analysisControllerRef.current = null;
          setAlprRunning(false);
        }
      }
    },
    [alprEndpoint, requestPlateOcr, rejectQrEvidence, enablePlateOcr, enableQrScan, onQrDetected, onSnapshot, currentAnalysis]
  );

  const startCamera = useCallback(
    async (preferredFacing: "environment" | "user") => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setInfoMessage(
          "Thiết bị hoặc trình duyệt hiện không hỗ trợ mở camera trực tiếp (cần chạy trên localhost hoặc HTTPS). Bạn có thể bấm 'Tải ảnh' hoặc nhập tay bình thường."
        );
        return;
      }

      stopCamera();
      const generation = ++cameraGenerationRef.current;
      setStarting(true);
      setInfoMessage(null);

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: preferredFacing },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          // A scope change/unmount must not trigger a second permission prompt.
          if (cameraGenerationRef.current !== generation) return;
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        if (cameraGenerationRef.current !== generation) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        streamRef.current = stream;
        setIsOpen(true);
        setStarting(false);

        if (enableQrScan && typeof window !== "undefined") {
          const DetectorCtor = (
            window as unknown as { BarcodeDetector?: BarcodeDetectorConstructorLike }
          ).BarcodeDetector;
          let nativeDetector: BarcodeDetectorLike | null = null;
          if (DetectorCtor) {
            try {
              nativeDetector = new DetectorCtor({ formats: ["qr_code"] });
            } catch {
              nativeDetector = null;
            }
          }

          const scanCanvas = document.createElement("canvas");
          const scanCtx = scanCanvas.getContext("2d", { willReadFrequently: true });
          setQrScanActive(true);

          scanTimerRef.current = window.setInterval(async () => {
            const video = videoRef.current;
            if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return;

            let detectedValue: string | null = null;

            if (nativeDetector) {
              try {
                const codes = await nativeDetector.detect(video);
                const first = codes.find((c) => c.rawValue && c.rawValue.trim().length > 0);
                if (first?.rawValue) {
                  detectedValue = first.rawValue.trim();
                }
              } catch {
                // Fallback sang jsQR
              }
            }

            if (!detectedValue && scanCtx) {
              try {
                scanTickRef.current += 1;
                const zoomCenter = scanTickRef.current % 2 === 0;
                const vw = video.videoWidth;
                const vh = video.videoHeight;
                const sx = zoomCenter ? Math.round(vw * 0.16) : 0;
                const sy = zoomCenter ? Math.round(vh * 0.16) : 0;
                const sw = zoomCenter ? Math.round(vw * 0.68) : vw;
                const sh = zoomCenter ? Math.round(vh * 0.68) : vh;

                const targetW = Math.min(sw, 720);
                const targetH = Math.round((sh / sw) * targetW);
                scanCanvas.width = targetW;
                scanCanvas.height = targetH;
                scanCtx.drawImage(video, sx, sy, sw, sh, 0, 0, targetW, targetH);
                const imageData = scanCtx.getImageData(0, 0, targetW, targetH);
                const jsQR = await loadJsQr();
                const decoded = jsQR(imageData.data, targetW, targetH, {
                  inversionAttempts: "attemptBoth",
                });
                if (decoded?.data && decoded.data.trim().length > 0) {
                  detectedValue = decoded.data.trim();
                }
              } catch {
                // Ignore frame
              }
            }

            if (detectedValue && detectedValue !== lastCodeRef.current) {
              lastCodeRef.current = detectedValue;
              setLastScanned(detectedValue);
              onQrDetected?.(detectedValue);
            }
          }, 300);
        }
      } catch (err: unknown) {
        if (cameraGenerationRef.current !== generation) return;
        setStarting(false);
        const name = err instanceof Error ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setInfoMessage(
            "Bạn chưa cấp quyền camera cho trình duyệt — không sao, bạn vẫn có thể tải ảnh hoặc nhập tay bình thường."
          );
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setInfoMessage(
            "Không tìm thấy camera trên thiết bị này — bạn vẫn có thể bấm 'Tải ảnh' hoặc nhập tay bình thường."
          );
        } else {
          setInfoMessage(
            "Không thể mở camera lúc này (có thể camera đang được ứng dụng khác sử dụng). Bạn vẫn thao tác tải ảnh hoặc nhập tay bình thường."
          );
        }
      }
    },
    [enableQrScan, onQrDetected, stopCamera]
  );

  // Gắn MediaStream vào thẻ <video> NGAY SAU KHI React đã mount thẻ <video> vào DOM (fix triệt để màn hình đen trên React 19)
  useEffect(() => {
    if (!isOpen) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (video && stream) {
      if (video.srcObject !== stream) {
        video.srcObject = stream;
      }
      void video.play().catch(() => {});
    }
  }, [isOpen, facingMode]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  function handleSwitchFacing() {
    const next = facingMode === "environment" ? "user" : "environment";
    setFacingMode(next);
    if (isOpen) {
      void startCamera(next);
    }
  }

  function handleCaptureSnapshot() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const frame = beginAnalysis();
    void runAnalysisOnCanvas(canvas, frame);
  }

  function handleUploadImage(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setInfoMessage(null);
    const frame = beginAnalysis();
    const fail = () => {
      if (!currentAnalysis(frame)) return;
      setAlprRunning(false);
      setInfoMessage("Không thể đọc ảnh. Hãy chọn ảnh khác hoặc nhập tay.");
    };
    const reader = new FileReader();
    reader.onerror = fail;
    reader.onload = () => {
      if (!currentAnalysis(frame)) return;
      const img = new Image();
      img.onerror = fail;
      img.onload = () => {
        if (!currentAnalysis(frame)) return;
        const canvas = document.createElement("canvas");
        const maxDim = 1400;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) { fail(); return; }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        void runAnalysisOnCanvas(canvas, frame);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border-default bg-surface-bg p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-primary-navy">
          <Camera className="h-4 w-4 text-action-blue" aria-hidden="true" />
          <span>{title}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleUploadImage}
            className="hidden"
          />
          {!isOpen ? (
            <>
              <button
                type="button"
                disabled={starting}
                onClick={() => void startCamera(facingMode)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-action-blue px-3 text-xs font-semibold text-white hover:bg-action-blue-hover disabled:opacity-50"
              >
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{starting ? "Đang mở camera..." : openButtonLabel}</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 text-xs font-semibold text-primary-navy hover:bg-surface-subtle disabled:opacity-50"
              >
                <ImageUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{enablePlateOcr ? "Tải ảnh đọc biển số / QR" : "Tải ảnh"}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleSwitchFacing}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-border-strong bg-surface px-2.5 text-xs font-semibold text-text-main hover:bg-surface-subtle"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Đổi cam</span>
              </button>
              <button
                type="button"
                onClick={handleCaptureSnapshot}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-md bg-primary-navy px-2.5 text-xs font-semibold text-white hover:bg-primary-navy-hover disabled:opacity-50"
              >
                {alprRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : enablePlateOcr ? (
                  <ScanText className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {alprRunning
                    ? "Chụp lại & đọc biển số"
                    : enablePlateOcr
                      ? "Chụp & Đọc biển số (AI)"
                      : "Chụp ảnh"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-border-strong bg-surface px-2.5 text-xs font-semibold text-primary-navy hover:bg-surface-subtle"
              >
                <ImageUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tải ảnh</span>
              </button>
              <button
                type="button"
                onClick={stopCamera}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-error/40 bg-surface px-2.5 text-xs font-semibold text-error hover:bg-error-bg"
              >
                <CameraOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tắt cam</span>
              </button>
            </>
          )}
        </div>
      </div>

      {infoMessage ? (
        <p className="rounded-md bg-surface px-3 py-2 text-xs text-text-secondary">{infoMessage}</p>
      ) : null}

      {isOpen ? (
        <div className="flex flex-col gap-2">
          <div
            className={`relative overflow-hidden rounded-lg border border-border-strong bg-black ${
              compact ? "mx-auto w-full max-w-[480px]" : "w-full"
            }`}
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedMetadata={(e) => {
                void e.currentTarget.play().catch(() => {});
              }}
              className="aspect-video w-full object-contain"
            />
            {enableQrScan || enablePlateOcr ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center px-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-black/75 px-3 py-1 text-[11px] font-medium text-white">
                  <ScanLine className="h-3.5 w-3.5 text-brand-yellow" aria-hidden="true" />
                  {enablePlateOcr
                    ? "Bấm Chụp & Đọc biển số (AI) để nhận gợi ý"
                    : qrScanActive
                      ? "Đang tự động quét mã QR trong khung hình..."
                      : "Camera đang bật để đối chiếu & chụp ảnh"}
                </span>
              </div>
            ) : null}
          </div>
          {lastScanned ? (
            <div className="rounded-md bg-success-bg px-3 py-1.5 text-xs font-medium text-on-success-bg">
              Đã quét mã QR: <span className="font-mono font-bold">{lastScanned}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {alprRunning ? (
        <div role="status" className="flex items-center gap-2 rounded-md bg-action-tint px-3 py-2 text-xs font-semibold text-on-action-tint">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>OCR đang phân tích ảnh... Có thể chọn ảnh khác.</span>
        </div>
      ) : null}

      {alprResult && currentAnalysis(alprResult) ? (
        <div className="flex flex-col gap-2 rounded-md bg-warning-bg px-3 py-2 text-xs text-on-warning-bg">
          <div role="status">
            {alprResult.plate ? (
              <>
                Gợi ý OCR — chưa xác nhận: <strong className="font-mono break-all text-sm">{alprResult.plate}</strong>
                {" "}(độ tin cậy {alprResult.confidence === null ? "chưa rõ" : `${alprResult.confidence}%`}) · Kiểm tra ảnh trước khi dùng.
              </>
            ) : alprResult.message ?? "OCR chưa nhận diện rõ. Hãy chọn ảnh khác hoặc nhập biển số thủ công."}
          </div>
          {alprResult.plate && onPlateDetected ? (
            <button type="button" className="min-h-11 rounded-md border border-border-strong bg-surface px-3 text-sm font-semibold text-text-main"
              onClick={() => {
                if (!currentAnalysis(alprResult) || !alprResult.plate) return;
                onPlateDetected(alprResult.plate, alprResult.confidence ?? 0, alprResult.rawText ?? alprResult.plate);
                setAlprResult(null);
              }}>
              Dùng biển số gợi ý
            </button>
          ) : null}
        </div>
      ) : null}

      {snapshotUrl ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={snapshotUrl}
            alt="Ảnh nguồn của camera"
            className="max-h-44 w-full rounded bg-black object-contain ring-1 ring-border-default"
          />
          <div className="flex items-center justify-between gap-2 text-xs">
            <div>
              <span className="font-semibold text-primary-navy">Ảnh bằng chứng camera</span>{" "}
              <span className="text-text-secondary">
                {enablePlateOcr ? "• Ảnh nguồn chưa xác nhận" : ""}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                invalidateAnalysis();
                setSnapshotUrl(null);
                onSnapshotDiscard?.();
              }}
              className="rounded border border-border-strong px-2 py-1 text-[11px] font-semibold text-text-secondary"
            >
              Xóa
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

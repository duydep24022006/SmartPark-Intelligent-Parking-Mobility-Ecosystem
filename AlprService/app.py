import base64
import re
import time
from typing import Any

import cv2
import numpy as np
from fast_alpr import ALPR
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="SmartPark Local AI ALPR Service", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Khởi tạo model AI ALPR chuyên dụng (YOLO-v9 Plate Detector + CCT Global Plate OCR chạy ONNX CPU)
alpr = ALPR(
    detector_model="yolo-v9-t-384-license-plate-end2end",
    ocr_model="cct-xs-v1-global-model",
    detector_conf_thresh=0.15,
)


class RecognizeRequest(BaseModel):
    image: str


def format_vietnam_plate(raw: str) -> str:
    clean = re.sub(r"[^A-Z0-9]", "", (raw or "").upper())
    if not clean:
        return ""
    # Xe máy / 2 ký tự sê-ri (VD: 70F166666 -> 70F1-666.66, 44L19999 -> 44L1-9999)
    m2 = re.match(r"^(\d{2})([A-Z][A-Z0-9])(\d{4,5})$", clean)
    if m2:
        prov, series, digits = m2.group(1), m2.group(2), m2.group(3)
        formatted_digits = f"{digits[:3]}.{digits[3:]}" if len(digits) == 5 else digits
        return f"{prov}{series}-{formatted_digits}"
    # Ô tô / 1 ký tự chữ sê-ri (VD: 30H45678 -> 30H-456.78)
    m1 = re.match(r"^(\d{2})([A-Z])(\d{4,5})$", clean)
    if m1:
        prov, series, digits = m1.group(1), m1.group(2), m1.group(3)
        formatted_digits = f"{digits[:3]}.{digits[3:]}" if len(digits) == 5 else digits
        return f"{prov}{series}-{formatted_digits}"
    return clean


def decode_base64_image(data_url: str) -> np.ndarray:
    payload = data_url.strip()
    if "," in payload:
        payload = payload.split(",", 1)[1]
    try:
        raw_bytes = base64.b64decode(payload)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Ảnh base64 không hợp lệ: {exc}") from exc
    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Không thể giải mã dữ liệu ảnh")
    return img


def encode_jpeg_data_url(img: np.ndarray) -> str:
    ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
    if not ok:
        return ""
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def extract_confidence(conf: Any) -> float:
    if conf is None:
        return 0.0
    if isinstance(conf, (list, tuple)):
        vals = [float(x) for x in conf if x is not None]
        return float(sum(vals) / len(vals)) if vals else 0.0
    return float(conf)


@app.get("/health")
def health():
    return {
        "status": "UP",
        "engine": "fast-alpr-onnx",
        "detector": "yolo-v9-t-384-license-plate-end2end",
        "ocr": "cct-xs-v1-global-model",
    }


@app.post("/api/v1/alpr/recognize")
def recognize(req: RecognizeRequest):
    started = time.perf_counter()
    img = decode_base64_image(req.image)
    h, w = img.shape[:2]

    results = alpr.predict(img)

    # Nếu ảnh cắt quá sát biển số nên detector không thấy khung biên -> thêm viền đệm trắng rồi thử lại
    padded_offset = (0, 0)
    working_img = img
    if not results:
        pad_y, pad_x = max(40, h // 4), max(40, w // 4)
        padded = cv2.copyMakeBorder(img, pad_y, pad_y, pad_x, pad_x, cv2.BORDER_CONSTANT, value=(235, 235, 235))
        results = alpr.predict(padded)
        if results:
            working_img = padded
            padded_offset = (pad_x, pad_y)

    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)

    if not results:
        return {
            "detected": False,
            "plate": None,
            "rawPlate": "",
            "confidence": 0.0,
            "bbox": None,
            "annotatedImage": None,
            "elapsedMs": elapsed_ms,
            "candidates": [],
        }

    candidates = []
    for r in results:
        raw_text = (r.ocr.text if r.ocr else "") or ""
        raw_text = raw_text.replace("_", "").strip().upper()
        ocr_conf = extract_confidence(r.ocr.confidence if r.ocr else 0.0)
        det_conf = float(r.detection.confidence) if r.detection else 0.0
        combined_conf = round(((ocr_conf if ocr_conf > 0 else det_conf) * 100.0), 1)
        box = r.detection.bounding_box if r.detection else None
        px, py = padded_offset
        bbox_dict = (
            {
                "x1": max(0, int(box.x1) - px),
                "y1": max(0, int(box.y1) - py),
                "x2": min(w, int(box.x2) - px),
                "y2": min(h, int(box.y2) - py),
            }
            if box is not None
            else None
        )
        formatted = format_vietnam_plate(raw_text)
        candidates.append(
            {
                "plate": formatted,
                "rawPlate": raw_text,
                "confidence": combined_conf,
                "detectorConfidence": round(det_conf * 100.0, 1),
                "bbox": bbox_dict,
            }
        )

    # Chọn kết quả có biển số hợp lệ + độ tin cậy cao nhất
    candidates.sort(key=lambda c: (len(c["rawPlate"]) >= 7, c["confidence"]), reverse=True)
    best = candidates[0]

    # Vẽ khung xanh lá khoanh chính xác biển số lên ảnh gốc
    annotated = img.copy()
    if best["bbox"]:
        b = best["bbox"]
        cv2.rectangle(annotated, (b["x1"], b["y1"]), (b["x2"], b["y2"]), (34, 197, 94), 3)
        label = f"{best['plate']} ({best['confidence']}%)"
        ty = max(24, b["y1"] - 10)
        cv2.putText(annotated, label, (b["x1"], ty), cv2.FONT_HERSHEY_SIMPLEX, 0.75, (15, 43, 76), 4, cv2.LINE_AA)
        cv2.putText(annotated, label, (b["x1"], ty), cv2.FONT_HERSHEY_SIMPLEX, 0.75, (34, 197, 94), 2, cv2.LINE_AA)

    return {
        "detected": bool(best["plate"]),
        "plate": best["plate"] or None,
        "rawPlate": best["rawPlate"],
        "confidence": best["confidence"],
        "bbox": best["bbox"],
        "annotatedImage": encode_jpeg_data_url(annotated),
        "elapsedMs": elapsed_ms,
        "candidates": candidates,
    }

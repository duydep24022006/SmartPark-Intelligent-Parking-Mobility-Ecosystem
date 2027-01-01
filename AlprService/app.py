import math
import re
import time
from numbers import Real
from typing import Any

import cv2
import numpy as np
from fast_alpr import ALPR
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from image_codec import clip_bbox, decode_base64_image, encode_jpeg_data_url
from schemas import RecognizeRequest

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


# Only the currently supported ordinary Vietnamese plate shapes can become OCR
# suggestions. Other plate types remain available through explicit manual entry.
_SERIAL = r"(?:[0-9]{3}\.[0-9]{2}|[0-9]{4,5})"
_EXPLICIT_PLATE = re.compile(
    rf"([0-9]{{2}})[ \t]*([A-Z][A-Z0-9]?)(?:[ \t\r\n]*-[ \t\r\n]*|[ \t\r\n]+)({_SERIAL})"
)
_COMPACT_PLATES = (
    re.compile(rf"([0-9]{{2}})([A-Z][A-Z0-9])({_SERIAL})"),
    re.compile(rf"([0-9]{{2}})([A-Z])({_SERIAL})"),
)


def format_vietnam_plate(raw: object) -> str | None:
    if not isinstance(raw, str) or not raw.isascii():
        return None
    text = raw.strip().upper()
    if not text or len(text) > 32:
        return None
    # Respect an explicit separator before trying the legacy compact shapes.
    # Do not delete unknown characters or repair letters/digits by guessing.
    match = _EXPLICIT_PLATE.fullmatch(text)
    if match is None:
        match = next((m for pattern in _COMPACT_PLATES if (m := pattern.fullmatch(text))), None)
    if match is None:
        return None
    province, series, serial = match.groups()
    digits = serial.replace(".", "")
    formatted_digits = f"{digits[:3]}.{digits[3:]}" if len(digits) == 5 else digits
    return f"{province}{series}-{formatted_digits}"


def scalar_confidence(value: Any) -> float | None:
    # A string, boolean, NaN, infinite or out-of-range value is not a score.
    if isinstance(value, (bool, np.bool_)) or not isinstance(value, Real):
        return None
    try:
        score = float(value)
    except (OverflowError, TypeError, ValueError):
        return None
    return score if math.isfinite(score) and 0.0 <= score <= 1.0 else None


def extract_confidence(conf: Any) -> float | None:
    if isinstance(conf, np.ndarray):
        if conf.ndim == 0:
            return scalar_confidence(conf.item())
        if conf.ndim != 1:
            return None
        conf = conf.tolist()
    if isinstance(conf, (list, tuple)):
        if not conf:
            return None
        scores = []
        for item in conf:
            score = scalar_confidence(item)
            if score is None:
                return None
            scores.append(score)
        return sum(scores) / len(scores)
    return scalar_confidence(conf)


def predict_or_unavailable(image):
    try:
        return alpr.predict(image)
    except Exception as exc:
        # Never expose model internals or image contents in the HTTP error.
        raise HTTPException(status_code=503, detail="Dịch vụ nhận diện biển số tạm thời chưa phản hồi") from exc


def no_detection_result(elapsed_ms: float):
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

    results = predict_or_unavailable(img)

    # Nếu ảnh cắt quá sát biển số nên detector không thấy khung biên -> thêm viền đệm trắng rồi thử lại
    padded_offset = (0, 0)
    if not results:
        pad_y, pad_x = max(40, h // 4), max(40, w // 4)
        padded = cv2.copyMakeBorder(img, pad_y, pad_y, pad_x, pad_x, cv2.BORDER_CONSTANT, value=(235, 235, 235))
        results = predict_or_unavailable(padded)
        if results:
            padded_offset = (pad_x, pad_y)

    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)

    if not results:
        return no_detection_result(elapsed_ms)

    candidates = []
    for result in results:
        detector = getattr(result, "detection", None)
        box = getattr(detector, "bounding_box", None)
        try:
            bbox_dict = clip_bbox(box, w, h, padded_offset)
        except (AttributeError, TypeError, ValueError, OverflowError):
            bbox_dict = None
        if bbox_dict is None:
            # Missing, malformed or padding-only geometry is not image evidence.
            continue

        ocr = getattr(result, "ocr", None)
        raw = getattr(ocr, "text", None)
        raw_text = raw.strip().upper() if isinstance(raw, str) else ""
        ocr_confidence = extract_confidence(getattr(ocr, "confidence", None))
        detector_confidence = scalar_confidence(getattr(detector, "confidence", None))
        formatted = format_vietnam_plate(raw)
        # Numeric zero is the existing no-usable-OCR response sentinel, not an
        # invented score. Detector confidence never substitutes for OCR.
        ocr_percent = round(ocr_confidence * 100.0, 1) if ocr_confidence is not None else 0.0
        usable = bool(formatted and ocr_percent > 0 and detector_confidence is not None and detector_confidence > 0)
        candidates.append(
            {
                "plate": formatted if usable else None,
                "rawPlate": raw_text,
                "confidence": ocr_percent if usable else 0.0,
                "detectorConfidence": round(detector_confidence * 100.0, 1) if detector_confidence is not None else 0.0,
                "bbox": bbox_dict,
            }
        )

    if not candidates:
        return no_detection_result(elapsed_ms)

    # Prefer actual syntactically valid OCR suggestions over detector-only boxes;
    # even a high score is informational and not verified vehicle identity.
    candidates.sort(key=lambda c: (c["plate"] is not None, c["confidence"], c["detectorConfidence"]), reverse=True)
    best = candidates[0]

    annotated = img.copy()
    b = best["bbox"]
    color = (34, 197, 94) if best["plate"] else (0, 165, 255)
    cv2.rectangle(annotated, (b["x1"], b["y1"]), (b["x2"], b["y2"]), color, 3)
    label = f"{best['plate']} ({best['confidence']}%)" if best["plate"] else "OCR unclear"
    ty = max(24, b["y1"] - 10)
    cv2.putText(annotated, label, (b["x1"], ty), cv2.FONT_HERSHEY_SIMPLEX, 0.75, (15, 43, 76), 4, cv2.LINE_AA)
    cv2.putText(annotated, label, (b["x1"], ty), cv2.FONT_HERSHEY_SIMPLEX, 0.75, color, 2, cv2.LINE_AA)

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

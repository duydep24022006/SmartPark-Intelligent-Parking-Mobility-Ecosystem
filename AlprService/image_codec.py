"""Validate and decode ALPR image payloads; keep image geometry in one place."""
import base64
import binascii

import cv2
import numpy as np
from fastapi import HTTPException

# Match the Partner proxy's existing 5 MiB JSON/image limit. This guards decode,
# not the transport buffering of the JSON request itself.
MAX_ENCODED_IMAGE_CHARS = 5 * 1024 * 1024


def decode_base64_image(data_url: str) -> np.ndarray:
    if len(data_url) > MAX_ENCODED_IMAGE_CHARS:
        raise HTTPException(status_code=413, detail="Kích thước ảnh vượt giới hạn tối đa 5MB")
    payload = data_url.strip()
    if "," in payload:
        payload = payload.split(",", 1)[1]
    try:
        raw_bytes = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Ảnh base64 không hợp lệ") from exc
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Dữ liệu ảnh trống")
    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    try:
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    except cv2.error as exc:
        raise HTTPException(status_code=400, detail="Không thể giải mã dữ liệu ảnh") from exc
    if img is None:
        raise HTTPException(status_code=400, detail="Không thể giải mã dữ liệu ảnh")
    return img


def encode_jpeg_data_url(img: np.ndarray) -> str:
    ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
    if not ok:
        return ""
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def clip_bbox(box, width: int, height: int, offset: tuple[int, int]) -> dict[str, int] | None:
    if box is None:
        return None
    px, py = offset
    x1 = min(width, max(0, int(box.x1) - px))
    y1 = min(height, max(0, int(box.y1) - py))
    x2 = min(width, max(0, int(box.x2) - px))
    y2 = min(height, max(0, int(box.y2) - py))
    if x2 <= x1 or y2 <= y1:
        return None
    return {"x1": x1, "y1": y1, "x2": x2, "y2": y2}

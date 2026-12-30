"""Deterministic HTTP contract tests: real image decode/encode, synthetic model outputs.

No actual vehicle images, hardware, OCR model download, or gate writes.
"""
import base64
import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
from fastapi.testclient import TestClient


class ModelStub:
    def __init__(self, **kwargs):
        self.responses = []
        self.calls = []

    def predict(self, image):
        self.calls.append(image.shape)
        result = self.responses.pop(0) if self.responses else []
        if isinstance(result, Exception):
            raise result
        return result


fake_module = types.ModuleType("fast_alpr")
fake_module.ALPR = ModelStub
spec = importlib.util.spec_from_file_location("smartpark_alpr_under_test", Path(__file__).resolve().parents[1] / "app.py")
service = importlib.util.module_from_spec(spec)
with (patch.dict(sys.modules, {"fast_alpr": fake_module}),
      patch.object(sys, "path", [str(Path(__file__).resolve().parents[1]), *sys.path])):
    spec.loader.exec_module(service)


def synthetic_image(*, blurry=False):
    image = np.full((112, 256, 3), 240, dtype=np.uint8)
    cv2.rectangle(image, (15, 20), (238, 92), (20, 20, 20), 2)
    cv2.putText(image, "70F1-666.66", (24, 67), cv2.FONT_HERSHEY_SIMPLEX, .85, (10, 10, 10), 2)
    if blurry:
        image = cv2.GaussianBlur(image, (17, 17), 0)
    ok, data = cv2.imencode(".jpg", image)
    assert ok
    return "data:image/jpeg;base64," + base64.b64encode(data.tobytes()).decode("ascii")


def detection(text, confidence, *, box=(12, 18, 240, 95), detector_confidence=.83):
    return types.SimpleNamespace(
        ocr=types.SimpleNamespace(text=text, confidence=confidence),
        detection=types.SimpleNamespace(confidence=detector_confidence,
            bounding_box=types.SimpleNamespace(x1=box[0], y1=box[1], x2=box[2], y2=box[3])),
    )


class RecognizeTests(unittest.TestCase):
    def setUp(self):
        service.alpr.responses = []
        service.alpr.calls = []
        self.client = TestClient(service.app, raise_server_exceptions=False)

    def tearDown(self):
        self.client.close()

    def post(self, image):
        return self.client.post("/api/v1/alpr/recognize", json={"image": image})

    def test_invalid_base64_never_calls_model(self):
        for value in ("data:image/jpeg;base64,@@@", "data:image/jpeg;base64,QUJD!A==", "data:image/jpeg;base64,"):
            with self.subTest(value=value):
                response = self.post(value)
                self.assertEqual(response.status_code, 400)
        self.assertEqual(service.alpr.calls, [])

    def test_non_image_bytes_returns_400(self):
        self.assertEqual(self.post(base64.b64encode(b"not an image").decode()).status_code, 400)
        self.assertEqual(service.alpr.calls, [])

    def test_oversize_encoded_payload_returns_413_before_decode(self):
        self.assertEqual(self.post("data:image/jpeg;base64," + "A" * (5 * 1024 * 1024)).status_code, 413)
        self.assertEqual(service.alpr.calls, [])

    def test_sharp_synthetic_plate_returns_normalized_result(self):
        service.alpr.responses = [[detection("70F166666", [.96, .92])]]
        response = self.post(synthetic_image())
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertTrue(body["detected"])
        self.assertEqual(body["plate"], "70F1-666.66")
        self.assertEqual(body["confidence"], 94.0)
        self.assertTrue(body["annotatedImage"].startswith("data:image/jpeg;base64,"))
        self.assertEqual(len(service.alpr.calls), 1)

    def test_blurry_synthetic_plate_preserves_low_confidence_for_manual_confirmation(self):
        service.alpr.responses = [[detection("70F166666", [.1, .14])]]
        response = self.post(synthetic_image(blurry=True))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["confidence"], 12.0)

    def test_no_detection_preserves_manual_fallback(self):
        response = self.post(synthetic_image())
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["detected"])
        self.assertIsNone(response.json()["plate"])
        self.assertEqual(response.json()["candidates"], [])
        self.assertEqual(len(service.alpr.calls), 2)

    def test_model_unavailable_returns_generic_503(self):
        service.alpr.responses = [RuntimeError("synthetic internal model failure")]
        response = self.post(synthetic_image())
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("synthetic internal", response.text)

    def test_retry_padding_offsets_valid_box_back_to_original(self):
        service.alpr.responses = [[], [detection("70F166666", .9, box=(76, 58, 304, 135))]]
        response = self.post(synthetic_image())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["bbox"], {"x1": 12, "y1": 18, "x2": 240, "y2": 95})
        self.assertTrue(response.json()["detected"])

    def test_model_failure_during_padding_retry_returns_503(self):
        service.alpr.responses = [[], RuntimeError("synthetic retry failure")]
        response = self.post(synthetic_image())
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("synthetic retry", response.text)

    def test_padding_candidate_outside_original_image_does_not_invert_bbox(self):
        # First model misses; retry detects a box entirely in the left/top padding.
        service.alpr.responses = [[], [detection("70F166666", .9, box=(0, 0, 15, 15))]]
        response = self.post(synthetic_image())
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertFalse(body["detected"])
        self.assertIsNone(body["bbox"])
        self.assertEqual(body["candidates"], [])


if __name__ == "__main__":
    unittest.main()

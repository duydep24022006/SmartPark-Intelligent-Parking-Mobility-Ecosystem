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

    def assert_no_usable_ocr(self, body, *, bbox=True):
        self.assertFalse(body["detected"])
        self.assertIsNone(body["plate"])
        self.assertEqual(body["confidence"], 0.0)
        if bbox:
            self.assertEqual(body["bbox"], {"x1": 12, "y1": 18, "x2": 240, "y2": 95})
            self.assertTrue(body["annotatedImage"].startswith("data:image/jpeg;base64,"))
            self.assertEqual(len(body["candidates"]), 1)
            self.assertIsNone(body["candidates"][0]["plate"])
            self.assertEqual(body["candidates"][0]["confidence"], 0.0)

    def test_malformed_or_non_string_text_is_not_a_plate(self):
        for raw in ("PARKING12345", "00A1@12345", "OOA1-12345", "00A1_12345",
                    "００A1-12345", "00A1-123.45 EXTRA", {"invalid": "text"}, None):
            with self.subTest(raw=raw):
                service.alpr.responses = [[detection(raw, .99)]]
                response = self.post(synthetic_image())
                self.assertEqual(response.status_code, 200)
                body = response.json()
                self.assert_no_usable_ocr(body)
                self.assertEqual(body["candidates"][0]["detectorConfidence"], 83.0)

    def test_missing_zero_and_invalid_ocr_scores_never_fall_back_to_detector(self):
        for confidence in (None, [], [None], [.91, None], 0.0, [0.0, 0.0], .00001, True, 10**400,
                           "0.95", float("nan"), float("inf"), -.1, 1.1, [.9, 1.1],
                           [[.9]], np.array([.8, float("nan")])):
            with self.subTest(confidence=confidence):
                service.alpr.responses = [[detection("00A112345", confidence)]]
                response = self.post(synthetic_image())
                self.assertEqual(response.status_code, 200)
                body = response.json()
                self.assert_no_usable_ocr(body)
                self.assertEqual(body["rawPlate"], "00A112345")
                self.assertEqual(body["candidates"][0]["detectorConfidence"], 83.0)

    def test_detector_only_candidate_retains_geometry_not_ocr_confidence(self):
        result = detection("00A112345", .9)
        result.ocr = None
        service.alpr.responses = [[result]]
        response = self.post(synthetic_image())
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assert_no_usable_ocr(body)
        self.assertEqual(body["rawPlate"], "")
        self.assertEqual(body["candidates"][0]["detectorConfidence"], 83.0)

    def test_valid_ocr_beats_malformed_high_score_candidate(self):
        service.alpr.responses = [[detection("UNRELATED1234", .99, detector_confidence=.99),
                                   detection("00A112345", [.1, .14])]]
        response = self.post(synthetic_image())
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertTrue(body["detected"])
        self.assertEqual(body["plate"], "00A1-123.45")
        self.assertEqual(body["confidence"], 12.0)
        self.assertEqual(len(body["candidates"]), 2)
        self.assertIsNone(body["candidates"][1]["plate"])

    def test_two_usable_plates_rank_by_ocr_not_detector_score(self):
        service.alpr.responses = [[detection("00A112345", .6, detector_confidence=.99),
                                   detection("00B212345", .9, detector_confidence=.2, box=(20, 22, 220, 90))]]
        response = self.post(synthetic_image())
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertTrue(body["detected"])
        self.assertEqual(body["plate"], "00B2-123.45")
        self.assertEqual(body["confidence"], 90.0)
        self.assertEqual(body["bbox"], {"x1": 20, "y1": 22, "x2": 220, "y2": 90})
        self.assertEqual([c["plate"] for c in body["candidates"]], ["00B2-123.45", "00A1-123.45"])
        self.assertEqual([c["detectorConfidence"] for c in body["candidates"]], [20.0, 99.0])

    def test_valid_numeric_array_and_explicit_supported_format(self):
        for raw, expected in (("00A-123.45", "00A-123.45"), ("00A1\n123.45", "00A1-123.45"),
                              ("00B 1234", "00B-1234"), ("00AB-123.45", "00AB-123.45")):
            with self.subTest(raw=raw):
                service.alpr.responses = [[detection(raw, np.array([.8, .9]))]]
                response = self.post(synthetic_image())
                self.assertEqual(response.status_code, 200)
                body = response.json()
                self.assertTrue(body["detected"])
                self.assertEqual(body["plate"], expected)
                self.assertEqual(body["confidence"], 85.0)

    def test_invalid_detector_geometry_cannot_offer_a_plate(self):
        missing = detection("00A112345", .95)
        missing.detection = None
        malformed = detection("00A112345", .95, box=(float("nan"), 18, 240, 95))
        for result in (missing, malformed):
            with self.subTest(result=result):
                service.alpr.responses = [[result]]
                response = self.post(synthetic_image())
                self.assertEqual(response.status_code, 200)
                body = response.json()
                self.assert_no_usable_ocr(body, bbox=False)
                self.assertIsNone(body["bbox"])
                self.assertEqual(body["candidates"], [])

    def test_invalid_detector_score_retains_geometry_but_no_plate(self):
        for confidence in (None, True, -1, float("nan"), 1.5, 10**400):
            with self.subTest(confidence=confidence):
                service.alpr.responses = [[detection("00A112345", .95, detector_confidence=confidence)]]
                response = self.post(synthetic_image())
                self.assertEqual(response.status_code, 200)
                body = response.json()
                self.assert_no_usable_ocr(body)
                self.assertEqual(body["candidates"][0]["detectorConfidence"], 0.0)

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

import assert from "node:assert/strict";
import test from "node:test";
import { parseGoogleMapsCoordinateInput as parse, buildGoogleMapsDirectionsUrl, hasCoordinates } from "./src/google-map-utils.ts";

const base = "https://www.google.com/maps";
const target = { lat: 20.9963, lng: 105.8592 };

test("place and encoded query coordinates override the camera", () => {
  assert.deepEqual(parse(base + "/place/Test/@21,106,14z/data=!3d20.9963!4d105.8592"), target);
  for (const key of ["q", "query", "destination"]) {
    assert.deepEqual(parse(base + "/@21,106,14z?" + key + "=20.9963%2C+105.8592"), target);
  }
  assert.deepEqual(parse("-90 180"), { lat: -90, lng: 180 });
});

test("reject empty, invalid, opaque, camera-only and conflicting input", () => {
  for (const value of ["", " , ", "-91,0", "0,181", "https://maps.app.goo.gl/test",
    base + "/@21,106,14z", base + "/@21,106,14z?query=99,20", base + "?q=1,2&query=3,4",
    base + "/dir/A/B/data=!3d1!4d2", base + "/place/A/data=!3d1!4d2!3d3!4d4"]) {
    assert.equal(parse(value), null, value);
  }
  assert.equal(hasCoordinates({ latitude: "", longitude: 1 }), false);
  assert.equal(hasCoordinates({ latitude: null, longitude: 1 }), false);
  assert.equal(hasCoordinates({ latitude: 0, longitude: 0 }), true);
});

test("each directions URL preserves its own exact destination", () => {
  for (const { lat, lng } of [target, { lat: 21.028511, lng: 105.829722 }]) {
    const url = buildGoogleMapsDirectionsUrl(lat, lng);
    assert.equal(url, base + "/dir/?api=1&destination=" + lat + "%2C" + lng);
    assert.deepEqual(parse(url), { lat, lng });
  }
});

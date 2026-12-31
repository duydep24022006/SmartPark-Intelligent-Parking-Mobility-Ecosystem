import assert from "node:assert/strict";
import test from "node:test";
import { normalizeLotSearch } from "../discovery.ts";

test("Vietnamese search is case- and accent-insensitive", () => {
  assert.equal(normalizeLotSearch("BÃI ĐỖ TỔNG HỢP"), "bai do tong hop");
  assert.equal(normalizeLotSearch("Văn phòng"), "van phong");
  assert.equal(normalizeLotSearch("Khu Đường thử 0099"), "khu duong thu 0099");
});

test("decomposed Vietnamese input and punctuation retain the same searchable content", () => {
  const value = "Bãi Đỗ A-12, 200 m²";
  assert.equal(normalizeLotSearch(value), normalizeLotSearch(value.normalize("NFD")));
  assert.equal(normalizeLotSearch(value), "bai do a-12, 200 m²");
  assert.equal(normalizeLotSearch("  ABC-123  "), "  abc-123  ");
  assert.equal(normalizeLotSearch(""), "");
});

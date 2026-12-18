import test from "node:test";
import assert from "node:assert/strict";
import { isUnpaginatedFullListing, missingProductAction } from "../src/catalog-publication.js";

const unpaginated = { complete: false, pages: 1, types: ["all"], pagination: [{ type: "all", fetched: 91, expectedTotal: null, complete: false, strategies: [] }] };
const H = 60 * 60 * 1000;
const now = "2026-12-20T00:00:00.000Z";

test("trusts a single unpaginated page below the page-size cap", () => {
  assert.equal(isUnpaginatedFullListing(unpaginated, { itemCount: 91, sameQueryScope: true }), true);
});

test("does not trust a listing that may be truncated at the cap", () => {
  assert.equal(isUnpaginatedFullListing(unpaginated, { itemCount: 100, sameQueryScope: true }), false);
  assert.equal(isUnpaginatedFullListing(unpaginated, { itemCount: 150, sameQueryScope: true }), false);
});

test("does not trust listings with pagination hints, several pages or a changed query scope", () => {
  assert.equal(isUnpaginatedFullListing({ ...unpaginated, pagination: [{ ...unpaginated.pagination[0], expectedTotal: 120 }] }, { itemCount: 91, sameQueryScope: true }), false);
  assert.equal(isUnpaginatedFullListing({ ...unpaginated, pagination: [{ ...unpaginated.pagination[0], strategies: ["cursor"] }] }, { itemCount: 91, sameQueryScope: true }), false);
  assert.equal(isUnpaginatedFullListing({ ...unpaginated, pages: 2 }, { itemCount: 91, sameQueryScope: true }), false);
  assert.equal(isUnpaginatedFullListing(unpaginated, { itemCount: 91, sameQueryScope: false }), false);
  assert.equal(isUnpaginatedFullListing({ ...unpaginated, complete: true }, { itemCount: 91, sameQueryScope: true }), false);
});

test("unpublishes a published SKU missing for at least the threshold", () => {
  const product = { sku: "TK50", published: true, lastSeenAt: new Date(Date.parse(now) - 73 * H).toISOString() };
  assert.equal(missingProductAction(product, { canRetireMissing: false, unpaginatedFullListing: true, now, missingForMs: 72 * H }), "unpublish");
});

test("keeps a SKU that disappeared only recently", () => {
  const product = { sku: "TK50", published: true, lastSeenAt: new Date(Date.parse(now) - 24 * H).toISOString() };
  assert.equal(missingProductAction(product, { canRetireMissing: false, unpaginatedFullListing: true, now, missingForMs: 72 * H }), "keep");
});

test("keeps everything when the listing is not trustworthy, and ignores unpublished SKUs", () => {
  const old = { sku: "TK50", published: true, lastSeenAt: "2026-09-01T00:00:00.000Z" };
  assert.equal(missingProductAction(old, { canRetireMissing: false, unpaginatedFullListing: false, now, missingForMs: 72 * H }), "keep");
  assert.equal(missingProductAction({ ...old, published: false }, { canRetireMissing: false, unpaginatedFullListing: true, now, missingForMs: 72 * H }), "keep");
  assert.equal(missingProductAction({ sku: "X", published: true }, { canRetireMissing: false, unpaginatedFullListing: true, now, missingForMs: 72 * H }), "keep");
});

test("a provably complete catalogue still retires missing SKUs", () => {
  assert.equal(missingProductAction({ sku: "A", published: false }, { canRetireMissing: true, unpaginatedFullListing: false, now, missingForMs: 72 * H }), "retire");
});

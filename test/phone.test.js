import test from "node:test";
import assert from "node:assert/strict";
import { normalizePhone, detectOperator } from "../src/provider.js";

test("accepts numbers typed after the fixed +62 prefix (no leading 0)", () => {
  assert.equal(normalizePhone("8131007191"), "08131007191");
  assert.equal(normalizePhone("813 1007 191"), "08131007191");
  assert.equal(detectOperator("8131007191"), "Telkomsel");
});

test("accepts common international and local formats", () => {
  for (const input of ["+62 813 1007 191", "+628131007191", "628131007191", "00628131007191", "08131007191", "0813-1007-191", "(0813) 1007 191"]) {
    assert.equal(normalizePhone(input), "08131007191", input);
  }
});

test("tolerates a redundant 0 after the country code", () => {
  assert.equal(normalizePhone("+62 0813 1007 191"), "08131007191");
  assert.equal(normalizePhone("6208131007191"), "08131007191");
});

test("strips non-breaking spaces and invisible marks from pasted contacts", () => {
  assert.equal(normalizePhone("\u202d+62\u00a0813\u00a01007\u00a0191\u202c"), "08131007191");
});

test("returns an empty string for empty input", () => {
  assert.equal(normalizePhone(""), "");
  assert.equal(normalizePhone(null), "");
});

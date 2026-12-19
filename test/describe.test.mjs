import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  cleanDescription,
  formatPrice,
  priceOf,
  truncate,
  withPrice,
} from "../src/lib/describe.mjs";
import { HERO_TOOLS } from "../src/lib/heroes.mjs";

describe("cleanDescription", () => {
  test("strips the x402 price tail and the repeated title prefix", () => {
    const d =
      "EVM transaction preflight and approval risk gate: Simulate EVM transactions and flag risky token approvals Price $0.01 per call (x402, USDC on Base, Solana, Polygon or Arbitrum).";
    assert.equal(
      cleanDescription(d, "EVM transaction preflight and approval risk gate"),
      "Simulate EVM transactions and flag risky token approvals.",
    );
  });

  test("removes duplicated price sentences, network lists and the generic disclaimer", () => {
    const d =
      "Safety Wallet TX Presign Guard: Pre-sign check for an EVM transaction. Returns a recommendation. Price $0.025 per call. USDC on Base, Solana, Polygon, Arbitrum. Informational data only. Not financial advice. Price $0.025 per call (x402, USDC on Base, Solana, Polygon or Arbitrum).";
    assert.equal(
      cleanDescription(d, "Safety Wallet TX Presign Guard"),
      "Pre-sign check for an EVM transaction. Returns a recommendation. Not financial advice.",
    );
  });

  test("keeps safety and advice warnings intact", () => {
    for (const warning of [
      "Not for life-safety decisions.",
      "Not medical advice.",
      "Not financial advice.",
      "Not legal advice.",
      "For entertainment and self-reflection only.",
    ]) {
      const d = `Forecast a thing. Informational data only. ${warning} Price $0.003 per call.`;
      assert.equal(cleanDescription(d), `Forecast a thing. ${warning}`, warning);
    }
    assert.equal(
      cleanDescription("Air quality now. Informational data only. Not for life-safety decisions."),
      "Air quality now. Not for life-safety decisions.",
    );
  });

  test("a repeated warning is kept once", () => {
    assert.equal(
      cleanDescription("Dose table. Not medical advice. Not medical advice."),
      "Dose table. Not medical advice.",
    );
  });

  test("truncation never cuts off a safety warning", () => {
    const d = "word ".repeat(120) + "Not for life-safety decisions.";
    const out = cleanDescription(d, undefined, 200);
    assert.ok(out.length <= 200, String(out.length));
    assert.ok(out.endsWith("... Not for life-safety decisions."), out);
  });

  test("handles 'Price is $X USDC on ...' and bare '$X per call.' forms", () => {
    assert.equal(
      cleanDescription(
        "Check an address against a list. Price is $0.004 USDC on Base, Solana, Polygon, Arbitrum.",
      ),
      "Check an address against a list.",
    );
    assert.equal(
      cleanDescription(
        "Read a pair price from the deepest pool. $0.005 per call. USDC on Base, Solana, Polygon, Arbitrum.",
      ),
      "Read a pair price from the deepest pool.",
    );
  });

  test("keeps content that only mentions prices in passing", () => {
    const d = "Detect added, removed or repriced plans on a pricing page.";
    assert.equal(cleanDescription(d), d);
  });

  test("keeps the title prefix when nothing follows it, and tolerates junk input", () => {
    assert.equal(cleanDescription("Only Title:", "Only Title"), "Only Title.");
    assert.equal(cleanDescription(undefined), "");
    assert.equal(cleanDescription(42), "");
  });

  test("replaces long dashes and bounds the length", () => {
    const [en, em] = [String.fromCharCode(0x2013), String.fromCharCode(0x2014)];
    const d = `A ${em} B ${en} C ` + "word ".repeat(200);
    const out = cleanDescription(d);
    assert.ok(!out.includes(en) && !out.includes(em));
    assert.ok(out.length <= 400);
    assert.ok(out.endsWith("..."));
  });
});

describe("prices", () => {
  test("formatPrice", () => {
    assert.equal(formatPrice(0.02), "$0.02");
    assert.equal(formatPrice(0.005), "$0.005");
    assert.equal(formatPrice(0.0025), "$0.0025");
    assert.equal(formatPrice(1), "$1.00");
    assert.equal(formatPrice(-1), null);
    assert.equal(formatPrice(Number.NaN), null);
    assert.equal(formatPrice("0.1"), null);
  });

  test("priceOf reads _meta and detects free tools", () => {
    assert.equal(priceOf({ _meta: { "agents-x402/priceUSD": 0.004 } }), 0.004);
    assert.equal(priceOf({ _meta: { "agents-x402/paymentRequired": false } }), 0);
    assert.equal(priceOf({ description: "Verify a thing. Free." }), 0);
    assert.equal(priceOf({ description: "No price here." }), null);
  });

  test("withPrice appends one compact price sentence", () => {
    assert.equal(withPrice("Do a thing.", 0.01), "Do a thing. $0.01 per call.");
    assert.equal(withPrice("Do a thing.", 0), "Do a thing. Free.");
    assert.equal(withPrice("Do a thing.", null), "Do a thing.");
  });

  test("truncate cuts on a word boundary", () => {
    assert.equal(truncate("short", 10), "short");
    assert.equal(truncate("alpha beta gamma delta", 15), "alpha beta...");
  });
});

describe("bundled hero copy", () => {
  test("curated descriptions are short, clean and carry no boilerplate", () => {
    for (const h of HERO_TOOLS) {
      assert.ok(h.description.length <= 320, h.name);
      assert.doesNotMatch(
        h.description,
        /\$\d|\bPrice\b|Informational data only|USDC on Base, Solana/,
        h.name,
      );
      assert.equal(cleanDescription(h.description), h.description, h.name);
      assert.ok(h.title && h.title.length <= 40, h.name);
      assert.equal(typeof h.priceUSD, "number", h.name);
      assert.equal(h.inputSchema.type, "object", h.name);
    }
  });
});

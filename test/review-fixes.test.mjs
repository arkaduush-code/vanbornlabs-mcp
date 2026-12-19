// Regression tests for the review fixes: credential scoping, error redaction, annotations,
// upstream handshake, batch rules, request validation, bounded search wait, safe logging
// and proxy handling of empty replies.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { batchingAllowed } from "../src/lib/protocol.mjs";
import { redact, redactDeep, safeUrlForLog, secretList } from "../src/lib/redact.mjs";
import {
  PAYMENT_REQUIRED,
  deadUrl,
  fakeSecret,
  fixtureTools,
  resultJson,
  startMcp,
  startMockRemote,
} from "./helpers/harness.mjs";

const EXTRA_TOOLS = [
  { name: "reflect_tool" },
  { name: "leak_error_tool" },
  { name: "empty_tool" },
  { name: "slow_tool" },
];

function withExtras() {
  return [...fixtureTools(), ...EXTRA_TOOLS];
}

function noCredentials(headers, label) {
  assert.equal(headers.authorization, undefined, label);
  assert.equal(headers["payment-signature"], undefined, label);
  assert.equal(headers["x-payment"], undefined, label);
}

describe("1 and 5: proxy attaches credentials only to tools/call", () => {
  test("initialize, notifications and tools/list carry no credentials", async () => {
    const remote = await startMockRemote();
    const key = fakeSecret("vblc_");
    const sig = fakeSecret("sig_");
    const mcp = startMcp({
      url: remote.url,
      argv: ["--proxy"],
      env: { VBL_CREDITS_KEY: key, VBL_PAYMENT_SIGNATURE: sig },
    });
    await mcp.request("initialize", { protocolVersion: "2025-06-18" });
    mcp.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    await mcp.request("tools/list");
    await mcp.request("ping");
    await mcp.call("dns_history_lookup", { domain: "example.com" });
    await mcp.close();
    await remote.close();
    for (const r of remote.requests) {
      if (r.body.method === "tools/call") {
        assert.equal(r.headers.authorization, "Bearer " + key);
        assert.equal(r.headers["payment-signature"], sig);
        assert.equal(r.headers["x-payment"], sig);
      } else {
        noCredentials(r.headers, r.body.method);
      }
    }
    assert.ok(remote.requests.some((r) => r.body.method === "tools/list"));
  });

  test("in a batch, only the tools/call message carries credentials", async () => {
    const remote = await startMockRemote();
    const key = fakeSecret("vblc_");
    const mcp = startMcp({ url: remote.url, argv: ["--proxy"], env: { VBL_CREDITS_KEY: key } });
    mcp.send([
      { jsonrpc: "2.0", id: "l1", method: "tools/list" },
      {
        jsonrpc: "2.0",
        id: "c1",
        method: "tools/call",
        params: { name: "doc_ocr", arguments: {} },
      },
    ]);
    await mcp.waitFor("c1");
    await mcp.close();
    await remote.close();
    const list = remote.requests.find((r) => r.body.method === "tools/list");
    noCredentials(list.headers, "tools/list in batch");
    assert.equal(remote.calls()[0].headers.authorization, "Bearer " + key);
  });

  test("proxy honors params._meta payment with the curated precedence", async () => {
    const remote = await startMockRemote();
    const envSig = fakeSecret("env_");
    const metaSig = fakeSecret("meta_");
    const mcp = startMcp({
      url: remote.url,
      argv: ["--proxy"],
      env: { VBL_PAYMENT_SIGNATURE: envSig },
    });
    await mcp.call("doc_ocr", {}, { _meta: { "x402/payment": metaSig } });
    let h = remote.calls().at(-1).headers;
    assert.equal(h["payment-signature"], metaSig, "_meta wins over env");
    assert.equal(h["x-payment"], metaSig);

    const payload = { x402Version: 2, payload: { signature: "0x01" } };
    await mcp.call("doc_ocr", {}, { _meta: { "x402/paymentSignature": payload } });
    h = remote.calls().at(-1).headers;
    assert.deepEqual(
      JSON.parse(Buffer.from(h["payment-signature"], "base64").toString("utf8")),
      payload,
    );

    await mcp.call("doc_ocr", {});
    assert.equal(remote.calls().at(-1).headers["payment-signature"], envSig, "env fallback");

    const before = remote.calls().length;
    const bad = await mcp.call("doc_ocr", {}, { _meta: { "x402/payment": "has space" } });
    assert.equal(bad.error.code, -32602);
    assert.equal(remote.calls().length, before, "invalid _meta payment is not forwarded");
    await mcp.close();
    await remote.close();
  });

  test("proxy without credentials sends a paid call unpaid and passes the 402 through", async () => {
    const remote = await startMockRemote();
    const mcp = startMcp({ url: remote.url, argv: ["--proxy"] });
    const r = await mcp.call("doc_ocr", {});
    await mcp.close();
    await remote.close();
    assert.deepEqual(r.result._meta["x402/error"], PAYMENT_REQUIRED);
    noCredentials(remote.calls()[0].headers, "unpaid");
  });
});

describe("2: remote error bodies and credentials never reach the client", () => {
  for (const mode of ["curated", "proxy"]) {
    test(`${mode}: HTTP 500 body is not copied, JSON-RPC error text is redacted`, async () => {
      const remote = await startMockRemote({ tools: withExtras() });
      const key = fakeSecret("vblc_");
      const sig = fakeSecret("sig_");
      const mcp = startMcp({
        url: remote.url,
        argv: mode === "proxy" ? ["--proxy"] : [],
        env: { VBL_CREDITS_KEY: key, VBL_PAYMENT_SIGNATURE: sig, VBL_DEBUG: "1" },
      });
      const call = (name) =>
        mode === "proxy" ? mcp.call(name, {}) : mcp.call("vbl_call_tool", { name });
      const reflected = await call("reflect_tool");
      const leaked = await call("leak_error_tool");
      await mcp.close();
      await remote.close();

      assert.equal(reflected.error.code, -32002);
      assert.equal(reflected.error.message, "Van Born Labs remote returned HTTP 500");
      assert.deepEqual(reflected.error.data, { status: 500 });

      assert.equal(leaked.error.code, -32000);
      assert.match(leaked.error.message, /\[redacted\]/);
      assert.equal(leaked.error.data.echoed, "[redacted]");

      const everything = mcp.lines.join("\n") + mcp.stderr();
      assert.ok(!everything.includes(key), "credit key leaked");
      assert.ok(!everything.includes(sig), "payment signature leaked");
      assert.ok(!everything.includes("echo auth"), "raw remote body leaked");
    });
  }

  test("redact helpers mask every configured value, including the bare bearer token", () => {
    const tok = fakeSecret("tok_");
    const sig = fakeSecret("sig_");
    const secrets = secretList("Bearer " + tok, sig, "", "ab");
    assert.ok(secrets.includes(tok));
    assert.ok(!secrets.includes("ab"), "very short values are not treated as secrets");
    assert.equal(redact(`x ${tok} y ${sig}`, secrets), "x [redacted] y [redacted]");
    const deep = redactDeep({ a: [tok], b: { c: "ok" }, ["__proto__"]: sig }, secrets);
    assert.deepEqual(deep.a, ["[redacted]"]);
    assert.equal(deep.b.c, "ok");
    assert.equal(Object.getPrototypeOf(deep), Object.prototype, "no prototype pollution");
    assert.equal(Object.getOwnPropertyDescriptor(deep, "__proto__").value, "[redacted]");
    assert.equal(redact("nothing here", []), "nothing here");
  });
});

describe("3: vbl_call_tool annotations", () => {
  test("makes no destructive or idempotent promise and is not read-only", async () => {
    const mcp = startMcp({ url: await deadUrl() });
    const list = await mcp.request("tools/list");
    await mcp.close();
    const t = list.result.tools.find((x) => x.name === "vbl_call_tool");
    assert.equal(t.annotations.readOnlyHint, false);
    assert.equal("destructiveHint" in t.annotations, false);
    assert.equal("idempotentHint" in t.annotations, false);
    assert.equal(t.annotations.openWorldHint, true);
  });
});

describe("6: lazy initialize handshake with the remote", () => {
  test("runs once, before the first forwarded request, then sends MCP-Protocol-Version", async () => {
    const remote = await startMockRemote();
    const key = fakeSecret("vblc_");
    const mcp = startMcp({ url: remote.url, env: { VBL_CREDITS_KEY: key } });
    await mcp.request("initialize", { protocolVersion: "2025-11-25" });
    await Promise.all([
      mcp.request("tools/list"),
      mcp.call("doc_ocr", {}),
      mcp.call("token_deep_scan", { address: "a" }),
    ]);
    await mcp.close();
    await remote.close();
    const inits = remote.requests.filter((r) => r.body.method === "initialize");
    assert.equal(inits.length, 1, "exactly one upstream initialize");
    assert.equal(remote.requests[0].body.method, "initialize", "handshake goes first");
    assert.equal(inits[0].body.params.protocolVersion, "2025-11-25");
    assert.equal(inits[0].body.params.clientInfo.name, "vanbornlabs-mcp");
    noCredentials(inits[0].headers, "initialize");
    const later = remote.requests.filter((r) => r.body.method !== "initialize");
    assert.ok(later.length >= 3);
    for (const r of later) {
      assert.equal(r.headers["mcp-protocol-version"], "2025-06-18", r.body.method);
    }
  });

  test("a failed handshake does not block calls (the remote is stateless)", async () => {
    const remote = await startMockRemote({ initFails: true });
    const mcp = startMcp({ url: remote.url, env: { VBL_CREDITS_KEY: fakeSecret("vblc_") } });
    const r = await mcp.call("doc_ocr", { url: "u" });
    const r2 = await mcp.call("doc_ocr", { url: "v" });
    await mcp.close();
    await remote.close();
    assert.equal(resultJson(r).ok, true);
    assert.equal(resultJson(r2).ok, true);
    for (const c of remote.calls()) assert.equal(c.headers["mcp-protocol-version"], undefined);
    const inits = remote.requests.filter((x) => x.body.method === "initialize");
    assert.equal(inits.length, 1, "failure is cached; not retried on every call");
  });

  test("local initialize answers at once even when the remote is down", async () => {
    const mcp = startMcp({ url: await deadUrl() });
    const t0 = Date.now();
    const r = await mcp.request("initialize", { protocolVersion: "2025-06-18" });
    assert.ok(Date.now() - t0 < 500);
    assert.equal(r.result.protocolVersion, "2025-06-18");
    await mcp.close();
  });
});

describe("7: JSON-RPC batches by protocol version", () => {
  test("batchingAllowed", () => {
    assert.equal(batchingAllowed(undefined), true);
    assert.equal(batchingAllowed("2024-11-05"), true);
    assert.equal(batchingAllowed("2025-03-26"), true);
    assert.equal(batchingAllowed("2025-06-18"), false);
    assert.equal(batchingAllowed("2025-11-25"), false);
  });

  for (const v of ["2025-06-18", "2025-11-25"]) {
    test(`batches are rejected with -32600 after negotiating ${v}`, async () => {
      const mcp = startMcp({ url: await deadUrl() });
      await mcp.request("initialize", { protocolVersion: v });
      mcp.send([{ jsonrpc: "2.0", id: "x1", method: "ping" }]);
      await mcp.request("ping", undefined, "after");
      await mcp.close();
      const msgs = mcp.lines.map((l) => JSON.parse(l));
      const rejected = msgs.find((m) => !Array.isArray(m) && m.id === null);
      assert.equal(rejected.error.code, -32600);
      assert.match(rejected.error.message, new RegExp(v));
      assert.ok(!msgs.some((m) => Array.isArray(m) || m.id === "x1"), "batch not executed");
    });
  }

  test("batches still work on 2024-11-05", async () => {
    const mcp = startMcp({ url: await deadUrl() });
    await mcp.request("initialize", { protocolVersion: "2024-11-05" });
    mcp.send([{ jsonrpc: "2.0", id: "y1", method: "ping" }]);
    const r = await mcp.waitFor("y1");
    await mcp.close();
    assert.deepEqual(r.result, {});
  });

  test("proxy mode rejects batches once the remote negotiated 2025-06-18", async () => {
    const remote = await startMockRemote();
    const mcp = startMcp({ url: remote.url, argv: ["--proxy"] });
    await mcp.request("initialize", { protocolVersion: "2025-06-18" });
    const before = remote.requests.length;
    mcp.send([{ jsonrpc: "2.0", id: "z1", method: "tools/list" }]);
    await mcp.request("ping", undefined, "after");
    await mcp.close();
    await remote.close();
    const rejected = JSON.parse(mcp.lines.at(-2));
    assert.equal(rejected.error.code, -32600);
    assert.equal(remote.requests.length, before + 1, "only the ping was forwarded");
  });
});

describe("8: request validation", () => {
  test("bad envelopes get -32600, bad params get -32602", async () => {
    const mcp = startMcp({ url: await deadUrl() });
    const cases = [
      [{ id: "e1", method: "ping" }, -32600],
      [{ jsonrpc: "2.0", id: "e2" }, -32600],
      [{ jsonrpc: "2.0", id: "e3", method: "ping", params: [1, 2] }, -32602],
      [{ jsonrpc: "2.0", id: "e4", method: "ping", params: null }, -32602],
      [{ jsonrpc: "2.0", id: "e5", method: "initialize", params: {} }, -32602],
      [{ jsonrpc: "2.0", id: "e6", method: "initialize" }, -32602],
      [{ jsonrpc: "2.0", id: "e7", method: "initialize", params: { protocolVersion: 5 } }, -32602],
      [{ jsonrpc: "2.0", id: "e8", method: "tools/call", params: { name: 42 } }, -32602],
      [{ jsonrpc: "2.0", id: "e9", method: "tools/call", params: {} }, -32602],
      [{ jsonrpc: "2.0", id: "e10", method: "tools/list", params: "x" }, -32602],
    ];
    for (const [msg, code] of cases) {
      const p = mcp.waitFor(msg.id);
      mcp.send(msg);
      const r = await p;
      assert.equal(r.error && r.error.code, code, JSON.stringify(msg));
    }
    mcp.send("5");
    await mcp.request("ping", undefined, "after");
    assert.equal(JSON.parse(mcp.lines.at(-2)).error.code, -32600);
    // A valid initialize still works after the rejected ones.
    const ok = await mcp.request("initialize", { protocolVersion: "2025-06-18" });
    assert.equal(ok.result.protocolVersion, "2025-06-18");
    await mcp.close();
  });
});

describe("9: cold vbl_search_tools during an outage", () => {
  test("waits at most the bounded time, then searches the bundled catalog", async () => {
    const slow = await startMockRemote({ listDelayMs: 2000 });
    const mcp = startMcp({ url: slow.url, listWaitMs: 200 });
    const t0 = Date.now();
    const r = await mcp.call("vbl_search_tools", { query: "token scan" });
    const ms = Date.now() - t0;
    await mcp.close();
    await slow.close();
    assert.ok(ms < 1500, `took ${ms} ms`);
    const out = resultJson(r);
    assert.equal(out.catalog, "bundled");
    assert.match(out.note, /not available right now/);
    assert.equal(out.results[0].name, "token_deep_scan");
  });

  test("with the remote down it answers from the bundled catalog", async () => {
    const mcp = startMcp({ url: await deadUrl() });
    const out = resultJson(await mcp.call("vbl_search_tools", { query: "ocr" }));
    await mcp.close();
    assert.equal(out.catalog, "bundled");
    assert.ok(out.results.some((x) => x.name === "doc_ocr"));
  });
});

describe("10: logs never show the endpoint query string or userinfo", () => {
  test("safeUrlForLog keeps only origin and path", () => {
    assert.equal(
      safeUrlForLog("https://user:pw@example.com:8443/mcp?token=abc#frag"),
      "https://example.com:8443/mcp",
    );
    assert.equal(safeUrlForLog("not a url"), "(invalid URL)");
  });

  test("debug logs and transport errors omit the query string", async () => {
    const token = fakeSecret("qs_");
    const base = await deadUrl();
    for (const argv of [[], ["--proxy"]]) {
      const mcp = startMcp({ url: `${base}?token=${token}`, argv, env: { VBL_DEBUG: "1" } });
      const r = await mcp.call("token_deep_scan", { address: "a" });
      await mcp.close();
      assert.equal(r.error.code, -32003);
      const all = mcp.stderr() + mcp.lines.join("\n");
      assert.ok(!all.includes(token), "query token leaked");
      assert.ok(mcp.stderr().includes(base), "origin and path are logged");
    }
  });
});

describe("11: proxy and bodiless replies", () => {
  test("202 with no body for a request with an id returns -32003", async () => {
    const remote = await startMockRemote({ tools: withExtras() });
    const mcp = startMcp({ url: remote.url, argv: ["--proxy"] });
    const r = await mcp.call("empty_tool", {});
    const before = mcp.lines.length;
    mcp.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    await mcp.request("ping", undefined, "after");
    await mcp.close();
    await remote.close();
    assert.equal(r.error.code, -32003);
    assert.match(r.error.message, /no JSON-RPC response/);
    assert.deepEqual(r.error.data, { status: 202 });
    assert.equal(mcp.lines.length, before + 1, "notification still gets no reply");
  });
});

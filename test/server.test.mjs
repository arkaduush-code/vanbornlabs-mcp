import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { paymentFromMeta } from "../src/lib/server.mjs";
import {
  PAYMENT_REQUIRED,
  deadUrl,
  fakeSecret,
  fixtureTools,
  resultJson,
  startMcp,
  startMockRemote,
} from "./helpers/harness.mjs";

function assertPureStdout(lines) {
  for (const line of lines) {
    const msg = JSON.parse(line); // throws on any non-JSON output
    for (const m of Array.isArray(msg) ? msg : [msg]) {
      assert.equal(m.jsonrpc, "2.0", line);
      assert.ok("result" in m || "error" in m, line);
    }
  }
}

describe("initialize, ping and unknown methods", () => {
  let mcp;
  before(async () => {
    mcp = startMcp({ url: await deadUrl() });
  });
  after(() => mcp.close());

  test("initialize echoes a supported protocol version and explains the server", async () => {
    for (const v of ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]) {
      const r = await mcp.request("initialize", {
        protocolVersion: v,
        capabilities: {},
        clientInfo: { name: "t", version: "1" },
      });
      assert.equal(r.result.protocolVersion, v);
    }
    const r = await mcp.request("initialize", { protocolVersion: "1999-01-01" });
    assert.equal(r.result.protocolVersion, "2025-11-25");
    assert.deepEqual(r.result.capabilities, { tools: { listChanged: false } });
    assert.equal(r.result.serverInfo.name, "vanbornlabs");
    assert.equal(r.result.serverInfo.version, "1.1.0");
    const ins = r.result.instructions;
    for (const s of [
      "core",
      "vbl_search_tools",
      "vbl_call_tool",
      "x402 USDC",
      "vblc_",
      "Fair Billing: failed 5xx calls are not charged",
      "https://vanbornlabs.com/trust/",
    ]) {
      assert.ok(ins.includes(s), s);
    }
  });

  test("ping returns an empty result; unknown methods return -32601", async () => {
    assert.deepEqual((await mcp.request("ping")).result, {});
    const r = await mcp.request("resources/list");
    assert.equal(r.error.code, -32601);
  });

  test("notifications get no response; parse errors and invalid requests do", async () => {
    const before = mcp.lines.length;
    mcp.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    mcp.send("{not json");
    mcp.send({ jsonrpc: "1.0", id: 7, method: "ping" });
    await mcp.request("ping", undefined, "after");
    const fresh = mcp.lines.slice(before).map((l) => JSON.parse(l));
    assert.equal(fresh.length, 3);
    assert.equal(fresh[0].error.code, -32700);
    assert.equal(fresh[1].error.code, -32600);
    assert.equal(fresh[1].id, 7);
    assert.equal(fresh[2].id, "after");
  });

  test("JSON-RPC batches are answered as an array on 2025-03-26 (batching still allowed)", async () => {
    const init = await mcp.request("initialize", { protocolVersion: "2025-03-26" });
    assert.equal(init.result.protocolVersion, "2025-03-26");
    mcp.send([
      { jsonrpc: "2.0", id: "b1", method: "ping" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: "b2", method: "nope" },
    ]);
    await mcp.waitFor("b2");
    const last = JSON.parse(mcp.lines.at(-1));
    assert.ok(Array.isArray(last));
    assert.deepEqual(
      last.map((m) => m.id),
      ["b1", "b2"],
    );
    mcp.send([]);
    await mcp.request("ping", undefined, "after-empty");
    assert.equal(JSON.parse(mcp.lines.at(-2)).error.code, -32600);
  });
});

describe("tools/list with the remote reachable", () => {
  let remote;
  let mcp;
  before(async () => {
    remote = await startMockRemote();
    mcp = startMcp({
      url: remote.url,
      env: { VBL_CREDITS_KEY: fakeSecret("vblc_"), VBL_PAYMENT_SIGNATURE: fakeSecret("sig_") },
    });
  });
  after(async () => {
    await mcp.close();
    await remote.close();
  });

  test("uses live inputSchema, annotations and price with curated copy", async () => {
    const r = await mcp.request("tools/list");
    const tools = r.result.tools;
    const scan = tools.find((t) => t.name === "token_deep_scan");
    assert.deepEqual(scan.inputSchema.required, ["live_param"], "live schema used");
    assert.equal(scan.annotations.title, "Token Deep Scan");
    assert.equal(scan.annotations.readOnlyHint, true);
    assert.equal(scan._meta["agents-x402/priceUSD"], 0.02);
    assert.match(scan.description, /^Deep risk scan of a Solana or Base token/);
    assert.match(scan.description, / \$0\.02 per call\.$/);
    assert.doesNotMatch(scan.description, /Informational|x402, USDC/);
    // Tools missing from the live catalog keep their bundled definition.
    const extract = tools.find((t) => t.name === "se_web_extract");
    assert.deepEqual(extract.inputSchema.required, ["url", "fields"]);
    // The free receipt tool uses the live schema.
    const rcpt = tools.find((t) => t.name === "vbl_receipt_verify");
    assert.equal(rcpt.inputSchema.properties.receipt.maxLength, 9000);
  });

  test("catalog requests carry no payment or credit headers", () => {
    const lists = remote.requests.filter((r) => r.body.method === "tools/list");
    assert.ok(lists.length >= 1);
    for (const l of lists) {
      assert.equal(l.headers.authorization, undefined);
      assert.equal(l.headers["payment-signature"], undefined);
      assert.equal(l.headers["x-payment"], undefined);
    }
  });
});

describe("tools/call forwarding and payment", () => {
  let remote;
  before(async () => {
    remote = await startMockRemote({ slowMs: 400 });
  });
  after(() => remote.close());

  test("payment-required result passes through unchanged", async () => {
    const mcp = startMcp({ url: remote.url });
    const r = await mcp.call("token_deep_scan", { address: "So1" });
    await mcp.close();
    assert.equal(r.result.isError, true);
    assert.deepEqual(r.result._meta["x402/error"], PAYMENT_REQUIRED);
    const sent = remote.calls().at(-1);
    assert.deepEqual(sent.body.params, { name: "token_deep_scan", arguments: { address: "So1" } });
    assert.equal(sent.headers.authorization, undefined);
  });

  test("VBL_CREDITS_KEY is forwarded as Authorization: Bearer", async () => {
    const key = fakeSecret("vblc_");
    const mcp = startMcp({ url: remote.url, env: { VBL_CREDITS_KEY: key } });
    const r = await mcp.call("doc_ocr", { url: "https://example.com/a.png" });
    await mcp.close();
    assert.equal(r.result.isError, undefined);
    assert.deepEqual(resultJson(r), {
      ok: true,
      tool: "doc_ocr",
      args: { url: "https://example.com/a.png" },
    });
    assert.equal(r.result._meta["x402/receipt"], "rcpt.fixture");
    assert.equal(remote.calls().at(-1).headers.authorization, "Bearer " + key);
  });

  test("VBL_API_KEY alias works", async () => {
    const key = fakeSecret("vblc_");
    const mcp = startMcp({ url: remote.url, env: { VBL_API_KEY: key } });
    await mcp.call("doc_ocr", {});
    await mcp.close();
    assert.equal(remote.calls().at(-1).headers.authorization, "Bearer " + key);
  });

  test("VBL_PAYMENT_SIGNATURE and X_PAYMENT go out as payment-signature and x-payment", async () => {
    const sig = fakeSecret("sig_");
    for (const env of [{ VBL_PAYMENT_SIGNATURE: sig }, { X_PAYMENT: sig }]) {
      const mcp = startMcp({ url: remote.url, env });
      await mcp.call("se_web_render", { url: "https://example.com" });
      await mcp.close();
      const h = remote.calls().at(-1).headers;
      assert.equal(h["payment-signature"], sig);
      assert.equal(h["x-payment"], sig);
    }
  });

  test("payment in params._meta is forwarded as headers, string or object", async () => {
    const mcp = startMcp({ url: remote.url, env: { VBL_PAYMENT_SIGNATURE: "env.sig" } });
    await mcp.call("doc_ocr", {}, { _meta: { "x402/payment": "meta.sig" } });
    let sent = remote.calls().at(-1);
    assert.equal(sent.headers["payment-signature"], "meta.sig", "_meta wins over env");
    assert.equal(sent.headers["x-payment"], "meta.sig");
    assert.deepEqual(sent.body.params._meta, { "x402/payment": "meta.sig" }, "_meta forwarded too");

    const payload = { x402Version: 2, payload: { signature: "0x01" } };
    await mcp.call("doc_ocr", {}, { _meta: { "x402/paymentSignature": payload } });
    sent = remote.calls().at(-1);
    const decoded = JSON.parse(
      Buffer.from(sent.headers["payment-signature"], "base64").toString("utf8"),
    );
    assert.deepEqual(decoded, payload);

    const bad = await mcp.call("doc_ocr", {}, { _meta: { "x402/payment": "has space\n" } });
    assert.equal(bad.error.code, -32602);
    await mcp.close();
  });

  test("paymentFromMeta ignores unrelated meta", () => {
    assert.equal(paymentFromMeta({ progressToken: 1 }), undefined);
    assert.equal(paymentFromMeta(undefined), undefined);
  });

  test("vbl_call_tool forwards any catalog tool by name", async () => {
    const mcp = startMcp({ url: remote.url, env: { VBL_CREDITS_KEY: fakeSecret("vblc_") } });
    const r = await mcp.call("vbl_call_tool", {
      name: "dns_history_lookup",
      arguments: { domain: "example.com" },
    });
    assert.deepEqual(resultJson(r), {
      ok: true,
      tool: "dns_history_lookup",
      args: { domain: "example.com" },
    });
    assert.deepEqual(remote.calls().at(-1).body.params, {
      name: "dns_history_lookup",
      arguments: { domain: "example.com" },
    });

    const unpaid = startMcp({ url: remote.url });
    const p = await unpaid.call("vbl_call_tool", { name: "dns_history_lookup" });
    await unpaid.close();
    assert.deepEqual(
      p.result._meta["x402/error"],
      PAYMENT_REQUIRED,
      "payment-required passthrough via vbl_call_tool",
    );

    const callsBefore = remote.calls().length;
    for (const name of ["vbl_call_tool", "vbl_search_tools"]) {
      const rec = await mcp.call("vbl_call_tool", { name, arguments: {} });
      assert.equal(rec.result.isError, true);
      assert.match(rec.result.content[0].text, /cannot call/);
    }
    const missing = await mcp.call("vbl_call_tool", { name: "no_such_tool" });
    assert.equal(missing.result.isError, true);
    assert.match(missing.result.content[0].text, /vbl_search_tools/);
    for (const args of [
      {},
      { name: "bad name!" },
      { name: "doc_ocr", arguments: [1] },
      { name: "doc_ocr", other: 1 },
    ]) {
      const r2 = await mcp.call("vbl_call_tool", args);
      assert.equal(r2.result.isError, true, JSON.stringify(args));
    }
    assert.equal(remote.calls().length, callsBefore, "refused calls never reach the remote");
    await mcp.close();
  });

  test("unknown direct tool name returns isError with a search hint", async () => {
    const mcp = startMcp({ url: remote.url });
    const r = await mcp.call("dns_history_lookup", {});
    const bad = await mcp.request("tools/call", { name: "doc_ocr", arguments: "nope" });
    await mcp.close();
    assert.equal(r.result.isError, true);
    assert.match(r.result.content[0].text, /vbl_search_tools/);
    assert.equal(bad.error.code, -32602);
  });

  test("hero tools outside the loaded toolsets are still callable by name", async () => {
    const mcp = startMcp({ url: remote.url, argv: ["--toolsets", "docs"] });
    const r = await mcp.call("token_deep_scan", { address: "a" });
    await mcp.close();
    assert.deepEqual(r.result._meta["x402/error"], PAYMENT_REQUIRED);
  });

  test("remote JSON-RPC errors and HTTP 500s become clean JSON-RPC errors", async () => {
    const mcp = startMcp({ url: remote.url });
    const e1 = await mcp.call("vbl_call_tool", { name: "rpc_error_tool" });
    const e2 = await mcp.call("vbl_call_tool", { name: "boom_tool" });
    await mcp.close();
    // Not in the fixture catalog, so refused locally:
    assert.equal(e1.result.isError, true);
    assert.equal(e2.result.isError, true);

    const open = await startMockRemote({
      tools: [...fixtureTools(), { name: "rpc_error_tool" }, { name: "boom_tool" }],
    });
    const m2 = startMcp({ url: open.url });
    const r1 = await m2.call("vbl_call_tool", { name: "rpc_error_tool" });
    const r2 = await m2.call("vbl_call_tool", { name: "boom_tool" });
    await m2.close();
    await open.close();
    assert.deepEqual(r1.error, {
      code: -32602,
      message: "Invalid arguments",
      data: { field: "x" },
    });
    assert.equal(r2.error.code, -32002);
    assert.match(r2.error.message, /HTTP 500/);
  });

  test("concurrent requests are not serialized behind a slow call", async () => {
    const slowRemote = await startMockRemote({
      tools: [...fixtureTools(), { name: "slow_tool" }],
      slowMs: 600,
    });
    const mcp = startMcp({ url: slowRemote.url });
    await mcp.call("vbl_search_tools", { query: "warm" }); // load catalog first
    const order = [];
    const slow = mcp
      .call("vbl_call_tool", { name: "slow_tool" })
      .then((r) => order.push("slow") && r);
    const fast = mcp.request("ping").then((r) => order.push("ping") && r);
    await Promise.all([slow, fast]);
    await mcp.close();
    await slowRemote.close();
    assert.deepEqual(order, ["ping", "slow"]);
  });

  test("notifications/cancelled aborts the request and suppresses its response", async () => {
    const slowRemote = await startMockRemote({
      tools: [...fixtureTools(), { name: "slow_tool" }],
      slowMs: 800,
    });
    const mcp = startMcp({ url: slowRemote.url });
    await mcp.call("vbl_search_tools", { query: "warm" });
    mcp.send({
      jsonrpc: "2.0",
      id: "to-cancel",
      method: "tools/call",
      params: { name: "vbl_call_tool", arguments: { name: "slow_tool" } },
    });
    await new Promise((r) => setTimeout(r, 100));
    mcp.send({
      jsonrpc: "2.0",
      method: "notifications/cancelled",
      params: { requestId: "to-cancel" },
    });
    await new Promise((r) => setTimeout(r, 100));
    await mcp.request("ping");
    await mcp.close();
    await slowRemote.close();
    const ids = mcp.lines.map((l) => JSON.parse(l).id);
    assert.ok(!ids.includes("to-cancel"));
  });

  test("remote timeout yields a clean JSON-RPC error", async () => {
    const slowRemote = await startMockRemote({
      tools: [...fixtureTools(), { name: "slow_tool" }],
      slowMs: 1500,
    });
    const mcp = startMcp({ url: slowRemote.url, env: { VBL_TIMEOUT_MS: "300" } });
    const r = await mcp.call("vbl_call_tool", { name: "slow_tool" });
    await mcp.close();
    await slowRemote.close();
    assert.equal(r.error.code, -32001);
    assert.match(r.error.message, /did not answer within/);
  });

  test("SSE responses from the remote are parsed", async () => {
    const sse = await startMockRemote({ mode: "sse" });
    const mcp = startMcp({ url: sse.url, env: { VBL_CREDITS_KEY: fakeSecret("vblc_") } });
    const r = await mcp.call("doc_ocr", { url: "u" });
    await mcp.close();
    await sse.close();
    assert.equal(resultJson(r).ok, true);
  });
});

describe("remote down", () => {
  test("tools/list falls back to bundled definitions; tools/call returns a clean error", async () => {
    const mcp = startMcp({ url: await deadUrl() });
    const init = await mcp.request("initialize", { protocolVersion: "2025-06-18" });
    assert.ok(init.result.instructions);
    const list = await mcp.request("tools/list");
    const scan = list.result.tools.find((t) => t.name === "token_deep_scan");
    assert.deepEqual(scan.inputSchema.required, ["address"]);
    assert.equal(scan._meta["agents-x402/priceUSD"], 0.02);
    assert.match(scan.description, /\$0\.02 per call\.$/);
    const call = await mcp.call("token_deep_scan", { address: "a" });
    assert.equal(call.error.code, -32003);
    assert.match(call.error.message, /Could not reach the Van Born Labs remote/);
    const viaMeta = await mcp.call("vbl_call_tool", { name: "anything_goes" });
    assert.equal(viaMeta.error.code, -32003, "forwarded when the catalog is unavailable");
    await mcp.close();
    assertPureStdout(mcp.lines);
  });

  test("tools/list does not hang on a slow catalog", async () => {
    const slow = await startMockRemote({ listDelayMs: 1500 });
    const mcp = startMcp({ url: slow.url, listWaitMs: 200 });
    const t0 = Date.now();
    const list = await mcp.request("tools/list");
    assert.ok(Date.now() - t0 < 1200);
    assert.deepEqual(
      list.result.tools.find((t) => t.name === "token_deep_scan").inputSchema.required,
      ["address"],
    );
    await mcp.close();
    await slow.close();
  });
});

describe("stdout purity", () => {
  test("only JSON-RPC responses reach stdout, logs go to stderr", async () => {
    const remote = await startMockRemote();
    const mcp = startMcp({
      url: remote.url,
      env: { VBL_DEBUG: "1", VBL_CREDITS_KEY: "bad key with spaces" },
    });
    await mcp.request("initialize", { protocolVersion: "2025-06-18" });
    mcp.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    await mcp.request("tools/list");
    await mcp.call("vbl_search_tools", { query: "dns" });
    await mcp.call("token_deep_scan", { address: "a" });
    mcp.send("garbage");
    await mcp.request("ping");
    const code = await mcp.close();
    await remote.close();
    assert.equal(code, 0);
    assert.ok(mcp.lines.length >= 6);
    assertPureStdout(mcp.lines);
    assert.match(mcp.stderr(), /\[vanbornlabs-mcp\] /);
    assert.match(mcp.stderr(), /ignoring VBL_CREDITS_KEY/);
    assert.doesNotMatch(mcp.stderr(), /bad key with spaces/, "secrets are never logged");
  });
});

describe("--proxy passthrough", () => {
  test("forwards messages unchanged and returns the full remote list", async () => {
    const remote = await startMockRemote();
    const key = fakeSecret("vblc_");
    for (const opts of [{ argv: ["--proxy"] }, { env: { VBL_PROXY: "1" } }]) {
      const mcp = startMcp({
        url: remote.url,
        ...opts,
        env: { ...(opts.env || {}), VBL_CREDITS_KEY: key },
      });
      const init = await mcp.request("initialize", { protocolVersion: "2025-06-18" });
      assert.equal(init.result.serverInfo.version, "1.7.0", "remote initialize passed through");
      mcp.send({ jsonrpc: "2.0", method: "notifications/initialized" });
      const list = await mcp.request("tools/list");
      assert.equal(list.result.tools.length, fixtureTools().length);
      const call = await mcp.call("dns_history_lookup", { domain: "example.com" });
      assert.equal(resultJson(call).tool, "dns_history_lookup");
      await mcp.close();
      assertPureStdout(mcp.lines);
      const last = remote.calls().at(-1);
      assert.equal(last.headers.authorization, "Bearer " + key);
      assert.ok(remote.requests.some((r) => r.body.method === "notifications/initialized"));
    }
    const down = startMcp({ url: await deadUrl(), argv: ["--proxy"] });
    const r = await down.request("ping");
    await down.close();
    assert.equal(r.error.code, -32003);
    await remote.close();
  });
});

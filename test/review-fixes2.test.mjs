// Regression tests for the second review fixes: proxy forwards only valid JSON-RPC, endpoint
// query values are redacted, https is required off loopback, the upstream handshake only
// succeeds on a valid result and is sequenced, batches with a modern initialize are refused,
// malformed proxy tools/call never reaches upstream, and bad percent-encoding cannot crash.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { batchInitializeVersion } from "../src/lib/cli.mjs";
import { endpointSecrets } from "../src/lib/redact.mjs";
import { RemoteClient } from "../src/lib/remote.mjs";
import {
  deadUrl,
  fakeSecret,
  fixtureTools,
  resultJson,
  runCli,
  startMcp,
  startMockRemote,
} from "./helpers/harness.mjs";

const EXTRA_TOOLS = [
  { name: "junk_json_tool" },
  { name: "noisy_tool" },
  { name: "leak_query_tool" },
  { name: "leak_error_tool" },
];

function withExtras() {
  return [...fixtureTools(), ...EXTRA_TOOLS];
}

function parsedLines(mcp) {
  return mcp.lines.map((l) => JSON.parse(l));
}

describe("fix 1: proxy forwards only valid JSON-RPC from the remote", () => {
  test("a non JSON-RPC HTTP 500 JSON body is never emitted", async () => {
    const remote = await startMockRemote({ tools: withExtras() });
    const key = fakeSecret("vblc_");
    const mcp = startMcp({ url: remote.url, argv: ["--proxy"], env: { VBL_CREDITS_KEY: key } });
    const r = await mcp.call("junk_json_tool", {});
    await mcp.close();
    await remote.close();
    assert.equal(r.error.code, -32002);
    assert.equal(r.error.message, "Van Born Labs remote returned HTTP 500");
    assert.deepEqual(r.error.data, { status: 500 });
    assert.equal(mcp.lines.length, 1, "only the generic error was written");
    assert.ok(!mcp.lines.join("\n").includes(key), "credit key leaked");
    assert.ok(!mcp.lines.join("\n").includes("auth="), "remote body leaked");
  });

  test("replies to other ids are dropped, notifications are redacted, the reply is kept", async () => {
    const remote = await startMockRemote({ tools: withExtras() });
    const key = fakeSecret("vblc_");
    const mcp = startMcp({ url: remote.url, argv: ["--proxy"], env: { VBL_CREDITS_KEY: key } });
    const r = await mcp.call("noisy_tool", {});
    await mcp.close();
    await remote.close();
    assert.equal(r.result.content[0].text, "noisy done");
    const msgs = parsedLines(mcp);
    assert.ok(!msgs.some((m) => m.id === "someone_else"), "reply to another id was emitted");
    const note = msgs.find((m) => m.method === "notifications/message");
    assert.ok(note, "server notification is forwarded");
    assert.equal(note.params.echo, "auth=[redacted]");
    assert.equal(msgs.length, 2);
    assert.ok(!mcp.lines.join("\n").includes(key), "credit key leaked");
  });

  test("a JSON-RPC error reply is still redacted", async () => {
    const remote = await startMockRemote({ tools: withExtras() });
    const sig = fakeSecret("sig_");
    const mcp = startMcp({
      url: remote.url,
      argv: ["--proxy"],
      env: { VBL_PAYMENT_SIGNATURE: sig },
    });
    const r = await mcp.call("leak_error_tool", {});
    await mcp.close();
    await remote.close();
    assert.equal(r.error.code, -32000);
    assert.equal(r.error.data.echoed, "[redacted]");
    assert.ok(!mcp.lines.join("\n").includes(sig));
  });
});

describe("fix 2: endpoint query values are redacted from JSON-RPC errors", () => {
  test("endpointSecrets collects raw and decoded query values and the password", () => {
    const tok = fakeSecret("qs_");
    const pw = fakeSecret("pw_");
    const s = endpointSecrets(`https://u:${pw}@example.com/mcp?token=${tok}%2Fz&mode=abcd+efgh`);
    assert.ok(s.includes(`${tok}%2Fz`), "raw value");
    assert.ok(s.includes(`${tok}/z`), "decoded value");
    assert.ok(s.includes("abcd efgh"), "plus decoded as space");
    assert.ok(s.includes(pw), "password");
    assert.deepEqual(endpointSecrets("not a url"), []);
  });

  for (const mode of ["curated", "proxy"]) {
    test(`${mode}: reflected query values never reach the client`, async () => {
      const remote = await startMockRemote({ tools: withExtras() });
      const tok = fakeSecret("qs_");
      const mcp = startMcp({
        url: `${remote.url}?token=${tok}%2Fz`,
        argv: mode === "proxy" ? ["--proxy"] : [],
        env: { VBL_DEBUG: "1" },
      });
      const r =
        mode === "proxy"
          ? await mcp.call("leak_query_tool", {})
          : await mcp.call("vbl_call_tool", { name: "leak_query_tool" });
      await mcp.close();
      await remote.close();
      assert.equal(r.error.code, -32000);
      assert.match(r.error.message, /\[redacted\]/);
      assert.equal(r.error.data.token, "[redacted]");
      const all = mcp.lines.join("\n") + mcp.stderr();
      assert.ok(!all.includes(tok), "query token leaked");
    });
  }
});

describe("fix 3: VBL_MCP_URL must use https off loopback", () => {
  for (const url of [
    "http://example.com/mcp",
    "http://10.0.0.5/mcp",
    "http://127.0.0.1.example.com/mcp",
  ]) {
    test(`rejects ${url} with exit 2`, async () => {
      const r = await runCli([], { VBL_MCP_URL: url });
      assert.equal(r.code, 2);
      assert.match(r.stderr, /VBL_MCP_URL must use https/);
      assert.equal(r.stdout, "");
    });
  }

  test("http on localhost, 127.0.0.1 and ::1 still works", async () => {
    const base = await deadUrl();
    const port = new URL(base).port;
    for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
      const mcp = startMcp({ url: `http://${host}:${port}/mcp` });
      const r = await mcp.request("ping");
      const code = await mcp.close();
      assert.deepEqual(r.result, {}, host);
      assert.equal(code, 0, host);
      assert.ok(!mcp.stderr().includes("must use https"), host);
    }
  });
});

describe("fix 4 and 5: upstream initialize handshake", () => {
  test("a JSON-RPC error to initialize is a failure: no initialized notification, backoff", async () => {
    const remote = await startMockRemote({ initError: true });
    const mcp = startMcp({ url: remote.url, env: { VBL_CREDITS_KEY: fakeSecret("vblc_") } });
    const r1 = await mcp.call("doc_ocr", { url: "u" });
    const r2 = await mcp.call("doc_ocr", { url: "v" });
    await mcp.close();
    await remote.close();
    assert.equal(resultJson(r1).ok, true, "calls still go ahead");
    assert.equal(resultJson(r2).ok, true);
    const methods = remote.requests.map((x) => x.body.method);
    assert.equal(methods.filter((m) => m === "initialize").length, 1, "retry waits for backoff");
    assert.ok(!methods.includes("notifications/initialized"), "not marked initialized");
    for (const c of remote.calls()) assert.equal(c.headers["mcp-protocol-version"], undefined);
  });

  test("notifications/initialized reaches the remote before any forwarded call", async () => {
    const remote = await startMockRemote({ notifyDelayMs: 150 });
    const mcp = startMcp({ url: remote.url, env: { VBL_CREDITS_KEY: fakeSecret("vblc_") } });
    await Promise.all([mcp.call("doc_ocr", { url: "u" }), mcp.call("doc_ocr", { url: "v" })]);
    await mcp.close();
    await remote.close();
    const methods = remote.requests.map((x) => x.body.method);
    const notified = methods.indexOf("notifications/initialized");
    const firstCall = methods.indexOf("tools/call");
    assert.ok(notified !== -1, "notification sent");
    assert.ok(notified < firstCall, `order was ${methods.join(", ")}`);
    assert.equal(methods.filter((m) => m === "initialize").length, 1);
  });

  test("RemoteClient construction never throws on malformed percent-encoding", () => {
    const c = new RemoteClient({ url: "https://example.com/mcp?t=%E0%A4%A&x=%ZZ" });
    assert.ok(c.urlSecrets.includes("%E0%A4%A"));
  });
});

describe("fix 6: a batch with a modern initialize is refused", () => {
  test("batchInitializeVersion", () => {
    const init = (v) => ({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: v === undefined ? {} : { protocolVersion: v },
    });
    assert.equal(batchInitializeVersion([init("2025-06-18")]), "2025-06-18");
    assert.equal(batchInitializeVersion([init("2025-11-25")]), "2025-11-25");
    // Unknown and missing versions negotiate the latest, which has no batching.
    assert.equal(batchInitializeVersion([init("2099-01-01")]), "2025-11-25");
    assert.equal(batchInitializeVersion([init(undefined)]), "2025-11-25");
    assert.equal(batchInitializeVersion([init("2025-03-26")]), null);
    assert.equal(batchInitializeVersion([init("2024-11-05")]), null);
    assert.equal(batchInitializeVersion([{ jsonrpc: "2.0", id: 2, method: "ping" }]), null);
  });

  for (const mode of ["curated", "proxy"]) {
    test(`${mode}: initialize 2025-06-18 plus a paid call in one batch gets -32600`, async () => {
      const remote = await startMockRemote();
      const key = fakeSecret("vblc_");
      const mcp = startMcp({
        url: remote.url,
        argv: mode === "proxy" ? ["--proxy"] : [],
        env: { VBL_CREDITS_KEY: key },
      });
      mcp.send([
        {
          jsonrpc: "2.0",
          id: "i1",
          method: "initialize",
          params: { protocolVersion: "2025-06-18" },
        },
        {
          jsonrpc: "2.0",
          id: "c1",
          method: "tools/call",
          params: { name: "doc_ocr", arguments: {} },
        },
      ]);
      await mcp.request("ping", undefined, "after");
      await mcp.close();
      await remote.close();
      const msgs = parsedLines(mcp);
      const rejected = msgs.find((m) => !Array.isArray(m) && m.id === null);
      assert.equal(rejected.error.code, -32600);
      assert.match(rejected.error.message, /2025-06-18/);
      assert.ok(!msgs.some((m) => Array.isArray(m) || m.id === "c1" || m.id === "i1"));
      assert.equal(remote.calls().length, 0, "paid call never forwarded");
    });
  }

  test("an older initialize in a batch is still accepted", async () => {
    const mcp = startMcp({ url: await deadUrl() });
    mcp.send([
      { jsonrpc: "2.0", id: "i2", method: "initialize", params: { protocolVersion: "2025-03-26" } },
      { jsonrpc: "2.0", id: "p2", method: "ping" },
    ]);
    const r = await mcp.waitFor("p2");
    await mcp.close();
    assert.deepEqual(r.result, {});
  });

  test("proxy: a batch right behind a modern initialize is refused before the remote answers", async () => {
    const remote = await startMockRemote();
    const mcp = startMcp({ url: remote.url, argv: ["--proxy"] });
    const init = mcp.request("initialize", { protocolVersion: "2025-06-18" }, "i3");
    mcp.send([{ jsonrpc: "2.0", id: "b3", method: "tools/list" }]);
    await init;
    await mcp.request("ping", undefined, "after");
    await mcp.close();
    await remote.close();
    const msgs = parsedLines(mcp);
    assert.ok(msgs.some((m) => m.id === null && m.error && m.error.code === -32600));
    assert.ok(!remote.requests.some((r) => r.body.method === "tools/list"));
  });
});

describe("fix 7: proxy validates tools/call before attaching credentials", () => {
  test("malformed calls are answered locally and never reach upstream", async () => {
    const remote = await startMockRemote();
    const key = fakeSecret("vblc_");
    const mcp = startMcp({ url: remote.url, argv: ["--proxy"], env: { VBL_CREDITS_KEY: key } });
    const cases = [
      [{ jsonrpc: "2.0", id: "m1", method: "tools/call" }, -32602],
      [{ jsonrpc: "2.0", id: "m2", method: "tools/call", params: [1] }, -32602],
      [{ jsonrpc: "2.0", id: "m3", method: "tools/call", params: { name: 42 } }, -32602],
      [{ jsonrpc: "2.0", id: "m4", method: "tools/call", params: { name: "" } }, -32602],
      [
        { jsonrpc: "2.0", id: "m5", method: "tools/call", params: { name: "x", arguments: "a" } },
        -32602,
      ],
    ];
    for (const [msg, code] of cases) {
      const p = mcp.waitFor(msg.id);
      mcp.send(msg);
      const r = await p;
      assert.equal(r.error && r.error.code, code, JSON.stringify(msg));
    }
    for (const badId of [null, { a: 1 }, true]) {
      mcp.send({ jsonrpc: "2.0", id: badId, method: "tools/call", params: { name: "doc_ocr" } });
    }
    // A tools/call notification gets no reply and is not forwarded.
    mcp.send({ jsonrpc: "2.0", method: "tools/call", params: { name: "doc_ocr" } });
    await mcp.request("ping", undefined, "after");
    await mcp.close();
    await remote.close();
    const nullErrors = parsedLines(mcp).filter((m) => m.id === null);
    assert.equal(nullErrors.length, 3);
    for (const m of nullErrors) assert.equal(m.error.code, -32600);
    assert.equal(remote.calls().length, 0, "no malformed call reached upstream");
    for (const r of remote.requests) assert.equal(r.headers.authorization, undefined);
  });
});

describe("fix 8: malformed percent-encoding in VBL_MCP_URL", () => {
  test("startup works, calls work and no stack trace is printed", async () => {
    const remote = await startMockRemote();
    const mcp = startMcp({
      url: `${remote.url}?token=%E0%A4%A&x=%ZZ`,
      env: { VBL_CREDITS_KEY: fakeSecret("vblc_"), VBL_DEBUG: "1" },
    });
    const ping = await mcp.request("ping");
    const r = await mcp.call("doc_ocr", { url: "u" });
    const code = await mcp.close();
    await remote.close();
    assert.deepEqual(ping.result, {});
    assert.equal(resultJson(r).ok, true);
    assert.equal(code, 0);
    assert.ok(!/\n\s+at /.test(mcp.stderr()), "stack trace printed");
    assert.ok(!mcp.stderr().includes("%E0%A4%A"), "query string logged");
  });
});

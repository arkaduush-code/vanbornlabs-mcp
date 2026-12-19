// Regression tests for the third review fixes: only a valid JSON-RPC 2.0 response from the
// remote is accepted, batch rules follow the effective negotiated version, tools/call with a
// null arguments or a malformed _meta is refused locally, client responses never get a reply
// in proxy mode, and a failed notifications/initialized keeps the handshake retryable.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { batchInitializeVersion } from "../src/lib/cli.mjs";
import {
  LATEST_PROTOCOL_VERSION,
  batchingAllowed,
  isJsonRpcResponse,
  negotiateVersion,
} from "../src/lib/protocol.mjs";
import { RemoteClient } from "../src/lib/remote.mjs";
import { fakeSecret, fixtureTools, startMcp, startMockRemote } from "./helpers/harness.mjs";

const EXTRA_TOOLS = [{ name: "bad_envelope_tool" }, { name: "empty_tool" }];

function withExtras() {
  return [...fixtureTools(), ...EXTRA_TOOLS];
}

function parsedLines(mcp) {
  return mcp.lines.map((l) => JSON.parse(l));
}

const argvFor = (mode) => (mode === "proxy" ? ["--proxy"] : []);

describe("third review fix 1: only a valid JSON-RPC 2.0 response is accepted", () => {
  test("isJsonRpcResponse", () => {
    const ok = { jsonrpc: "2.0", id: 7, result: {} };
    assert.equal(isJsonRpcResponse(ok, 7), true);
    assert.equal(isJsonRpcResponse({ jsonrpc: "2.0", id: 7, result: null }, 7), true);
    assert.equal(isJsonRpcResponse({ jsonrpc: "2.0", id: 7, error: { code: 1 } }, 7), true);
    assert.equal(isJsonRpcResponse(ok, 8), false, "other id");
    assert.equal(isJsonRpcResponse(ok, "7"), false, "id type must match");
    assert.equal(isJsonRpcResponse({ id: 7, result: {} }, 7), false, "no jsonrpc");
    assert.equal(isJsonRpcResponse({ jsonrpc: "1.0", id: 7, result: {} }, 7), false);
    assert.equal(isJsonRpcResponse({ jsonrpc: "2.0", id: 7 }, 7), false, "neither member");
    assert.equal(
      isJsonRpcResponse({ jsonrpc: "2.0", id: 7, result: {}, error: { code: 1 } }, 7),
      false,
      "both members",
    );
    assert.equal(isJsonRpcResponse({ jsonrpc: "2.0", id: 7, error: "text" }, 7), false);
    assert.equal(isJsonRpcResponse({ jsonrpc: "2.0", id: 7, method: "x", result: {} }, 7), false);
    assert.equal(isJsonRpcResponse([ok], 7), false);
    assert.equal(isJsonRpcResponse(null, 7), false);
  });

  for (const mode of ["curated", "proxy"]) {
    for (const variant of ["no_version", "old_version", "both", "neither"]) {
      test(`${mode}: HTTP 500 body with a matching id (${variant}) is not returned`, async () => {
        const remote = await startMockRemote({ tools: withExtras() });
        const key = fakeSecret("vblc_");
        const mcp = startMcp({
          url: remote.url,
          argv: argvFor(mode),
          env: { VBL_CREDITS_KEY: key },
        });
        const r =
          mode === "proxy"
            ? await mcp.call("bad_envelope_tool", { variant })
            : await mcp.call("vbl_call_tool", {
                name: "bad_envelope_tool",
                arguments: { variant },
              });
        await mcp.close();
        await remote.close();
        assert.equal(remote.calls().length, 1, "the call did reach the mock");
        assert.equal(r.result, undefined);
        assert.equal(r.error.code, -32002);
        assert.equal(r.error.message, "Van Born Labs remote returned HTTP 500");
        assert.deepEqual(r.error.data, { status: 500 });
        const all = mcp.lines.join("\n");
        assert.ok(!all.includes("auth="), "reflected body leaked");
        assert.ok(!all.includes(key), "credit key leaked");
      });
    }
  }

  test("curated: the same malformed body with HTTP 200 is a generic transport error", async () => {
    const remote = await startMockRemote({ tools: withExtras() });
    const key = fakeSecret("vblc_");
    const mcp = startMcp({ url: remote.url, env: { VBL_CREDITS_KEY: key } });
    const r = await mcp.call("vbl_call_tool", {
      name: "bad_envelope_tool",
      arguments: { variant: "no_version", status: 200 },
    });
    await mcp.close();
    await remote.close();
    assert.equal(r.error.code, -32003);
    assert.equal(r.error.message, "Van Born Labs remote returned no JSON-RPC response");
    assert.ok(!mcp.lines.join("\n").includes("auth="), "reflected body leaked");
  });

  test("a valid JSON-RPC response is still accepted", async () => {
    const remote = await startMockRemote();
    const client = new RemoteClient({ url: remote.url, handshake: false });
    const resp = await client.send("tools/list");
    await remote.close();
    assert.equal(resp.jsonrpc, "2.0");
    assert.ok(Array.isArray(resp.result.tools));
  });

  test("initialize handshake: a reply with both result and error is a failed handshake", async () => {
    const remote = await startMockRemote({ initBothMembers: true });
    const client = new RemoteClient({ url: remote.url });
    const resp = await client.rpc("tools/list");
    await remote.close();
    assert.ok(Array.isArray(resp.result.tools), "calls are not blocked");
    assert.equal(client.initDone, false);
    assert.ok(client.initFailedAt > 0);
    assert.equal(client.protocolVersion, "", "no version taken from the bad reply");
    const methods = remote.requests.map((r) => r.body.method);
    assert.deepEqual(methods, ["initialize", "tools/list"], "no notifications/initialized");
  });
});

describe("third review fix 2: batch rules follow the effective negotiated version", () => {
  test("negotiateVersion and batchingAllowed", () => {
    assert.equal(LATEST_PROTOCOL_VERSION, "2025-11-25");
    assert.equal(negotiateVersion("2024-11-05"), "2024-11-05");
    assert.equal(negotiateVersion("2025-03-26"), "2025-03-26");
    assert.equal(negotiateVersion("2025-06-18"), "2025-06-18");
    for (const v of ["2020-01-01", "2099-01-01", "2025-03-27", "junk", "", undefined, null, 5]) {
      assert.equal(negotiateVersion(v), "2025-11-25", String(v));
    }
    assert.equal(batchingAllowed(undefined), true, "nothing negotiated yet");
    assert.equal(batchingAllowed(null), true, "nothing negotiated yet");
    assert.equal(batchingAllowed("2024-11-05"), true);
    assert.equal(batchingAllowed("2025-03-26"), true);
    for (const v of ["2020-01-01", "2024-11-04", "2025-06-18", "2025-11-25", "2099-01-01", "x"]) {
      assert.equal(batchingAllowed(v), false, v);
    }
    assert.equal(batchingAllowed(negotiateVersion("2020-01-01")), false);
  });

  test("batchInitializeVersion resolves an unsupported older version to the latest", () => {
    const init = (params) => ({ jsonrpc: "2.0", id: 1, method: "initialize", params });
    assert.equal(batchInitializeVersion([init({ protocolVersion: "2020-01-01" })]), "2025-11-25");
    assert.equal(batchInitializeVersion([init({ protocolVersion: 3 })]), "2025-11-25");
    assert.equal(batchInitializeVersion([init(undefined)]), "2025-11-25");
    assert.equal(batchInitializeVersion([init({ protocolVersion: "2024-11-05" })]), null);
  });

  const batch = [
    { jsonrpc: "2.0", id: "b1", method: "ping" },
    { jsonrpc: "2.0", id: "b2", method: "tools/call", params: { name: "doc_ocr", arguments: {} } },
  ];

  test("curated: initialize with 2020-01-01 negotiates the latest, then batches are refused", async () => {
    const remote = await startMockRemote();
    const mcp = startMcp({ url: remote.url, env: { VBL_CREDITS_KEY: fakeSecret("vblc_") } });
    const init = await mcp.request("initialize", { protocolVersion: "2020-01-01" });
    assert.equal(init.result.protocolVersion, "2025-11-25");
    mcp.send(batch);
    await mcp.request("ping", undefined, "after");
    await mcp.close();
    await remote.close();
    const msgs = parsedLines(mcp);
    const rejected = msgs.find((m) => !Array.isArray(m) && m.id === null);
    assert.equal(rejected.error.code, -32600);
    assert.match(rejected.error.message, /2025-11-25/);
    assert.ok(!msgs.some((m) => Array.isArray(m) || m.id === "b1" || m.id === "b2"));
    assert.equal(remote.calls().length, 0, "paid call never forwarded");
  });

  test("curated: initialize with 2025-03-26 still allows batches", async () => {
    const remote = await startMockRemote();
    const mcp = startMcp({ url: remote.url });
    await mcp.request("initialize", { protocolVersion: "2025-03-26" });
    const p = mcp.waitFor("b1");
    mcp.send(batch);
    await p;
    await mcp.close();
    await remote.close();
    const out = parsedLines(mcp).find((m) => Array.isArray(m));
    assert.equal(out.length, 2);
  });

  for (const mode of ["curated", "proxy"]) {
    test(`${mode}: a batch holding initialize 2020-01-01 and a paid call gets -32600`, async () => {
      const remote = await startMockRemote();
      const mcp = startMcp({
        url: remote.url,
        argv: argvFor(mode),
        env: { VBL_CREDITS_KEY: fakeSecret("vblc_") },
      });
      mcp.send([
        {
          jsonrpc: "2.0",
          id: "i1",
          method: "initialize",
          params: { protocolVersion: "2020-01-01" },
        },
        batch[1],
      ]);
      await mcp.request("ping", undefined, "after");
      await mcp.close();
      await remote.close();
      const msgs = parsedLines(mcp);
      const rejected = msgs.find((m) => !Array.isArray(m) && m.id === null);
      assert.equal(rejected.error.code, -32600);
      assert.match(rejected.error.message, /2025-11-25/);
      assert.ok(!msgs.some((m) => Array.isArray(m) || m.id === "i1" || m.id === "b2"));
      assert.equal(remote.calls().length, 0, "paid call never forwarded");
      assert.ok(!remote.requests.some((r) => r.body.method === "initialize"));
    });
  }

  for (const requested of ["2020-01-01", undefined]) {
    test(`proxy: a batch right behind initialize (${requested}) is refused before the remote answers`, async () => {
      const remote = await startMockRemote();
      const mcp = startMcp({
        url: remote.url,
        argv: ["--proxy"],
        env: { VBL_CREDITS_KEY: fakeSecret("vblc_") },
      });
      const init = mcp.waitFor("i1");
      mcp.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: "i1",
          method: "initialize",
          params: requested === undefined ? {} : { protocolVersion: requested },
        }) +
          "\n" +
          JSON.stringify(batch),
      );
      await init;
      await mcp.request("ping", undefined, "after");
      await mcp.close();
      await remote.close();
      const msgs = parsedLines(mcp);
      const rejected = msgs.find((m) => !Array.isArray(m) && m.id === null);
      assert.equal(rejected.error.code, -32600);
      assert.match(rejected.error.message, /2025-11-25/);
      assert.ok(!msgs.some((m) => Array.isArray(m) || m.id === "b1" || m.id === "b2"));
      assert.equal(remote.calls().length, 0, "paid call never forwarded");
    });
  }
});

describe("third review fix 3: null arguments and malformed _meta are refused locally", () => {
  const bad = [
    ["arguments: null", { name: "doc_ocr", arguments: null }, /arguments must be an object/],
    ["_meta: null", { name: "doc_ocr", arguments: {}, _meta: null }, /_meta must be an object/],
    ["_meta: string", { name: "doc_ocr", arguments: {}, _meta: "x" }, /_meta must be an object/],
    ["_meta: array", { name: "doc_ocr", arguments: {}, _meta: [] }, /_meta must be an object/],
    ["_meta: number", { name: "doc_ocr", _meta: 5 }, /_meta must be an object/],
  ];
  for (const mode of ["curated", "proxy"]) {
    for (const [label, params, re] of bad) {
      test(`${mode}: ${label} gets -32602 and is never forwarded`, async () => {
        const remote = await startMockRemote();
        const key = fakeSecret("vblc_");
        const mcp = startMcp({
          url: remote.url,
          argv: argvFor(mode),
          env: { VBL_CREDITS_KEY: key },
        });
        const r = await mcp.request("tools/call", params);
        await mcp.close();
        await remote.close();
        assert.equal(r.error.code, -32602);
        assert.match(r.error.message, re);
        assert.equal(remote.calls().length, 0, "never forwarded");
        assert.ok(
          !remote.requests.some((q) => q.headers.authorization),
          "no credential left the process",
        );
      });
    }

    test(`${mode}: omitted arguments and an object _meta are still forwarded`, async () => {
      const remote = await startMockRemote();
      const key = fakeSecret("vblc_");
      const mcp = startMcp({ url: remote.url, argv: argvFor(mode), env: { VBL_CREDITS_KEY: key } });
      const r = await mcp.request("tools/call", { name: "doc_ocr", _meta: { progressToken: 1 } });
      await mcp.close();
      await remote.close();
      assert.ok(r.result, "call succeeded");
      assert.equal(remote.calls().length, 1);
      assert.equal(remote.calls()[0].headers.authorization, `Bearer ${key}`);
    });
  }

  test("curated: vbl_call_tool with inner arguments null is refused and not forwarded", async () => {
    const remote = await startMockRemote();
    const mcp = startMcp({ url: remote.url, env: { VBL_CREDITS_KEY: fakeSecret("vblc_") } });
    const r = await mcp.call("vbl_call_tool", { name: "doc_ocr", arguments: null });
    await mcp.close();
    await remote.close();
    assert.equal(r.result.isError, true);
    assert.match(r.result.content[0].text, /arguments must be an object/);
    assert.equal(remote.calls().length, 0);
  });
});

describe("third review fix 4: proxy never answers a client response", () => {
  for (const [label, body] of [
    ["result", { jsonrpc: "2.0", id: "srv-1", result: { roots: [] } }],
    ["error", { jsonrpc: "2.0", id: "srv-1", error: { code: -32601, message: "nope" } }],
  ]) {
    test(`a client ${label} response that gets HTTP 202 is forwarded and gets no reply`, async () => {
      const remote = await startMockRemote();
      const mcp = startMcp({ url: remote.url, argv: ["--proxy"] });
      mcp.send(body);
      await mcp.request("ping", undefined, "after");
      await mcp.close();
      await remote.close();
      assert.ok(
        remote.requests.some((r) => r.body.id === "srv-1" && !("method" in r.body)),
        "the response reached the remote",
      );
      const msgs = parsedLines(mcp);
      assert.deepEqual(
        msgs.map((m) => m.id),
        ["after"],
        "nothing was written for the client response",
      );
    });
  }

  test("a notification that gets HTTP 500 gets no reply", async () => {
    const remote = await startMockRemote();
    remote.state.notifyStatus = 500;
    const mcp = startMcp({ url: remote.url, argv: ["--proxy"] });
    mcp.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    await mcp.request("ping", undefined, "after");
    await mcp.close();
    await remote.close();
    assert.deepEqual(
      parsedLines(mcp).map((m) => m.id),
      ["after"],
    );
  });

  test("a request that gets HTTP 202 still gets the -32003 fallback", async () => {
    const remote = await startMockRemote({ tools: withExtras() });
    const mcp = startMcp({ url: remote.url, argv: ["--proxy"] });
    const r = await mcp.call("empty_tool", {});
    await mcp.close();
    await remote.close();
    assert.equal(r.error.code, -32003);
    assert.deepEqual(r.error.data, { status: 202 });
  });

  test("a message with an id but no method, result or error is rejected locally", async () => {
    const remote = await startMockRemote();
    const mcp = startMcp({ url: remote.url, argv: ["--proxy"] });
    mcp.send({ jsonrpc: "2.0", id: "j1" });
    const r = await mcp.waitFor("j1");
    await mcp.close();
    await remote.close();
    assert.equal(r.error.code, -32600);
    assert.equal(remote.requests.length, 0, "never forwarded");
  });
});

describe("third review fix 5: a failed notifications/initialized keeps the handshake retryable", () => {
  const methods = (remote) => remote.requests.map((r) => r.body.method);

  test("non-2xx on the notification: calls go ahead, retry after the backoff", async () => {
    const remote = await startMockRemote();
    remote.state.notifyStatus = 500;
    let now = 1_000_000;
    const client = new RemoteClient({ url: remote.url, now: () => now });
    const first = await client.rpc("tools/list");
    assert.ok(Array.isArray(first.result.tools), "the call is not blocked");
    assert.equal(client.initDone, false, "handshake is not marked complete");
    assert.equal(client.initFailedAt, now);
    assert.deepEqual(methods(remote), ["initialize", "notifications/initialized", "tools/list"]);

    // Inside the backoff window: no new handshake attempt, the call still goes out.
    now += 29_000;
    await client.rpc("tools/list");
    assert.equal(methods(remote).filter((m) => m === "initialize").length, 1);
    assert.equal(client.initDone, false);

    // After the backoff the handshake is tried again and completes.
    remote.state.notifyStatus = 202;
    now += 2_000;
    await client.rpc("tools/list");
    await remote.close();
    assert.equal(methods(remote).filter((m) => m === "initialize").length, 2);
    assert.equal(methods(remote).filter((m) => m === "notifications/initialized").length, 2);
    assert.equal(client.initDone, true);
    assert.equal(client.initFailedAt, 0);
  });

  test("transport failure on the notification is a failed handshake too", async () => {
    const remote = await startMockRemote();
    let failNotify = true;
    const fetchImpl = (url, init) => {
      const body = JSON.parse(init.body);
      if (failNotify && body.method === "notifications/initialized") {
        return Promise.reject(new TypeError("fetch failed"));
      }
      return fetch(url, init);
    };
    let now = 5_000_000;
    const client = new RemoteClient({ url: remote.url, now: () => now, fetchImpl });
    const first = await client.rpc("tools/list");
    assert.ok(Array.isArray(first.result.tools), "the call is not blocked");
    assert.equal(client.initDone, false);
    assert.equal(client.initFailedAt, now);
    failNotify = false;
    now += 31_000;
    await client.rpc("tools/list");
    await remote.close();
    assert.equal(client.initDone, true);
    assert.equal(methods(remote).filter((m) => m === "initialize").length, 2);
  });
});

describe("third review fix 6: no credential-shaped example in the test harness", () => {
  test("harness comments hold no token-like example", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(new URL("./helpers/harness.mjs", import.meta.url), "utf8");
    const comments = text.split("\n").filter((l) => /^\s*(\/\/|\/?\*)/.test(l));
    const shaped = comments.filter((l) => /[a-z]{2,6}_[a-z]*_?[0-9a-f]{6,}/i.test(l));
    assert.deepEqual(shaped, []);
  });
});

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { Catalog, bundledCatalog, compactParams, searchCatalog } from "../src/lib/catalog.mjs";
import {
  deadUrl,
  fixtureTools,
  remoteTool,
  resultJson,
  startMcp,
  startMockRemote,
} from "./helpers/harness.mjs";

const toMap = (list) => new Map(list.map((t) => [t.name, t]));

describe("searchCatalog", () => {
  const tools = toMap(fixtureTools());

  test("ranks tools matching more terms first, then by name weight", () => {
    const { results, total } = searchCatalog(tools, { query: "dns history" });
    assert.equal(results[0].name, "dns_history_lookup");
    assert.deepEqual(
      results.map((r) => r.name),
      ["dns_history_lookup", "dns_propagation_check", "email_domain_check"],
    );
    assert.equal(total, 3);
  });

  test("an exact name match wins", () => {
    const { results } = searchCatalog(tools, { query: "dns_propagation_check" });
    assert.equal(results[0].name, "dns_propagation_check");
  });

  test("respects limit", () => {
    const { results, total } = searchCatalog(tools, { query: "dns", limit: 2 });
    assert.equal(results.length, 2);
    assert.equal(total, 3);
  });

  test("filters by max_price_usd and by category", () => {
    const cheap = searchCatalog(tools, { query: "dns", maxPriceUsd: 0.003 });
    assert.deepEqual(cheap.results.map((r) => r.name).sort(), [
      "dns_propagation_check",
      "email_domain_check",
    ]);
    const byPrefix = searchCatalog(tools, { query: "check", category: "email" });
    assert.deepEqual(
      byPrefix.results.map((r) => r.name),
      ["email_domain_check"],
    );
    const byToolset = searchCatalog(tools, { query: "token scan render ocr", category: "guards" });
    assert.deepEqual(
      byToolset.results.map((r) => r.name),
      ["token_deep_scan"],
    );
  });

  test("results are compact: cleaned description, price, params, toolsets", () => {
    const { results } = searchCatalog(tools, { query: "token deep scan" });
    const r = results[0];
    assert.equal(r.name, "token_deep_scan");
    assert.equal(r.price_usd, 0.02);
    assert.deepEqual(r.toolsets, ["core", "guards"]);
    assert.deepEqual(r.params, { live_param: "string*" });
    assert.doesNotMatch(r.description, /Price|Informational/);
    assert.ok(!("inputSchema" in r));
  });

  test("free tools report price 0", () => {
    const { results } = searchCatalog(tools, { query: "signed commitment" });
    assert.equal(results[0].name, "vbl_receipt_verify");
    assert.equal(results[0].price_usd, 0);
  });

  test("no match returns an empty list", () => {
    assert.deepEqual(searchCatalog(tools, { query: "zzzzqqq" }).results, []);
  });

  test("compactParams marks required fields and lists enums", () => {
    assert.deepEqual(
      compactParams({
        properties: {
          a: { type: "string" },
          b: { enum: ["x", "y"] },
          c: { type: ["number", "null"] },
        },
        required: ["a"],
      }),
      { a: "string*", b: "x|y", c: "number|null" },
    );
  });
});

describe("Catalog cache", () => {
  test("caches with a TTL, serves stale data when a refresh fails", async () => {
    let calls = 0;
    let fail = false;
    let now = 0;
    const client = {
      async rpc() {
        calls++;
        if (fail) throw new Error("down");
        return { jsonrpc: "2.0", id: 1, result: { tools: [remoteTool("a_tool")] } };
      },
    };
    const cat = new Catalog({ client, ttlMs: 1000, retryMs: 0, now: () => now });
    assert.ok((await cat.get()).has("a_tool"));
    await cat.get();
    assert.equal(calls, 1, "fresh catalog is cached");
    now = 5000;
    fail = true;
    const stale = await cat.get();
    assert.ok(stale.has("a_tool"), "stale catalog served");
    await cat.inflight;
    assert.equal(calls, 2, "background refresh attempted");
    assert.equal(cat.state(), "stale");
  });

  test("follows nextCursor pages", async () => {
    const pages = {
      undefined: { tools: [remoteTool("p1")], nextCursor: "c2" },
      c2: { tools: [remoteTool("p2")] },
    };
    const client = { rpc: async (_m, params) => ({ result: pages[params.cursor] }) };
    const cat = new Catalog({ client });
    const tools = await cat.get();
    assert.deepEqual([...tools.keys()], ["p1", "p2"]);
  });

  test("returns null when nothing is cached and the remote is down", async () => {
    const client = { rpc: async () => ({ error: { code: -32603, message: "nope" } }) };
    const cat = new Catalog({ client, retryMs: 0 });
    assert.equal(await cat.get(), null);
  });

  test("bundled catalog mirrors the hero tools", () => {
    const b = bundledCatalog();
    assert.ok(b.has("token_deep_scan"));
    assert.equal(b.get("doc_ocr")._meta["agents-x402/priceUSD"], 0.008);
  });
});

describe("vbl_search_tools over MCP", () => {
  let remote;
  let mcp;
  before(async () => {
    remote = await startMockRemote();
    mcp = startMcp({ url: remote.url });
  });
  after(async () => {
    await mcp.close();
    await remote.close();
  });

  test("searches the full remote catalog lazily and caches it", async () => {
    const r1 = resultJson(await mcp.call("vbl_search_tools", { query: "dns history", limit: 1 }));
    assert.equal(r1.catalog, "live");
    assert.equal(r1.returned, 1);
    assert.equal(r1.total_matches, 3);
    assert.equal(r1.results[0].name, "dns_history_lookup");
    assert.equal(r1.results[0].description, "Historical DNS records for a domain.");
    await mcp.call("vbl_search_tools", { query: "gas" });
    const lists = remote.requests.filter((r) => r.body.method === "tools/list");
    assert.equal(lists.length, 1, "catalog fetched once");
  });

  test("never dumps the whole catalog: default limit 10, max 50", async () => {
    const r = await mcp.call("vbl_search_tools", { query: "x", limit: 51 });
    assert.equal(r.result.isError, true);
    assert.match(r.result.content[0].text, /limit must be an integer from 1 to 50/);
  });

  test("rejects bad input", async () => {
    for (const args of [
      {},
      { query: "" },
      { query: "   " },
      { query: "---" },
      { query: "a".repeat(201) },
      { query: "dns", max_price_usd: -1 },
      { query: "dns", max_price_usd: "1" },
      { query: "dns", limit: 2.5 },
      { query: "dns", extra: 1 },
      JSON.parse('{"query":"dns","__proto__":{"x":1}}'),
    ]) {
      const r = await mcp.call("vbl_search_tools", args);
      assert.equal(r.result.isError, true, JSON.stringify(args));
    }
  });

  test("falls back to the bundled hero list when the remote is down", async () => {
    const down = startMcp({ url: await deadUrl() });
    const r = resultJson(await down.call("vbl_search_tools", { query: "ocr image" }));
    await down.close();
    assert.equal(r.catalog, "bundled");
    assert.match(r.note, /unreachable/);
    assert.equal(r.results[0].name, "doc_ocr");
  });
});

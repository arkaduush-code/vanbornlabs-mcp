import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { HERO_TOOLS } from "../src/lib/heroes.mjs";
import { META_TOOLS } from "../src/lib/meta-tools.mjs";
import { THEMED_TOOLSETS, TOOLSET_NAMES, toolsInToolset } from "../src/lib/toolsets.mjs";
import { deadUrl, runCli, startMcp } from "./helpers/harness.mjs";

const META = META_TOOLS.map((m) => m.name);
const CORE = [
  "token_deep_scan",
  "sentinel_chain_tx_preflight",
  "sentinel_guard_skill_and_prompt_screen",
  "sentinel_guard_budget_circuit",
  "x402_payment_preflight",
  "se_web_extract",
  "se_web_render",
  "se_web_search",
  "web_to_markdown",
  "sw_watch_page_delta",
  "sw_watch_pricing_delta",
  "se_enrich_company_bundle",
  "doc_ocr",
  "doc_pdf_to_text",
  "whale_activity_feed",
];

let url;
before(async () => {
  url = await deadUrl(); // offline: tools/list must work from the bundled fallback
});

async function listNames(opts) {
  const mcp = startMcp({ url, listWaitMs: 500, ...opts });
  const resp = await mcp.request("tools/list");
  await mcp.close();
  return resp.result.tools.map((t) => t.name);
}

describe("toolset data", () => {
  test("every hero belongs to exactly one themed toolset and names are unique", () => {
    const names = HERO_TOOLS.map((h) => h.name);
    assert.equal(new Set(names).size, names.length);
    for (const h of HERO_TOOLS) assert.ok(THEMED_TOOLSETS.includes(h.toolset), h.name);
    for (const ts of THEMED_TOOLSETS) assert.ok(toolsInToolset(ts).length >= 5, ts);
  });

  test("core holds 12 to 18 hero tools drawn from every themed set", () => {
    const core = toolsInToolset("core");
    assert.ok(core.length >= 12 && core.length <= 18, `core size ${core.length}`);
    for (const ts of THEMED_TOOLSETS)
      assert.ok(
        core.some((h) => h.toolset === ts),
        ts,
      );
  });

  test("all is every hero tool and nothing more", () => {
    assert.equal(toolsInToolset("all").length, HERO_TOOLS.length);
    assert.ok(HERO_TOOLS.length < 100);
  });
});

describe("tools/list selection", () => {
  test("default is core plus meta tools", async () => {
    const names = await listNames({});
    assert.deepEqual(names, [...CORE, ...META]);
  });

  for (const ts of TOOLSET_NAMES) {
    test(`--toolsets ${ts} via flag`, async () => {
      const names = await listNames({ argv: ["--toolsets", ts] });
      assert.deepEqual(names, [...toolsInToolset(ts).map((h) => h.name), ...META]);
    });
  }

  test("VBL_TOOLSETS env selects toolsets", async () => {
    const names = await listNames({ env: { VBL_TOOLSETS: "watch,docs" } });
    const expected = HERO_TOOLS.filter((h) => h.toolset === "watch" || h.toolset === "docs").map(
      (h) => h.name,
    );
    assert.deepEqual(names, [...expected, ...META]);
  });

  test("--toolsets=a,b form and repeated flags combine; the flag wins over env", async () => {
    const a = await listNames({
      argv: ["--toolsets=guards", "--toolsets", "market"],
      env: { VBL_TOOLSETS: "docs" },
    });
    const expected = HERO_TOOLS.filter((h) => h.toolset === "guards" || h.toolset === "market").map(
      (h) => h.name,
    );
    assert.deepEqual(a, [...expected, ...META]);
  });

  test("names are case and space tolerant and deduplicated", async () => {
    const names = await listNames({ argv: ["--toolsets", " Watch , watch "] });
    assert.deepEqual(names, [...toolsInToolset("watch").map((h) => h.name), ...META]);
  });

  test("meta tools are present for every selection", async () => {
    for (const ts of ["guards", "docs", "all"]) {
      const names = await listNames({ argv: ["--toolsets", ts] });
      for (const m of META) assert.ok(names.includes(m), `${m} in ${ts}`);
      assert.ok(names.includes("vbl_search_tools") && names.includes("vbl_call_tool"));
    }
  });
});

describe("invalid toolsets", () => {
  test("unknown toolset in flag exits 2 with a clear stderr message", async () => {
    const r = await runCli(["--toolsets", "core,nope"]);
    assert.equal(r.code, 2);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /Unknown toolset in --toolsets: nope/);
    assert.match(
      r.stderr,
      /Valid toolsets: core, guards, scraping, watch, enrichment, docs, market, all/,
    );
  });

  test("unknown toolset in VBL_TOOLSETS exits 2", async () => {
    const r = await runCli([], { VBL_TOOLSETS: "bogus,also_bad" });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /Unknown toolsets in VBL_TOOLSETS: bogus, also_bad/);
  });

  test("missing or empty toolset value exits 2", async () => {
    assert.equal((await runCli(["--toolsets"])).code, 2);
    assert.equal((await runCli(["--toolsets="])).code, 2);
    assert.equal((await runCli(["--toolsets", ","])).code, 2);
  });

  test("unknown option exits 2", async () => {
    const r = await runCli(["--frobnicate"]);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /Unknown option: --frobnicate/);
  });
});

describe("informational flags", () => {
  test("--version prints the package version", async () => {
    const r = await runCli(["--version"]);
    assert.equal(r.code, 0);
    assert.equal(r.stdout.trim(), "1.1.0");
  });

  test("--help lists flags and env vars", async () => {
    const r = await runCli(["--help"]);
    assert.equal(r.code, 0);
    for (const s of [
      "--toolsets",
      "--list-toolsets",
      "--proxy",
      "VBL_CREDITS_KEY",
      "VBL_TOOLSETS",
      "VBL_MCP_URL",
    ]) {
      assert.ok(r.stdout.includes(s), s);
    }
  });

  test("--list-toolsets prints every toolset and its tools", async () => {
    const r = await runCli(["--list-toolsets"]);
    assert.equal(r.code, 0);
    for (const ts of TOOLSET_NAMES) assert.match(r.stdout, new RegExp(`^${ts}  \\(`, "m"));
    for (const h of HERO_TOOLS) assert.ok(r.stdout.includes(`  - ${h.name}\n`), h.name);
    assert.ok(r.stdout.includes("vbl_search_tools, vbl_call_tool"));
  });
});

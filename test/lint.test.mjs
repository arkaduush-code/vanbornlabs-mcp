// Copy and metadata lint over every file in the repository.

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { HERO_TOOLS } from "../src/lib/heroes.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SKIP_DIRS = new Set(["node_modules", ".git"]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (st.isFile() && !name.endsWith(".tgz")) out.push(p);
  }
  return out;
}

const FILES = walk(ROOT).map((p) => ({ path: relative(ROOT, p), text: readFileSync(p, "utf8") }));

// Only the public router links and the stable catalog floor belong in published copy.
const ROUTER_HOST = ["x402", "ware", "house.com"].join("");
const ROUTER_LINKS = [
  `[${ROUTER_HOST}](https://${ROUTER_HOST})`,
  `POST https://${ROUTER_HOST}/api/v2/route`,
  `https://${ROUTER_HOST}/api/telemetry.json`,
];
const CATALOG_FLOOR = "1," + "500+ live endpoints";
const PUBLIC_COPY = [
  "README.md",
  "package.json",
  "glama.json",
  "server.json",
  "smithery.yaml",
  "src/lib/server.mjs",
];

// Built from fragments so this file does not contain the words it forbids.
const FORBIDDEN_WORDS = [
  ["x402", "ware", "house"],
  ["ware", "house"],
  ["astr", "aya"],
  ["astr", "aya", "oracle"],
  ["sc", "am"],
  ["r", "ug"],
  ["fac", "tory"],
  ["honey", "pot"],
  ["ari", "ela"],
].map((parts) => parts.join(""));
const CODE_NAMES = [
  new RegExp(["A", "RI-", "\\d"].join("")),
  new RegExp(["\\bpack", "\\d+_"].join("")),
];
const LONG_DASHES = new RegExp("[" + String.fromCharCode(0x2013, 0x2014) + "]");
// Reject obsolete tool totals and unstable four-digit catalog sizes.
// A regex quantifier such as {1,128} is not a count.
const CATALOG_COUNTS = [
  /\b(?:50|51|1\d{3})\+?\s+(?:live\s+)?(?:tools|endpoints|apis)\b/i,
  /(?<![{\d])\b1,\d{3}\b(?!})/,
  /\b1[.\s]?\d{3}\+/,
  /\b1\d{3}\s*(?:\+\s*)?(?:tools|endpoints|apis|paid)\b/i,
];

describe("repository copy rules", () => {
  test("the walk sees the shipped files", () => {
    const paths = FILES.map((f) => f.path);
    for (const p of [
      "README.md",
      "package.json",
      "server.json",
      "bin/vanbornlabs-mcp.mjs",
      "src/lib/server.mjs",
    ]) {
      assert.ok(paths.includes(p), p);
    }
  });

  test("no em-dashes or en-dashes anywhere", () => {
    const bad = FILES.filter((f) => LONG_DASHES.test(f.text)).map((f) => f.path);
    assert.deepEqual(bad, []);
  });

  test("no forbidden words or internal codenames", () => {
    const bad = [];
    for (const f of FILES) {
      let copy = f.text;
      if (f.path === "README.md") {
        for (const link of ROUTER_LINKS) {
          assert.ok(copy.includes(link), link);
          copy = copy.replace(link, "");
        }
      }
      const lower = copy.toLowerCase();
      for (const w of FORBIDDEN_WORDS) if (lower.includes(w)) bad.push(`${f.path}: ${w}`);
      for (const re of CODE_NAMES) if (re.test(f.text)) bad.push(`${f.path}: ${re}`);
    }
    assert.deepEqual(bad, []);
  });

  test("no credential-shaped literals (tokens are generated at run time in tests)", () => {
    const shapes = [
      /\bvblc_(?!test_)[A-Za-z0-9]{6,}/, // a real-looking credit key
      /\b0x[0-9a-fA-F]{24,}\b/, // long hex: keys, addresses, hashes
      /\b[0-9a-fA-F]{32,}\b/,
      /[A-Za-z0-9+/]{40,}={0,2}/, // long base64 or base58 run
    ];
    const bad = [];
    for (const f of FILES) {
      if (f.path === "package-lock.json") continue; // integrity hashes
      for (const re of shapes) {
        const m = f.text.match(re);
        if (m) bad.push(`${f.path}: ${m[0].slice(0, 12)}...`);
      }
    }
    assert.deepEqual(bad, []);
  });

  test("public listings use the catalog floor and current payment coverage", () => {
    for (const path of PUBLIC_COPY) {
      const copy = FILES.find((f) => f.path === path)?.text;
      assert.ok(copy, path);
      for (const phrase of [CATALOG_FLOOR, "Safe Zone", "6 chains / 7 payment rails", "x402"]) {
        assert.ok(copy.includes(phrase), `${path} missing ${phrase}`);
      }
    }
  });

  test("no stale or exact catalog counts", () => {
    const bad = [];
    for (const f of FILES) {
      if (f.path === "package-lock.json") continue;
      const copy = PUBLIC_COPY.includes(f.path) ? f.text.replaceAll(CATALOG_FLOOR, "") : f.text;
      for (const re of CATALOG_COUNTS) {
        const m = copy.match(re);
        if (m) bad.push(`${f.path}: ${m[0]}`);
      }
    }
    assert.deepEqual(bad, []);
  });
});

describe("package metadata", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const server = JSON.parse(readFileSync(join(ROOT, "server.json"), "utf8"));

  test("package.json fields", () => {
    assert.equal(pkg.name, "@vanbornlabs/mcp");
    assert.equal(pkg.version, "1.1.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.mcpName, "com.vanbornlabs/data-tools");
    assert.equal(pkg.license, "MIT");
    assert.equal(pkg.engines.node, ">=18");
    assert.equal(pkg.repository.url, "git+https://github.com/arkaduush-code/vanbornlabs-mcp.git");
    assert.equal(pkg.homepage, "https://vanbornlabs.com/developers/");
    assert.equal(pkg.bugs.url, "https://github.com/arkaduush-code/vanbornlabs-mcp/issues");
    assert.ok(pkg.bin["vanbornlabs-mcp"]);
    assert.deepEqual(pkg.files, ["bin", "src/lib", "README.md", "LICENSE", "server.json"]);
    assert.equal(pkg.dependencies, undefined, "zero runtime dependencies");
  });

  test("server.json matches the package and registry rules", () => {
    assert.equal(
      server.$schema,
      "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
    );
    assert.equal(server.name, pkg.mcpName);
    assert.equal(server.version, pkg.version);
    assert.ok(server.description.length >= 1 && server.description.length <= 100);
    assert.ok(server.title.length <= 100);
    assert.equal(server.repository.source, "github");
    const npm = server.packages[0];
    assert.equal(npm.registryType, "npm");
    assert.equal(npm.identifier, pkg.name);
    assert.equal(npm.version, pkg.version);
    assert.deepEqual(npm.transport, { type: "stdio" });
    const env = Object.fromEntries(npm.environmentVariables.map((e) => [e.name, e]));
    assert.equal(env.VBL_CREDITS_KEY.isSecret, true);
    assert.equal(env.VBL_CREDITS_KEY.isRequired, false);
    assert.equal(env.VBL_TOOLSETS.isRequired, false);
    assert.deepEqual(server.remotes, [
      { type: "streamable-http", url: "https://vanbornlabs.com/mcp" },
    ]);
  });

  test("README documents every hero tool and the required sections", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const h of HERO_TOOLS) assert.ok(readme.includes(`\`${h.name}\``), h.name);
    for (const s of [
      "npx -y @vanbornlabs/mcp",
      "claude mcp add vanbornlabs -- npx -y @vanbornlabs/mcp",
      "https://vanbornlabs.com/trust/",
      "https://vanbornlabs.com/mcp",
      "vbl_search_tools",
      "vbl_call_tool",
      "`find_tool`",
      "`search_tools`",
      "?toolset=all",
      "`go_guard_preflight`",
      "`sanctions_screen`",
      "$0.00",
      "24h telemetry",
      "VBL_CREDITS_KEY",
      "x402/payment",
      "Fair Billing",
    ]) {
      assert.ok(readme.includes(s), s);
    }
    assert.doesNotMatch(readme, /stripe/i);
  });
});

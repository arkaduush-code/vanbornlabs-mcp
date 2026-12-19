// Lazy, in-memory cache of the remote tools/list plus a simple ranked keyword search.

import { cleanDescription, priceOf, truncate } from "./describe.mjs";
import { HERO_TOOLS } from "./heroes.mjs";
import { TOOLSETS, isHero, toolsetsOf } from "./toolsets.mjs";

export const DEFAULT_TTL_MS = 60 * 60 * 1000;
export const DEFAULT_RETRY_MS = 30 * 1000;
const MAX_PAGES = 50;
const MAX_TOOLS = 20_000;

export class Catalog {
  constructor({
    client,
    ttlMs = DEFAULT_TTL_MS,
    retryMs = DEFAULT_RETRY_MS,
    now = Date.now,
    log,
  } = {}) {
    this.client = client;
    this.ttlMs = ttlMs;
    this.retryMs = retryMs;
    this.now = now;
    this.log = log || (() => {});
    this.tools = null; // Map name -> tool
    this.loadedAt = 0;
    this.failedAt = 0;
    this.inflight = null;
  }

  /** "live" when fresh, "stale" when past TTL, "none" when never loaded. */
  state() {
    if (!this.tools) return "none";
    return this.now() - this.loadedAt < this.ttlMs ? "live" : "stale";
  }

  /** Start a refresh unless one is running or the last failure was too recent. */
  refresh({ force = false } = {}) {
    if (this.inflight) return this.inflight;
    if (!force && this.failedAt && this.now() - this.failedAt < this.retryMs) {
      return Promise.resolve(this.tools);
    }
    this.inflight = this.#load()
      .then((tools) => {
        this.tools = tools;
        this.loadedAt = this.now();
        this.failedAt = 0;
        this.log(`catalog loaded: ${tools.size} tools`);
        return tools;
      })
      .catch((err) => {
        this.failedAt = this.now();
        this.log("catalog unavailable: " + (err && err.message ? err.message : String(err)));
        return this.tools; // keep stale data on failure
      })
      .finally(() => {
        this.inflight = null;
      });
    return this.inflight;
  }

  /**
   * Return the tool map, or null when the catalog is not available. A stale catalog is
   * returned immediately while a background refresh runs. When nothing is cached yet, waits
   * up to waitMs for the first load.
   */
  async get({ waitMs = Infinity } = {}) {
    const st = this.state();
    if (st === "live") return this.tools;
    const p = this.refresh();
    if (st === "stale") return this.tools;
    if (waitMs === Infinity) return await p;
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), waitMs);
    });
    try {
      return await Promise.race([p, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async #load() {
    const tools = new Map();
    let cursor;
    for (let page = 0; page < MAX_PAGES; page++) {
      const resp = await this.client.rpc("tools/list", cursor ? { cursor } : {});
      if (resp.error) {
        throw new Error("tools/list error " + resp.error.code + ": " + resp.error.message);
      }
      const list = resp.result && Array.isArray(resp.result.tools) ? resp.result.tools : null;
      if (!list) throw new Error("tools/list returned no tools array");
      for (const t of list) {
        if (t && typeof t.name === "string" && t.name && tools.size < MAX_TOOLS)
          tools.set(t.name, t);
      }
      cursor = resp.result.nextCursor;
      if (typeof cursor !== "string" || !cursor) break;
    }
    if (tools.size === 0) throw new Error("tools/list returned an empty catalog");
    return tools;
  }
}

/** Bundled hero definitions shaped like remote tools, used when the remote is unreachable. */
export function bundledCatalog() {
  return new Map(
    HERO_TOOLS.map((h) => [
      h.name,
      {
        name: h.name,
        description: h.description,
        inputSchema: h.inputSchema,
        annotations: { title: h.title },
        _meta: { "agents-x402/priceUSD": h.priceUSD },
      },
    ]),
  );
}

function tokenize(s) {
  return String(s)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function categoryMatches(category, name, nameTokens) {
  if (!category) return true;
  if (Object.prototype.hasOwnProperty.call(TOOLSETS, category)) {
    if (category === "all" && isHero(name)) return true;
    if (toolsetsOf(name).includes(category)) return true;
  }
  const cat = category.replace(/[^a-z0-9_]+/g, "_");
  return name === cat || name.startsWith(cat + "_") || nameTokens.includes(cat);
}

/** Compact parameter summary, for example { address: "string*", chain: "solana|base" }. */
export function compactParams(schema) {
  const out = {};
  if (!schema || typeof schema !== "object" || !schema.properties) return out;
  const req = new Set(Array.isArray(schema.required) ? schema.required : []);
  let n = 0;
  for (const [k, v] of Object.entries(schema.properties)) {
    if (n++ >= 20) {
      out["..."] = "more";
      break;
    }
    let t = "any";
    if (v && Array.isArray(v.enum) && v.enum.length <= 12) t = v.enum.map(String).join("|");
    else if (v && typeof v.type === "string") t = v.type;
    else if (v && Array.isArray(v.type)) t = v.type.join("|");
    out[k] = req.has(k) ? t + "*" : t;
  }
  return out;
}

/**
 * Ranked keyword search over name, title and description. Every query term that matches
 * counts; tools matching more distinct terms rank first, then by weighted score.
 */
export function searchCatalog(tools, { query, category, maxPriceUsd, limit = 10 }) {
  const terms = [...new Set(tokenize(query))].slice(0, 16);
  const joined = terms.join("_");
  const cat = category ? category.trim().toLowerCase() : "";
  const scored = [];
  for (const tool of tools.values()) {
    const name = tool.name.toLowerCase();
    const nameTokens = tokenize(name);
    if (!categoryMatches(cat, name, nameTokens)) continue;
    const price = priceOf(tool);
    if (maxPriceUsd !== undefined && (price === null || price > maxPriceUsd)) continue;
    const title = String(
      (tool.annotations && tool.annotations.title) || tool.title || "",
    ).toLowerCase();
    const desc = String(tool.description || "").toLowerCase();
    let score = 0;
    let matched = 0;
    for (const term of terms) {
      let s = 0;
      if (nameTokens.includes(term)) s += 8;
      else if (name.includes(term)) s += 5;
      if (title.includes(term)) s += 3;
      if (desc.includes(term)) s += 1;
      if (s > 0) matched++;
      score += s;
    }
    if (matched === 0) continue;
    if (name === joined) score += 50;
    else if (joined.includes("_") && name.includes(joined)) score += 10;
    if (isHero(tool.name)) score += 2;
    scored.push({ tool, score, matched, price });
  }
  scored.sort(
    (a, b) => b.matched - a.matched || b.score - a.score || a.tool.name.localeCompare(b.tool.name),
  );
  const results = scored.slice(0, limit).map(({ tool, price }) => {
    const title = (tool.annotations && tool.annotations.title) || tool.title;
    const r = { name: tool.name };
    if (title) r.title = truncate(String(title), 100);
    r.description = cleanDescription(tool.description, title, 240);
    r.price_usd = price;
    r.params = compactParams(tool.inputSchema);
    const ts = toolsetsOf(tool.name);
    if (ts.length) r.toolsets = ts;
    return r;
  });
  return { total: scored.length, results };
}

// Toolset definitions and selection. Each hero tool belongs to exactly one themed toolset;
// a subset is also flagged as "core" (the default). "all" is every hero tool, which is still
// a small curated list and never the full remote catalog.

import { HERO_TOOLS } from "./heroes.mjs";

export const TOOLSETS = Object.freeze({
  core: { title: "Core", summary: "Top hero tools from every set (default)" },
  guards: {
    title: "Pre-Execution Guards",
    summary: "Check tokens, transactions, prompts and payments before acting",
  },
  scraping: {
    title: "Web Scraping and Retrieval",
    summary: "Extract, render, crawl and search the public web",
  },
  watch: {
    title: "Stateful Watch and Delta",
    summary: "Report only what changed since your last check",
  },
  enrichment: {
    title: "B2B and Entity Enrichment",
    summary: "Company profile, pricing, hiring and news from a domain",
  },
  docs: {
    title: "Document OCR and Structured Extraction",
    summary: "OCR, PDF text and table to JSON conversion",
  },
  market: {
    title: "Crypto and On-chain Signals",
    summary: "Whale flows, positions, DEX prices and pool activity",
  },
  all: { title: "All", summary: "Every hero tool from all six sets" },
});

export const TOOLSET_NAMES = Object.freeze(Object.keys(TOOLSETS));
export const THEMED_TOOLSETS = Object.freeze(
  TOOLSET_NAMES.filter((n) => n !== "core" && n !== "all"),
);
export const DEFAULT_TOOLSETS = Object.freeze(["core"]);

const HERO_BY_NAME = new Map(HERO_TOOLS.map((h) => [h.name, h]));

export function getHero(name) {
  return HERO_BY_NAME.get(name);
}

export function isHero(name) {
  return HERO_BY_NAME.has(name);
}

/** Hero tools that belong to one toolset name, in bundled order. */
export function toolsInToolset(name) {
  if (name === "all") return HERO_TOOLS.slice();
  if (name === "core") return HERO_TOOLS.filter((h) => h.core);
  return HERO_TOOLS.filter((h) => h.toolset === name);
}

/** Toolsets a tool is a member of (for example ["core", "guards"]), or [] for non-hero tools. */
export function toolsetsOf(name) {
  const h = HERO_BY_NAME.get(name);
  if (!h) return [];
  return h.core ? ["core", h.toolset] : [h.toolset];
}

/**
 * Parse one or more raw toolset values ("core,guards", "watch") into a list of names.
 * Returns { toolsets, unknown, empty }.
 */
export function parseToolsets(rawValues) {
  const seen = new Set();
  const unknown = [];
  for (const raw of rawValues) {
    for (const part of String(raw).split(",")) {
      const name = part.trim().toLowerCase();
      if (!name) continue;
      if (!Object.prototype.hasOwnProperty.call(TOOLSETS, name)) {
        if (!unknown.includes(name)) unknown.push(name);
        continue;
      }
      seen.add(name);
    }
  }
  return { toolsets: [...seen], unknown, empty: seen.size === 0 && unknown.length === 0 };
}

/** Hero tools selected by a list of toolset names, deduplicated, in bundled order. */
export function selectHeroes(toolsets) {
  const wanted = new Set();
  for (const ts of toolsets) for (const h of toolsInToolset(ts)) wanted.add(h.name);
  return HERO_TOOLS.filter((h) => wanted.has(h.name));
}

// Description cleanup and price formatting.

const BOILERPLATE = [
  // Price with an optional parenthesized payment description or legacy network list.
  /\bPrice(?:\s+is)?\s*:?\s*\$\s?\d+(?:\.\d+)?(?:\s*USDC)?(?:\s+per\s+call)?(?:\s*\([^)]*\))?(?:\s+(?:in\s+)?(?:USDC\s+)?on\s+Base,?\s+Solana,?\s+Polygon,?\s+(?:or\s+|and\s+)?Arbitrum)?\s*\.?/gi,
  // "$0.005 per call."
  /(?:^|\s)\$\s?\d+(?:\.\d+)?\s+per\s+call\s*\.?/gi,
  // Standalone network list in legacy descriptions.
  /\b(?:Paid\s+in\s+)?USDC\s+on\s+Base,?\s+Solana,?\s+Polygon,?\s+(?:or\s+|and\s+)?Arbitrum\s*\.?/gi,
  // The generic disclaimer carries no tool-specific meaning, so it goes.
  /\bInformational\s+data\s+only\s*\.?/gi,
];

// Substantive safety and advice warnings are kept (once each) and survive truncation.
const WARNING_RE =
  /\b(?:Not\s+(?:financial|medical|legal|investment|tax)\s+advice|Not\s+for\s+life-safety\s+decisions|For\s+entertainment\s+and\s+self-reflection\s+only)\s*\.?/gi;

// En dash and em dash, built from char codes so no source file contains them.
const LONG_DASH_RE = new RegExp("[" + String.fromCharCode(0x2013, 0x2014) + "]", "g");

const MAX_DESCRIPTION = 400;

/**
 * Remove repeated price and payment-network boilerplate and the generic "Informational data
 * only." from a remote tool description, and drop a leading "Title: " prefix when it repeats
 * the tool title. Safety and advice warnings are kept, once each, at the end; when the text
 * must be shortened the body is cut, never a warning.
 */
export function cleanDescription(description, title, maxLength = MAX_DESCRIPTION) {
  let s = typeof description === "string" ? description : "";
  s = s.replace(LONG_DASH_RE, "-");
  if (typeof title === "string" && title && s.startsWith(title + ":")) {
    const rest = s.slice(title.length + 1).trim();
    if (rest) s = rest;
  }
  for (const re of BOILERPLATE) s = s.replace(re, " ");
  const warnings = [];
  const seen = new Set();
  s = s.replace(WARNING_RE, (m) => {
    const w = m.replace(/\s+/g, " ").trim().replace(/\.?$/, ".");
    const key = w.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      warnings.push(w);
    }
    return " ";
  });
  s = tidy(s);
  const tail = warnings.join(" ");
  if (!tail) return s.length > maxLength ? truncate(s, maxLength) : s;
  if (!s) return tail;
  const room = maxLength - tail.length - 1;
  if (s.length > room) s = room >= 16 ? truncate(s, room) : "";
  return s ? `${s} ${tail}` : tail;
}

function tidy(text) {
  let s = text.replace(/\s+/g, " ").trim();
  // Fix sentences that ran into the removed boilerplate without punctuation.
  s = s.replace(/\s+([.,;:])/g, "$1").replace(/([.,;:])(?:\s*[.,;:])+/g, "$1");
  s = s.replace(/[,;:\s]+$/, "");
  if (s && !/[.!?)]$/.test(s)) s += ".";
  return s;
}

export function truncate(s, max) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 3);
  const sp = cut.lastIndexOf(" ");
  return (sp > max / 2 ? cut.slice(0, sp) : cut).replace(/[,;:.\s]+$/, "") + "...";
}

/** 0.02 -> "$0.02", 0.0025 -> "$0.0025", 1 -> "$1.00". */
export function formatPrice(price) {
  if (typeof price !== "number" || !Number.isFinite(price) || price < 0) return null;
  let s = price.toFixed(6).replace(/0+$/, "");
  const [whole, frac = ""] = s.split(".");
  s = whole + "." + frac.padEnd(2, "0");
  return "$" + s;
}

/** Price in USD from a remote tool's _meta, 0 for free tools, null when unknown. */
export function priceOf(tool) {
  const meta = tool && typeof tool._meta === "object" && tool._meta ? tool._meta : null;
  if (meta) {
    const p = meta["agents-x402/priceUSD"];
    if (typeof p === "number" && Number.isFinite(p) && p >= 0) return p;
    if (meta["agents-x402/paymentRequired"] === false) return 0;
  }
  if (tool && typeof tool.description === "string" && /\bFree\.?\s*$/i.test(tool.description)) {
    return 0;
  }
  return null;
}

/** Curated description followed by one compact price sentence. */
export function withPrice(description, price) {
  if (price === 0) return description + " Free.";
  const p = formatPrice(price);
  return p ? `${description} ${p} per call.` : description;
}

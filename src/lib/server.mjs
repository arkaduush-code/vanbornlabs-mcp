// Curated MCP server: answers initialize, ping and tools/list locally and forwards tools/call
// to the remote Van Born Labs MCP endpoint with payment headers attached.

import { bundledCatalog, searchCatalog } from "./catalog.mjs";
import { priceOf, withPrice } from "./describe.mjs";
import {
  CALL_TOOL,
  LOCAL_META_TOOLS,
  META_TOOLS,
  RECEIPT_TOOL,
  SEARCH_TOOL,
} from "./meta-tools.mjs";
import {
  LATEST_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
  negotiateVersion,
} from "./protocol.mjs";
import { redact, redactDeep, secretList } from "./redact.mjs";
import { RemoteError } from "./remote.mjs";
import { isHero, selectHeroes } from "./toolsets.mjs";

export { LATEST_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS };
export const TRUST_URL = "https://vanbornlabs.com/trust/";

const DEFAULT_LIST_WAIT_MS = 5000;
const MAX_HEADER_VALUE = 32 * 1024;
const HEADER_VALUE_RE = /^[\x21-\x7e]+$/;
const TOOL_NAME_RE = /^[A-Za-z0-9_.-]{1,128}$/;
const PAYMENT_META_KEYS = ["x402/payment", "x402/paymentSignature"];

const DEFAULT_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

export class RpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

/** Validate a header value: printable ASCII without spaces, bounded length. */
export function validHeaderValue(v) {
  return typeof v === "string" && v.length <= MAX_HEADER_VALUE && HEADER_VALUE_RE.test(v);
}

/** Read credentials from the environment. Invalid values are dropped with a warning. */
export function paymentFromEnv(env, log = () => {}) {
  const out = {};
  const credits = env.VBL_CREDITS_KEY || env.VBL_API_KEY || "";
  if (credits) {
    if (validHeaderValue(credits)) out.credits = credits;
    else log("ignoring VBL_CREDITS_KEY / VBL_API_KEY: not a valid header value");
  }
  const sig = env.VBL_PAYMENT_SIGNATURE || env.X_PAYMENT || "";
  if (sig) {
    if (validHeaderValue(sig)) out.signature = sig;
    else log("ignoring VBL_PAYMENT_SIGNATURE / X_PAYMENT: not a valid header value");
  }
  return out;
}

/**
 * Payment supplied by the client in params._meta["x402/payment"] or
 * params._meta["x402/paymentSignature"]. Strings are sent as-is; objects are sent as
 * base64-encoded JSON, the x402 header encoding.
 */
export function paymentFromMeta(meta) {
  if (!meta || typeof meta !== "object") return undefined;
  for (const key of PAYMENT_META_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(meta, key)) continue;
    const v = meta[key];
    let s;
    if (typeof v === "string") s = v.trim();
    else if (v && typeof v === "object")
      s = Buffer.from(JSON.stringify(v), "utf8").toString("base64");
    if (!validHeaderValue(s)) {
      throw new RpcError(
        -32602,
        `Invalid payment in _meta["${key}"]: expected a header-safe string or an x402 payment object`,
      );
    }
    return s;
  }
  return undefined;
}

/** Header values that must never be echoed back to a client or written to a log. */
export function headerSecrets(headers) {
  return secretList(headers.authorization, headers["payment-signature"], headers["x-payment"]);
}

/** Error object safe to return to a client: configured credential values are masked. */
export function safeRpcError(code, message, data, secrets) {
  const error = { code, message: redact(message, secrets) };
  if (data !== undefined) error.data = redactDeep(data, secrets);
  return error;
}

export function buildCallHeaders(payment, metaSignature) {
  const h = {};
  if (payment.credits) h.authorization = "Bearer " + payment.credits;
  const sig = metaSignature || payment.signature;
  if (sig) {
    h["payment-signature"] = sig;
    h["x-payment"] = sig;
  }
  return h;
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Shape check for tools/call params shared by curated and proxy mode, run before any
 * credential is attached. When present, `arguments` and `_meta` must be plain objects (null
 * is not). Returns the reason as a string, or null when the shape is fine.
 */
export function toolsCallParamsProblem(p) {
  if (typeof p.name !== "string" || !p.name)
    return "Invalid params: tools/call requires params.name as a string";
  if ("arguments" in p && !isPlainObject(p.arguments))
    return "Invalid params: tools/call arguments must be an object";
  if ("_meta" in p && !isPlainObject(p._meta))
    return "Invalid params: tools/call _meta must be an object";
  return null;
}

function textResult(obj, isError = false) {
  const r = {
    content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }],
  };
  if (isError) r.isError = true;
  return r;
}

export function buildInstructions(toolsets) {
  return [
    `Van Born Labs offers 1,500+ live endpoints including Safe Zone pre-execution guards. Loaded toolsets: ${toolsets.join(", ")}.`,
    "The listed tools are a curated subset. Search the remote catalog for free with vbl_search_tools and run a result by exact name with vbl_call_tool.",
    "Pay per call without signup on 6 chains / 7 payment rails. Use x402 USDC on Base, Solana, Arbitrum One, Polygon or Arc Mainnet, USDG on Robinhood Chain, or EURC on Arc Mainnet.",
    'For prepaid billing, set VBL_CREDITS_KEY to a credit key (vblc_). Without payment, a paid call returns the x402 payment requirements in result._meta["x402/error"].',
    "Fair Billing: failed 5xx calls are not charged.",
    `Paid calls carry signed cryptographic receipts, verifiable at ${TRUST_URL} or with vbl_receipt_verify.`,
    "Results are informational data only. Not financial advice.",
  ].join("\n");
}

export class VblMcpServer {
  constructor({
    toolsets,
    client,
    catalog,
    env = {},
    version,
    log = () => {},
    listWaitMs = DEFAULT_LIST_WAIT_MS,
  }) {
    this.toolsets = toolsets;
    this.heroes = selectHeroes(toolsets);
    this.listed = new Set([...this.heroes.map((h) => h.name), ...META_TOOLS.map((m) => m.name)]);
    this.client = client;
    this.catalog = catalog;
    this.payment = paymentFromEnv(env, log);
    // Endpoint query values and password (from VBL_MCP_URL) are masked like credentials.
    this.urlSecrets = (client && client.urlSecrets) || [];
    this.secrets = secretList(headerSecrets(buildCallHeaders(this.payment)), this.urlSecrets);
    // Set by initialize; decides whether stdio accepts JSON-RPC batches.
    this.protocolVersion = null;
    this.version = version;
    this.log = log;
    this.listWaitMs = listWaitMs;
  }

  /** Handle one JSON-RPC message. Returns a response object, or null for notifications. */
  async handle(msg, { signal } = {}) {
    const isRequest = isPlainObject(msg) && Object.prototype.hasOwnProperty.call(msg, "id");
    const id = isRequest ? msg.id : null;
    if (!isPlainObject(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      // Ignore stray responses from the client (we never send requests).
      if (isPlainObject(msg) && ("result" in msg || "error" in msg) && !("method" in msg))
        return null;
      return {
        jsonrpc: "2.0",
        id: validId(id) ? id : null,
        error: { code: -32600, message: "Invalid Request" },
      };
    }
    if (!isRequest) {
      // Notifications (initialized, cancelled, roots/list_changed, ...) need no reply.
      return null;
    }
    if (!validId(id)) {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request: id must be a string or number" },
      };
    }
    try {
      const result = await this.dispatch(msg.method, msg.params, signal);
      return { jsonrpc: "2.0", id, result };
    } catch (err) {
      if (err instanceof RpcError || err instanceof RemoteError) {
        return {
          jsonrpc: "2.0",
          id,
          error: safeRpcError(err.code, err.message, err.data, this.secrets),
        };
      }
      this.log(
        "internal error: " + redact(err && err.stack ? err.stack : String(err), this.secrets),
      );
      return { jsonrpc: "2.0", id, error: { code: -32603, message: "Internal error" } };
    }
  }

  async dispatch(method, params, signal) {
    // Arrays, null and primitives are all rejected: MCP params are always objects.
    if (params !== undefined && !isPlainObject(params)) {
      throw new RpcError(-32602, "Invalid params: params must be an object");
    }
    const p = params || {};
    switch (method) {
      case "initialize":
        return this.initialize(p);
      case "ping":
        return {};
      case "tools/list":
        return { tools: await this.listTools() };
      case "tools/call":
        return await this.callTool(p, signal);
      default:
        throw new RpcError(-32601, `Method not found: ${method}`);
    }
  }

  initialize(p) {
    const requested = p.protocolVersion;
    if (typeof requested !== "string" || !requested) {
      throw new RpcError(-32602, "Invalid params: initialize requires params.protocolVersion");
    }
    const protocolVersion = negotiateVersion(requested);
    this.protocolVersion = protocolVersion;
    // Warm the catalog in the background so tools/list can use live schemas.
    this.catalog.refresh();
    return {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "vanbornlabs", title: "Van Born Labs", version: this.version },
      instructions: buildInstructions(this.toolsets),
    };
  }

  async listTools() {
    const live = await this.catalog.get({ waitMs: this.listWaitMs });
    const tools = this.heroes.map((h) => {
      const remote = live && live.get(h.name);
      const price = remote ? (priceOf(remote) ?? h.priceUSD) : h.priceUSD;
      return {
        name: h.name,
        title: h.title,
        description: withPrice(h.description, price),
        inputSchema:
          remote && isPlainObject(remote.inputSchema) ? remote.inputSchema : h.inputSchema,
        annotations: {
          ...DEFAULT_ANNOTATIONS,
          ...(remote && isPlainObject(remote.annotations) ? remote.annotations : {}),
          title: h.title,
        },
        _meta:
          remote && isPlainObject(remote._meta)
            ? remote._meta
            : { "agents-x402/paymentRequired": price !== 0, "agents-x402/priceUSD": price },
      };
    });
    for (const m of META_TOOLS) {
      const remote = m.name === RECEIPT_TOOL && live ? live.get(m.name) : null;
      const t = {
        name: m.name,
        title: m.title,
        description: m.description,
        inputSchema: m.inputSchema,
        annotations: m.annotations,
      };
      if (remote && isPlainObject(remote.inputSchema)) t.inputSchema = remote.inputSchema;
      tools.push(t);
    }
    return tools;
  }

  async callTool(p, signal) {
    const problem = toolsCallParamsProblem(p);
    if (problem) throw new RpcError(-32602, problem);
    const { name } = p;
    const args = "arguments" in p ? p.arguments : {};
    const metaSig = paymentFromMeta(p._meta);

    if (name === SEARCH_TOOL) return await this.searchTools(args);
    if (name === CALL_TOOL) return await this.callAnyTool(args, p._meta, metaSig, signal);
    if (this.listed.has(name) || isHero(name))
      return await this.forward(name, args, p._meta, metaSig, signal);
    return textResult(
      `Unknown tool "${name}". It is not in the loaded toolsets. Use vbl_search_tools to find a tool, then run it with vbl_call_tool.`,
      true,
    );
  }

  async searchTools(args) {
    const allowed = new Set(["query", "category", "max_price_usd", "limit"]);
    for (const k of Object.keys(args)) {
      if (!allowed.has(k)) return textResult(`Unknown argument "${k}" for vbl_search_tools.`, true);
    }
    const { query, category, max_price_usd: maxPrice } = args;
    const limit = args.limit === undefined ? 10 : args.limit;
    if (typeof query !== "string" || !query.trim() || query.length > 200) {
      return textResult("query must be a non-empty string of at most 200 characters.", true);
    }
    if (!/[A-Za-z0-9]/.test(query))
      return textResult("query must contain at least one letter or digit.", true);
    if (category !== undefined && (typeof category !== "string" || category.length > 64)) {
      return textResult("category must be a string of at most 64 characters.", true);
    }
    if (
      maxPrice !== undefined &&
      (typeof maxPrice !== "number" || !Number.isFinite(maxPrice) || maxPrice < 0)
    ) {
      return textResult("max_price_usd must be a finite number of 0 or more.", true);
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      return textResult("limit must be an integer from 1 to 50.", true);
    }
    // Same bounded wait as tools/list: during an outage, answer from the bundled tools.
    const live = await this.catalog.get({ waitMs: this.listWaitMs });
    const source = live ? this.catalog.state() : "bundled";
    const tools = live || bundledCatalog();
    const { total, results } = searchCatalog(tools, {
      query,
      category,
      maxPriceUsd: maxPrice,
      limit,
    });
    const out = { query, catalog: source, total_matches: total, returned: results.length, results };
    if (source === "bundled")
      out.note =
        "The full catalog is not available right now (unreachable or still loading), so only curated tools were searched. Try again shortly.";
    if (results.length)
      out.next = 'Run a result with vbl_call_tool { "name": "<name>", "arguments": { ... } }.';
    else out.next = "No match. Try fewer or broader keywords.";
    return textResult(out);
  }

  async callAnyTool(args, meta, metaSig, signal) {
    for (const k of Object.keys(args)) {
      if (k !== "name" && k !== "arguments")
        return textResult(`Unknown argument "${k}" for vbl_call_tool.`, true);
    }
    const { name } = args;
    const inner = "arguments" in args ? args.arguments : {};
    if (typeof name !== "string" || !TOOL_NAME_RE.test(name)) {
      return textResult("name must be an exact tool name (letters, digits, _ . -).", true);
    }
    if (LOCAL_META_TOOLS.has(name)) {
      return textResult(`vbl_call_tool cannot call ${name}. Call ${name} directly.`, true);
    }
    if (!isPlainObject(inner)) return textResult("arguments must be an object.", true);
    const live = await this.catalog.get({ waitMs: this.listWaitMs });
    if (live && !live.has(name)) {
      return textResult(
        `No tool named "${name}" in the Van Born Labs catalog. Use vbl_search_tools to find the right name.`,
        true,
      );
    }
    return await this.forward(name, inner, meta, metaSig, signal);
  }

  async forward(name, args, meta, metaSig, signal) {
    const params = { name, arguments: args };
    if (isPlainObject(meta)) params._meta = meta;
    const headers = buildCallHeaders(this.payment, metaSig);
    const resp = await this.client.rpc("tools/call", params, { headers, signal });
    if (resp.error) {
      const e = isPlainObject(resp.error) ? resp.error : {};
      const secrets = secretList(headerSecrets(headers), this.urlSecrets);
      throw new RpcError(
        Number.isInteger(e.code) ? e.code : -32603,
        redact(typeof e.message === "string" ? e.message : "Remote error", secrets),
        redactDeep(e.data, secrets),
      );
    }
    return resp.result;
  }
}

function validId(id) {
  return typeof id === "string" || (typeof id === "number" && Number.isFinite(id));
}

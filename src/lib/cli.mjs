// Command-line entry: flag parsing, --help / --version / --list-toolsets, and server start.

import { readFileSync } from "node:fs";
import { Catalog } from "./catalog.mjs";
import { META_TOOLS } from "./meta-tools.mjs";
import { batchingAllowed, negotiateVersion } from "./protocol.mjs";
import { createProxyHandler } from "./proxy.mjs";
import { endpointSecrets, redact, safeUrlForLog, secretList } from "./redact.mjs";
import { DEFAULT_REMOTE_URL, DEFAULT_TIMEOUT_MS, RemoteClient } from "./remote.mjs";
import { VblMcpServer, buildCallHeaders, headerSecrets, paymentFromEnv } from "./server.mjs";
import { runStdio } from "./stdio.mjs";
import {
  DEFAULT_TOOLSETS,
  TOOLSETS,
  TOOLSET_NAMES,
  parseToolsets,
  toolsInToolset,
} from "./toolsets.mjs";

export const VERSION = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
).version;

export const EXIT_USAGE = 2;

export function helpText() {
  return [
    `@vanbornlabs/mcp ${VERSION}`,
    "Curated MCP server (stdio) for Van Born Labs pay-per-call data and safety tools.",
    "",
    "Usage: npx -y @vanbornlabs/mcp [options]",
    "",
    "Options:",
    "  --toolsets <list>   Comma-separated toolsets to load (default: core). Repeatable.",
    `                      One of: ${TOOLSET_NAMES.join(", ")}`,
    "  --list-toolsets     Print every toolset and its tools, then exit",
    "  --proxy             Pass through the remote listing (use ?toolset=all for all endpoints)",
    "  --version, -v       Print the version and exit",
    "  --help, -h          Print this help and exit",
    "",
    "Environment:",
    "  VBL_TOOLSETS            Same as --toolsets (the flag wins)",
    "  VBL_CREDITS_KEY         Prepaid credit key (vblc_...), sent as Authorization: Bearer",
    "  VBL_API_KEY             Alias for VBL_CREDITS_KEY",
    "  VBL_PAYMENT_SIGNATURE   x402 payment, sent as PAYMENT-SIGNATURE and X-PAYMENT",
    "  X_PAYMENT               Alias for VBL_PAYMENT_SIGNATURE",
    `  VBL_MCP_URL             Remote MCP endpoint (default: ${DEFAULT_REMOTE_URL})`,
    `  VBL_TIMEOUT_MS          Per-request remote timeout in ms (default: ${DEFAULT_TIMEOUT_MS})`,
    "  VBL_PROXY=1             Same as --proxy",
    "  VBL_DEBUG=1             Verbose logs on stderr",
    "",
    "Docs: https://vanbornlabs.com/developers/",
    "",
  ].join("\n");
}

export function listToolsetsText() {
  const lines = [];
  for (const name of TOOLSET_NAMES) {
    const ts = TOOLSETS[name];
    const tools = toolsInToolset(name);
    lines.push(
      `${name}  (${ts.title}, ${tools.length} tools)${name === "core" ? "  [default]" : ""}`,
    );
    lines.push(`  ${ts.summary}`);
    if (name !== "all") for (const t of tools) lines.push(`  - ${t.name}`);
    lines.push("");
  }
  lines.push("Always included: " + META_TOOLS.map((m) => m.name).join(", "));
  lines.push("");
  return lines.join("\n");
}

/** Parse argv into options. Returns { ok: true, opts } or { ok: false, error }. */
export function parseArgs(argv) {
  const opts = {
    help: false,
    version: false,
    listToolsets: false,
    proxy: false,
    toolsetValues: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--version" || a === "-v") opts.version = true;
    else if (a === "--list-toolsets") opts.listToolsets = true;
    else if (a === "--proxy") opts.proxy = true;
    else if (a === "--toolsets" || a === "--toolset") {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--"))
        return { ok: false, error: `${a} needs a value, for example --toolsets core,guards` };
      opts.toolsetValues.push(v);
      i++;
    } else if (a.startsWith("--toolsets=") || a.startsWith("--toolset=")) {
      opts.toolsetValues.push(a.slice(a.indexOf("=") + 1));
    } else {
      return { ok: false, error: `Unknown option: ${a}` };
    }
  }
  return { ok: true, opts };
}

/** Resolve toolsets from flags, then VBL_TOOLSETS, then the default. */
export function resolveToolsets(flagValues, env) {
  let source = "default";
  let values = [];
  if (flagValues.length) {
    source = "--toolsets";
    values = flagValues;
  } else if (typeof env.VBL_TOOLSETS === "string" && env.VBL_TOOLSETS.trim()) {
    source = "VBL_TOOLSETS";
    values = [env.VBL_TOOLSETS];
  } else {
    return { ok: true, toolsets: DEFAULT_TOOLSETS.slice() };
  }
  const { toolsets, unknown, empty } = parseToolsets(values);
  if (unknown.length) {
    return {
      ok: false,
      error: `Unknown toolset${unknown.length > 1 ? "s" : ""} in ${source}: ${unknown.join(", ")}. Valid toolsets: ${TOOLSET_NAMES.join(", ")}`,
    };
  }
  if (empty)
    return {
      ok: false,
      error: `No toolset given in ${source}. Valid toolsets: ${TOOLSET_NAMES.join(", ")}`,
    };
  return { ok: true, toolsets };
}

function truthy(v) {
  return typeof v === "string" && /^(1|true|yes|on)$/i.test(v.trim());
}

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

function remoteUrl(env) {
  const raw =
    env.VBL_MCP_URL && env.VBL_MCP_URL.trim() ? env.VBL_MCP_URL.trim() : DEFAULT_REMOTE_URL;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, error: "VBL_MCP_URL is not a valid URL" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:")
    return { ok: false, error: "VBL_MCP_URL must use http or https" };
  if (u.username || u.password)
    return { ok: false, error: "VBL_MCP_URL must not embed credentials" };
  // Credentials travel with paid calls, so plain http is allowed only for loopback hosts
  // (local tests and development).
  const loopback = LOOPBACK_HOSTS.includes(u.hostname.toLowerCase());
  if (u.protocol === "http:" && !loopback) {
    return {
      ok: false,
      error:
        "VBL_MCP_URL must use https. Plain http is allowed only for localhost, 127.0.0.1 and ::1",
    };
  }
  return { ok: true, url: u.toString() };
}

/**
 * If the batch holds an initialize whose effective (negotiated) version has no batching,
 * return that version for the error message. A requested version that is missing, unknown or
 * unsupported negotiates the latest, which forbids batches. Returns null when the batch has
 * no such initialize.
 */
export function batchInitializeVersion(batch) {
  if (!Array.isArray(batch)) return null;
  for (const m of batch) {
    if (!m || typeof m !== "object" || Array.isArray(m) || m.method !== "initialize") continue;
    const p = m.params;
    const v = negotiateVersion(p && typeof p === "object" ? p.protocolVersion : undefined);
    if (!batchingAllowed(v)) return v;
  }
  return null;
}

function timeoutMs(env) {
  const n = Number(env.VBL_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 100 && n <= 600_000 ? n : DEFAULT_TIMEOUT_MS;
}

/**
 * Run the CLI. Resolves to an exit code. In server mode it resolves when stdin ends.
 * All streams are injectable so tests run in-process.
 */
export async function main({
  argv = process.argv.slice(2),
  env = process.env,
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  fetchImpl,
  listWaitMs,
  catalogRetryMs,
} = {}) {
  const parsed = parseArgs(argv);
  if (!parsed.ok) {
    stderr.write(`vanbornlabs-mcp: ${parsed.error}\nRun with --help for usage.\n`);
    return EXIT_USAGE;
  }
  const { opts } = parsed;
  if (opts.help) {
    stdout.write(helpText());
    return 0;
  }
  if (opts.version) {
    stdout.write(VERSION + "\n");
    return 0;
  }
  if (opts.listToolsets) {
    stdout.write(listToolsetsText());
    return 0;
  }
  const ts = resolveToolsets(opts.toolsetValues, env);
  if (!ts.ok) {
    stderr.write(`vanbornlabs-mcp: ${ts.error}\n`);
    return EXIT_USAGE;
  }
  const url = remoteUrl(env);
  if (!url.ok) {
    stderr.write(`vanbornlabs-mcp: ${url.error}\n`);
    return EXIT_USAGE;
  }

  const debug = truthy(env.VBL_DEBUG);
  // Every log line is scrubbed of configured credentials and of the endpoint query string.
  const quiet = () => {};
  const logSecrets = secretList(
    headerSecrets(buildCallHeaders(paymentFromEnv(env, quiet))),
    endpointSecrets(url.url),
  );
  const log = (m) => stderr.write(`[vanbornlabs-mcp] ${redact(m, logSecrets)}\n`);
  const shownUrl = safeUrlForLog(url.url);
  const dlog = debug ? log : () => {};

  const proxy = opts.proxy || truthy(env.VBL_PROXY);
  const client = new RemoteClient({
    url: url.url,
    timeoutMs: timeoutMs(env),
    userAgent: `@vanbornlabs/mcp/${VERSION}`,
    clientVersion: VERSION,
    fetchImpl,
    // Proxy mode forwards the client's own initialize, so no handshake of our own.
    handshake: !proxy,
  });

  let handler;
  let negotiated;
  if (proxy) {
    dlog(`proxy mode -> ${shownUrl}`);
    const session = {};
    // Until the remote answers, the version the client's initialize negotiates decides the
    // batch rules.
    negotiated = () => session.protocolVersion || session.requestedVersion;
    handler = createProxyHandler({ client, payment: paymentFromEnv(env, log), log, session });
  } else {
    const catalog = new Catalog({
      client,
      log: dlog,
      ...(catalogRetryMs !== undefined ? { retryMs: catalogRetryMs } : {}),
    });
    const server = new VblMcpServer({
      toolsets: ts.toolsets,
      client,
      catalog,
      env,
      version: VERSION,
      log,
      ...(listWaitMs !== undefined ? { listWaitMs } : {}),
    });
    dlog(`toolsets: ${ts.toolsets.join(", ")} (${server.heroes.length} tools) -> ${shownUrl}`);
    negotiated = () => server.protocolVersion;
    handler = (msg, ctx) => server.handle(msg, ctx);
  }
  const batchPolicy = (batch) => {
    const v = negotiated();
    if (!batchingAllowed(v))
      return `Invalid Request: JSON-RPC batches are not supported in MCP protocol version ${v}`;
    const init = batchInitializeVersion(batch);
    if (init !== null)
      return `Invalid Request: JSON-RPC batches are not supported in MCP protocol version ${init}`;
    return null;
  };
  await runStdio({ input: stdin, output: stdout, handler, log, batchPolicy });
  return 0;
}

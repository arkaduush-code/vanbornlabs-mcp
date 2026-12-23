# Van Born Labs MCP

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Glama MCP Server](https://glama.ai/mcp/servers/arkaduush-code/vanbornlabs-mcp/badge)](https://glama.ai/mcp/servers/arkaduush-code/vanbornlabs-mcp)

The Van Born Labs [Model Context Protocol](https://modelcontextprotocol.io) server gives AI agents
access to **1,500+ live endpoints** for Safe Zone pre-execution guards, web scraping, change
monitoring, enrichment, document OCR and on-chain signals.

- **Free discovery.** Start with the compact `core` toolset, filter with `--toolsets` or search
  the full catalog with `find_tool` and `search_tools` on the remote server.
- **Hybrid billing.** Pay per call with x402 stablecoins on **6 chains / 7 payment rails** with
  zero signup, or use a [prepaid credit key](#get-a-credit-key) via `VBL_CREDITS_KEY`.
- **Local setup.** The package runs over stdio with zero runtime dependencies and forwards calls
  to Van Born Labs. Bundled definitions keep listing and search available during an outage.

## Safe Zone pre-execution guards

Before an agent acts, use `go_guard_preflight` for a preflight check, `token_deep_scan` to
assess token risk, `sentinel_chain_tx_preflight` to simulate an EVM transaction and
`sanctions_screen` for sanctions screening. The default local toolset includes
`token_deep_scan` and `sentinel_chain_tx_preflight`. Use catalog search for the other guards.

## Free discovery and routing

On the **remote MCP server**, `find_tool` and `search_tools` search all 1,500+ live endpoints
for free. Use <https://vanbornlabs.com/mcp?toolset=all> to list the full catalog.

In the **local stdio package**, use the free `vbl_search_tools` to search the catalog returned
by the configured remote. Run a result by exact name with `vbl_call_tool`. To search the full
listing from stdio, set `VBL_MCP_URL=https://vanbornlabs.com/mcp?toolset=all`. The local
`--toolsets all` flag lists every curated toolset.

Van Born Labs operates the **[x402warehouse.com](https://x402warehouse.com) Smart Router**.
Discover endpoints and route requests for **$0.00** with
`POST https://x402warehouse.com/api/v2/route`. View
[live public 24h telemetry](https://x402warehouse.com/api/telemetry.json) as JSON.
Paid endpoints still charge their listed price when called.

## x402 payments and prepaid credits

For zero-signup pay-per-call billing, choose a stablecoin and network from the x402 payment
requirements returned by the endpoint. Arc Mainnet supports two payment rails.

| Chain           | Stablecoin | Network ID (CAIP-2)                       |
| --------------- | ---------- | ----------------------------------------- |
| Base            | USDC       | `eip155:8453`                             |
| Solana          | USDC       | `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` |
| Arbitrum One    | USDC       | `eip155:42161`                            |
| Polygon         | USDC       | `eip155:137`                              |
| Robinhood Chain | USDG       | `eip155:4663`                             |
| Arc Mainnet     | USDC, EURC | `eip155:5042`                             |

With a prepaid credit key, calls draw from your balance without a signature for each payment.
**Fair Billing** means failed 5xx calls are not charged (`X-VBL-Charged: false`).
Verify signed receipts at <https://vanbornlabs.com/trust/> or with the free `vbl_receipt_verify`.

## Try it on Glama

- Server listing and MCP Inspector: <https://glama.ai/mcp/servers/arkaduush-code/vanbornlabs-mcp>
- Live Glama connector: <https://glama.ai/mcp/connectors/com.vanbornlabs/data-tools>

## Install

`npx -y @vanbornlabs/mcp` (Node.js 18 or newer). Your MCP client normally starts it for you; see
[Client setup](#client-setup).

## First 60 seconds

No key and no payment needed for this run:

1. **Find a tool.** Run `vbl_search_tools` with a query such as `token risk`. Free.
2. **See what a paid call costs.** Call a guard like `token_deep_scan` without a key. It returns
   the x402 payment requirements (networks, amount, receiver) instead of charging you.
3. **Check a receipt.** Run `vbl_receipt_verify` on a Van Born Labs receipt. Free.

When you are ready for paid calls, pay per call over x402 or [get a credit key](#get-a-credit-key).

## Toolsets

Choose with `--toolsets` or `VBL_TOOLSETS` (default `core`). Combine with commas
(`--toolsets guards,watch`), repeat the flag, or write `--toolsets=guards,watch`.

| Toolset      | Theme                                  | Tools                                                                                                                                                                                                                                                                                                                                            |
| ------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `core`       | Top tools from every set (default)     | `token_deep_scan` `sentinel_chain_tx_preflight` `sentinel_guard_skill_and_prompt_screen` `sentinel_guard_budget_circuit` `x402_payment_preflight` `se_web_extract` `se_web_render` `se_web_search` `web_to_markdown` `sw_watch_page_delta` `sw_watch_pricing_delta` `se_enrich_company_bundle` `doc_ocr` `doc_pdf_to_text` `whale_activity_feed` |
| `guards`     | Pre-Execution Guards                   | `token_deep_scan` `sentinel_chain_tx_preflight` `safety_wallet_tx_presign_guard` `sentinel_guard_skill_and_prompt_screen` `safety_ai_prompt_injection_scan` `sentinel_guard_budget_circuit` `x402_payment_preflight` `sanctions_crypto_address_screen`                                                                                           |
| `scraping`   | Web Scraping and Retrieval             | `se_web_extract` `se_web_render` `se_web_crawl` `se_web_search` `se_web_text` `web_to_markdown` `page_metadata`                                                                                                                                                                                                                                  |
| `watch`      | Stateful Watch and Delta               | `sw_watch_page_delta` `sw_watch_pricing_delta` `sw_watch_dns_ssl_delta` `sw_watch_feed_delta` `sw_watch_wallet_delta` `sw_watch_json_delta`                                                                                                                                                                                                      |
| `enrichment` | B2B and Entity Enrichment              | `se_enrich_company_profile` `se_enrich_company_bundle` `se_enrich_batch_qualify` `se_enrich_pricing_plans` `se_enrich_careers_hiring` `se_enrich_competitors_positioning` `se_enrich_news_signals` `se_enrich_github_signals` `se_enrich_local_business`                                                                                         |
| `docs`       | Document OCR and Structured Extraction | `doc_ocr` `doc_pdf_to_text` `etl_markdown_table_to_json` `tool_csv_json_converter` `tool_csv_data_profiler`                                                                                                                                                                                                                                      |
| `market`     | Crypto and On-chain Signals            | `whale_activity_feed` `whale_wallet_profile` `hyperliquid_whale_positions` `hyperliquid_liquidation_map` `crypto_evm_dex_spot_price` `crypto_oracle_dex_divergence` `markets_screen`                                                                                                                                                             |
| `all`        | Every curated tool from all six sets   | All of the above (still curated, not the full catalog)                                                                                                                                                                                                                                                                                           |

`npx -y @vanbornlabs/mcp --list-toolsets` prints the current lists. Live prices appear in each
tool description and in search results.

<details>
<summary>What each tool does</summary>

| Tool                                     | What it does                                                                      |
| ---------------------------------------- | --------------------------------------------------------------------------------- |
| `token_deep_scan`                        | Solana or Base token risk verdict with evidence: authorities, holders, LP, launch |
| `sentinel_chain_tx_preflight`            | Simulate an EVM transaction and flag risky token approvals before sending         |
| `safety_wallet_tx_presign_guard`         | Pre-sign EVM check: decoded call, approvals, OFAC match, sign recommendation      |
| `sentinel_guard_skill_and_prompt_screen` | Screen prompts and MCP skill manifests for injection before loading them          |
| `safety_ai_prompt_injection_scan`        | Scan untrusted text for prompt injection, hidden Unicode and exfil links          |
| `sentinel_guard_budget_circuit`          | Agent spend velocity limits and repeated-action loop breaker                      |
| `x402_payment_preflight`                 | Check an x402 challenge (network, USDC, amount, payee) before signing             |
| `sanctions_crypto_address_screen`        | Screen an EVM, Solana, Bitcoin or Tron address against OFAC SDN identifiers       |
| `se_web_extract`                         | Typed fields from a page by CSS selector, plus JSON-LD                            |
| `se_web_render`                          | Render a JavaScript page in headless Chromium, return Markdown and text           |
| `se_web_crawl`                           | Crawl up to 15 same-origin pages as Markdown and text                             |
| `se_web_search`                          | One query across Wikipedia, Wikidata and arXiv, merged results                    |
| `se_web_text`                            | Clean article text with title, author and word count                              |
| `web_to_markdown`                        | Public URL to article Markdown with metadata                                      |
| `page_metadata`                          | Title, meta, canonical, robots, Open Graph, JSON-LD types, H1s, hreflang          |
| `sw_watch_page_delta`                    | Text changes on a page since your last check, optionally by selector              |
| `sw_watch_pricing_delta`                 | Added, removed or repriced plans on a pricing page                                |
| `sw_watch_dns_ssl_delta`                 | DNS record and TLS certificate changes for a domain                               |
| `sw_watch_feed_delta`                    | Only the new RSS, Atom or JSON Feed items                                         |
| `sw_watch_wallet_delta`                  | Balance and transaction count changes for a Base, Ethereum or Solana wallet       |
| `sw_watch_json_delta`                    | Added, removed and changed fields in a JSON API response                          |
| `se_enrich_company_profile`              | Company identity, brand details and official pages from a domain                  |
| `se_enrich_company_bundle`               | One-call company overview: profile, pricing, hiring, positioning                  |
| `se_enrich_batch_qualify`                | Score a batch of domains against your keywords and required pages                 |
| `se_enrich_pricing_plans`                | Plan prices, billing cycles and sales channels                                    |
| `se_enrich_careers_hiring`               | Open roles by department and remote availability                                  |
| `se_enrich_competitors_positioning`      | Comparisons, integrations and customer stories                                    |
| `se_enrich_news_signals`                 | Recent company headlines and SEC filings                                          |
| `se_enrich_github_signals`               | GitHub organization activity and language use                                     |
| `se_enrich_local_business`               | Local business address, opening hours and public contact channels                 |
| `doc_ocr`                                | OCR a PNG or JPEG: text, confidence and line boxes                                |
| `doc_pdf_to_text`                        | Per-page PDF text, headings and metadata, up to 50 pages                          |
| `etl_markdown_table_to_json`             | Markdown pipe tables to typed JSON rows                                           |
| `tool_csv_json_converter`                | CSV to JSON and back, with delimiter detection                                    |
| `tool_csv_data_profiler`                 | CSV column types, missing values, duplicates and outliers                         |
| `whale_activity_feed`                    | Large trades and transfers on Hyperliquid, Ethereum and Base, pollable            |
| `whale_wallet_profile`                   | Large wallet profile: positions, fills, balances, OFAC flag                       |
| `hyperliquid_whale_positions`            | Long and short notional of the largest Hyperliquid accounts                       |
| `hyperliquid_liquidation_map`            | Liquidation USD per price band from real large-account positions                  |
| `crypto_evm_dex_spot_price`              | Pair spot price from the deepest DEX pool on four EVM chains                      |
| `crypto_oracle_dex_divergence`           | Oracle price against DEX spot, flags deviations over 100 bps                      |
| `markets_screen`                         | Screen USDC pool activity on Base or Ethereum by volume, depth or change          |

</details>

## Meta tools

Always listed, whatever toolsets you pick.

| Tool                 | Purpose                                                                                                                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vbl_search_tools`   | Ranked keyword search of the remote catalog. `query`, optional `category` (toolset or name prefix), `max_price_usd`, `limit` (default 10, max 50). Free.                                     |
| `vbl_call_tool`      | Run any catalog tool by exact name: `{ "name": "...", "arguments": { ... } }`. Returns the result unchanged, payment requirements included. Can run any tool, so it is not marked read-only. |
| `vbl_receipt_verify` | Verify a signed Van Born Labs receipt. Free.                                                                                                                                                 |

The catalog is fetched on first use and cached for an hour. If it is slow or unreachable,
search answers within about 5 seconds from the bundled curated tools.

## Client setup

**Claude Desktop** (`claude_desktop_config.json`), **Cursor** (`~/.cursor/mcp.json`) and
**Windsurf** (`~/.codeium/windsurf/mcp_config.json`) share one shape:

```json
{
  "mcpServers": {
    "vanbornlabs": {
      "command": "npx",
      "args": ["-y", "@vanbornlabs/mcp", "--toolsets", "core"],
      "env": { "VBL_CREDITS_KEY": "vblc_YOUR_KEY_HERE" }
    }
  }
}
```

**Claude Code:**

```bash
claude mcp add vanbornlabs -- npx -y @vanbornlabs/mcp
claude mcp add vanbornlabs -e VBL_CREDITS_KEY=vblc_YOUR_KEY_HERE -- npx -y @vanbornlabs/mcp --toolsets core,guards
```

**VS Code** (`.vscode/mcp.json`). An `${input:...}` prompt keeps the key out of the file:

```json
{
  "servers": {
    "vanbornlabs": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@vanbornlabs/mcp"],
      "env": { "VBL_CREDITS_KEY": "${input:vblCreditsKey}" }
    }
  }
}
```

The credit key is optional. Without it, paid tools answer with x402 payment requirements.

## Get a credit key

A prepaid credit key (`vblc_...`) lets your agent make paid calls without signing a payment each
time. Calls draw down the key's balance.

- **Packs.** $10, $50 or $250 (`packId` `"10"`, `"50"` or `"250"`).
- **Buy or top up** with USDC over x402. Include `Authorization: Bearer vblc_...` to top up an
  existing key; leave it out to get a new one.

  ```bash
  curl -X POST https://vanbornlabs.com/api/x402/v1/credits/packs/topup \
    -H "Content-Type: application/json" \
    -d '{"packId":"10"}'
  ```

- **Check the balance** (free):

  ```bash
  curl https://vanbornlabs.com/api/x402/v1/credits/balance \
    -H "Authorization: Bearer vblc_YOUR_KEY_HERE"
  ```

- **Use the key.** Set `VBL_CREDITS_KEY=vblc_YOUR_KEY_HERE` in your MCP client config (see
  [Client setup](#client-setup)), or send `Authorization: Bearer vblc_YOUR_KEY_HERE` on direct
  HTTP calls.

More at <https://vanbornlabs.com/credits/> and <https://vanbornlabs.com/developers/>.

## Environment variables

| Variable                | Purpose                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| `VBL_TOOLSETS`          | Toolsets to load, comma-separated. Default `core`. `--toolsets` wins.                           |
| `VBL_CREDITS_KEY`       | Prepaid credit key (`vblc_...`), sent as `Authorization: Bearer`. Alias `VBL_API_KEY`.          |
| `VBL_PAYMENT_SIGNATURE` | x402 payment, sent as `PAYMENT-SIGNATURE` and `X-PAYMENT`. Alias `X_PAYMENT`.                   |
| `VBL_MCP_URL`           | Remote endpoint. Default `https://vanbornlabs.com/mcp`. Must be https (http only for loopback). |
| `VBL_TIMEOUT_MS`        | Per-request remote timeout in ms. Default `60000`.                                              |
| `VBL_PROXY`             | `1` for the transparent bridge mode (same as `--proxy`).                                        |
| `VBL_DEBUG`             | `1` for verbose logs on stderr.                                                                 |

Credentials go only with `tools/call` (in every mode), never with `initialize`, `tools/list` or
catalog requests. They are never logged, and remote error bodies are never echoed back.

## Payment handling

The remote decides whether a call needs payment. In order of precedence:

1. **Per-call payment from the client.** Put a signed payment in `params._meta["x402/payment"]`
   (or `"x402/paymentSignature"`). Strings are sent as-is, objects as base64 JSON, in the
   `PAYMENT-SIGNATURE` and `X-PAYMENT` headers. This wins over `VBL_PAYMENT_SIGNATURE`.
2. **Environment.** `VBL_PAYMENT_SIGNATURE` for x402, `VBL_CREDITS_KEY` for prepaid credits.
3. **Nothing set.** A paid tool returns `isError: true` with the x402 requirements (networks,
   amount, receiver) in `result._meta["x402/error"]`, passed through unchanged so an x402-aware
   client can pay and retry.

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "token_deep_scan",
    "arguments": { "address": "<token address>" },
    "_meta": { "x402/payment": "<signed x402 payment>" }
  }
}
```

## Native remote option

Streamable HTTP clients can connect to `https://vanbornlabs.com/mcp` for the default toolset
or `https://vanbornlabs.com/mcp?toolset=all` for the full catalog. To pass the remote listing
through stdio unchanged, run with `--proxy` or `VBL_PROXY=1`.

## Command line

`npx -y @vanbornlabs/mcp [--toolsets <list>] [--proxy]`, plus `--list-toolsets`, `--version` and
`--help`. Only JSON-RPC goes to stdout; logs go to stderr. Requests run concurrently. JSON-RPC
batches are accepted only for protocol versions 2024-11-05 and 2025-03-26, as the MCP spec
requires. An initialize that asks for an unknown or unsupported version negotiates the latest
version, so batches are rejected then too. Unknown toolset names exit with code 2.

## Links

- Developer docs: <https://vanbornlabs.com/developers/>
- Credits: <https://vanbornlabs.com/credits/>
- Glama server: <https://glama.ai/mcp/servers/arkaduush-code/vanbornlabs-mcp>
- Glama connector: <https://glama.ai/mcp/connectors/com.vanbornlabs/data-tools>
- Receipts and trust: <https://vanbornlabs.com/trust/>
- OpenAPI: <https://vanbornlabs.com/openapi.json>
- x402 discovery: <https://vanbornlabs.com/.well-known/x402>
- Remote MCP endpoint: <https://vanbornlabs.com/mcp>

Results are informational data only. Not financial advice. License: MIT, see [LICENSE](LICENSE).

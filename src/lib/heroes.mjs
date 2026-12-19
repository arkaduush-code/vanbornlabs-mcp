// Bundled curated hero tool definitions. These are the offline fallback used when the
// remote catalog cannot be reached. Live inputSchema, annotations and price replace them
// whenever the remote tools/list is available. Names match remote tool names 1:1.

export const HERO_TOOLS = [
  {
    name: "token_deep_scan",
    toolset: "guards",
    core: true,
    title: "Token Deep Scan",
    description:
      "Deep risk scan of a Solana or Base token: verdict and risk score with evidence for every flag, mint and freeze authority, sell and tax simulation on Base, top holders, snipers, bundled launch buys, early buyers still holding, same-funder wallet clusters, LP burn and creator launch history.",
    priceUSD: 0.02,
    inputSchema: {
      type: "object",
      properties: {
        address: {
          type: "string",
          description: "Token mint (Solana) or token contract (Base)",
        },
        chain: {
          type: "string",
          enum: ["solana", "base"],
          description: "solana or base (auto-detected from the address when omitted)",
        },
        early_buyers: {
          type: "number",
          description: "How many first buyers to list (10-100, default 50)",
        },
      },
      required: ["address"],
    },
  },
  {
    name: "sentinel_chain_tx_preflight",
    toolset: "guards",
    core: true,
    title: "EVM Transaction Preflight",
    description:
      "Simulate an EVM transaction on Base, Arbitrum, Polygon or Ethereum before sending it and flag risky token approvals.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          enum: ["base", "arbitrum", "polygon", "ethereum"],
          description: "chain",
        },
        from: {
          type: "string",
          description: "from",
        },
        to: {
          type: "string",
          description: "to",
        },
        data: {
          type: "string",
          description: "Hex calldata, max 64 KB.",
        },
        value_wei: {
          type: "string",
          description: "Decimal wei.",
        },
      },
      required: ["chain", "to"],
    },
  },
  {
    name: "safety_wallet_tx_presign_guard",
    toolset: "guards",
    core: false,
    title: "Wallet Pre-Sign Guard",
    description:
      "Pre-sign check for an EVM transaction on Base, Arbitrum or Optimism: decodes the call, detects approvals and permits, flags unlimited grants, checks spender and target contracts and OFAC SDN matches, then recommends DO_NOT_SIGN, REVIEW or NO_SIGNALS_FOUND.",
    priceUSD: 0.025,
    inputSchema: {
      type: "object",
      properties: {
        chain_id: {
          type: "number",
          description: "chain id",
        },
        from_address: {
          type: "string",
          description: "from address",
        },
        to_address: {
          type: "string",
          description: "to address",
        },
        data: {
          type: "string",
          description: "data",
        },
        value_wei: {
          type: "string",
          description: "value wei",
        },
      },
      required: ["chain_id", "from_address", "to_address", "data"],
    },
  },
  {
    name: "sentinel_guard_skill_and_prompt_screen",
    toolset: "guards",
    core: true,
    title: "Prompt and Skill Screen",
    description:
      "Screen agent prompts and MCP skill manifests for injection attacks before your agent loads them.",
    priceUSD: 0.005,
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Prompt, message or tool output to screen.",
        },
        skill_manifest: {
          type: "object",
          description:
            "MCP manifest. Up to 20,000 nodes, 50,000 characters per string and 400,000 total.",
        },
        strict: {
          type: "boolean",
          description: "Lower block thresholds.",
        },
      },
    },
  },
  {
    name: "safety_ai_prompt_injection_scan",
    toolset: "guards",
    core: false,
    title: "Prompt Injection Scan",
    description:
      "Scan untrusted text (web page, email, document or tool output) for prompt injection before it reaches a model: instruction override, role hijack, exfiltration directives, hidden Unicode and BiDi tricks and markdown exfil URLs, with a verdict.",
    priceUSD: 0.005,
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "text",
        },
        context_role: {
          type: "string",
          enum: ["user", "web_page", "document", "email", "tool_output", "code"],
          description: "context role",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "sentinel_guard_budget_circuit",
    toolset: "guards",
    core: true,
    title: "Agent Budget Circuit Breaker",
    description:
      "Spend velocity and loop circuit breaker for agents: check per-minute and per-hour budget limits and detect repeated identical actions.",
    priceUSD: 0.003,
    inputSchema: {
      type: "object",
      properties: {
        agent_id: {
          type: "string",
          description: "Stable id of the agent or run.",
        },
        action_hash: {
          type: "string",
          description: "Hash of the intended action.",
        },
        estimated_cost_usd: {
          type: "number",
          description: "Cost of the intended action.",
        },
        max_per_minute_usd: {
          type: "number",
          description: "Rolling 60 s limit (default 1).",
        },
        max_per_hour_usd: {
          type: "number",
          description: "Rolling 60 min limit (default 10).",
        },
        max_repeat_calls: {
          type: "number",
          description: "max_repeat_calls",
        },
        record: {
          type: "boolean",
          description: "Record the action if allowed.",
        },
      },
      required: ["agent_id"],
    },
  },
  {
    name: "x402_payment_preflight",
    toolset: "guards",
    core: true,
    title: "x402 Payment Preflight",
    description:
      "Check an x402 (v1 or v2) payment challenge before your agent signs: network, official USDC contract, EIP-712 domain, amount against your limit, timeout, HTTPS resource and an OFAC-screened receiver. Returns OK_TO_PAY, REVIEW or DO_NOT_PAY. Never signs anything.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        challenge: {
          type: "object",
          description: "The 402 response body (JSON) or the base64 PAYMENT-REQUIRED header value",
        },
        policy: {
          type: "object",
          description:
            "Optional: {max_amount_usd, allowed_networks:[caip2], allowed_pay_to:[addresses]}",
        },
      },
      required: ["challenge"],
    },
  },
  {
    name: "sanctions_crypto_address_screen",
    toolset: "guards",
    core: false,
    title: "Sanctions Address Screen",
    description:
      "Check an EVM, Solana, Bitcoin or Tron address against OFAC SDN digital currency address identifiers.",
    priceUSD: 0.004,
    inputSchema: {
      type: "object",
      properties: {
        address: {
          type: "string",
          description: "address",
        },
        chain: {
          type: "string",
          description: "chain",
        },
      },
      required: ["address"],
    },
  },
  {
    name: "se_web_extract",
    toolset: "scraping",
    core: true,
    title: "Web Field Extract",
    description: "Extract typed fields from a web page by CSS selector, plus any JSON-LD.",
    priceUSD: 0.006,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http(s) URL",
        },
        fields: {
          type: "object",
          description: "Map of output field name to a CSS selector spec (1 to 30 fields)",
        },
        include_jsonld: {
          type: "boolean",
          description: "Also return JSON-LD structured data blocks",
        },
      },
      required: ["url", "fields"],
    },
  },
  {
    name: "se_web_render",
    toolset: "scraping",
    core: true,
    title: "JavaScript Page Render",
    description:
      "Render a JavaScript-heavy page in headless Chromium and return clean Markdown and text.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http(s) URL",
        },
        wait_until: {
          type: "string",
          enum: ["domcontentloaded", "load", "networkidle2"],
          description: "Page load event to wait for before reading the DOM",
        },
        timeout_ms: {
          type: "number",
          description: "Navigation timeout in milliseconds (2000 to 15000)",
        },
        include_html: {
          type: "boolean",
          description: "Also return the rendered HTML (capped at 500000 chars)",
        },
        max_chars: {
          type: "number",
          description: "Maximum characters of Markdown and of text to return",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "se_web_crawl",
    toolset: "scraping",
    core: false,
    title: "Same-Site Crawl",
    description: "Crawl up to 15 same-origin pages and return each as Markdown and text.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http(s) URL",
        },
        max_pages: {
          type: "number",
          description: "Maximum pages to return, seed included (1 to 15)",
        },
        max_depth: {
          type: "number",
          description: "Maximum link depth from the seed page (0 to 3)",
        },
        path_prefix: {
          type: "string",
          description: "Only follow links whose path starts with this prefix, e.g. /docs/",
        },
        include_markdown: {
          type: "boolean",
          description: "Return Markdown for each page",
        },
        max_chars_per_page: {
          type: "number",
          description: "Maximum characters of Markdown and of text per page",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "se_web_search",
    toolset: "scraping",
    core: true,
    title: "Knowledge Search",
    description:
      "Search Wikipedia, Wikidata and arXiv with one query and get a single merged result list.",
    priceUSD: 0.004,
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search terms (1 to 300 characters)",
        },
        limit: {
          type: "number",
          description: "Maximum merged results to return (1 to 20)",
        },
        sources: {
          type: "array",
          description: "Sources to query; only sources enabled on this server are used",
        },
        fresh: {
          type: "boolean",
          description: "Skip the 15 minute result cache and query sources live",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "se_web_text",
    toolset: "scraping",
    core: false,
    title: "Readable Article Text",
    description:
      "Get clean readable article text from a web page with title, author and word count.",
    priceUSD: 0.003,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http(s) URL",
        },
        max_chars: {
          type: "number",
          description: "Maximum characters of text to return",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "web_to_markdown",
    toolset: "scraping",
    core: true,
    title: "Web to Markdown",
    description:
      "Convert a public URL into article Markdown with author, language, word count and optional links.",
    priceUSD: 0.004,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "url",
        },
        include_links: {
          type: "boolean",
          description: "include links",
        },
        max_chars: {
          type: "number",
          description: "max chars",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "page_metadata",
    toolset: "scraping",
    core: false,
    title: "Page Metadata and Open Graph",
    description:
      "Read the title, meta description, canonical URL, robots, Open Graph and Twitter Card tags, JSON-LD types, favicon, H1s and hreflang of a public page.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public page URL (https:// added if missing)",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "sw_watch_page_delta",
    toolset: "watch",
    core: true,
    title: "Page Change Watch",
    description:
      "Detect text changes on a web page since your last check, optionally scoped to a CSS selector.",
    priceUSD: 0.002,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http(s) URL",
        },
        selector: {
          type: "string",
          description: "Optional simple selector: tag, #id, .class or tag.class",
        },
        watch_key: {
          type: "string",
          description: "Optional label that keeps a separate watch state for the same target",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "sw_watch_pricing_delta",
    toolset: "watch",
    core: true,
    title: "Pricing Change Watch",
    description: "Detect added, removed or repriced plans on a pricing page since your last check.",
    priceUSD: 0.003,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http(s) URL",
        },
        watch_key: {
          type: "string",
          description: "Optional label that keeps a separate watch state for the same target",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "sw_watch_dns_ssl_delta",
    toolset: "watch",
    core: false,
    title: "DNS and TLS Change Watch",
    description:
      "Detect DNS record and TLS certificate changes for a domain since your last check.",
    priceUSD: 0.002,
    inputSchema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          description: "Public hostname, e.g. example.com (no IPs or internal names)",
        },
        watch_key: {
          type: "string",
          description: "Optional label that keeps a separate watch state for the same target",
        },
      },
      required: ["domain"],
    },
  },
  {
    name: "sw_watch_feed_delta",
    toolset: "watch",
    core: false,
    title: "Feed New Items Watch",
    description: "Return only the RSS, Atom or JSON Feed items that are new since your last check.",
    priceUSD: 0.002,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http(s) URL",
        },
        watch_key: {
          type: "string",
          description: "Optional label that keeps a separate watch state for the same target",
        },
        max_items: {
          type: "number",
          description: "Most new items to return (1 to 100, default 25)",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "sw_watch_wallet_delta",
    toolset: "watch",
    core: false,
    title: "Wallet Change Watch",
    description:
      "Detect balance and transaction count changes for a Base, Ethereum or Solana wallet since your last check.",
    priceUSD: 0.003,
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          enum: ["base", "ethereum", "solana"],
          description: "Chain",
        },
        address: {
          type: "string",
          description: "EVM 0x address (base, ethereum) or base58 Solana address",
        },
        watch_key: {
          type: "string",
          description: "Optional label that keeps a separate watch state for the same target",
        },
      },
      required: ["chain", "address"],
    },
  },
  {
    name: "sw_watch_json_delta",
    toolset: "watch",
    core: false,
    title: "JSON API Change Watch",
    description:
      "Detect added, removed and changed fields in a JSON API response since your last check.",
    priceUSD: 0.002,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http(s) URL",
        },
        selector: {
          type: "string",
          description: "Optional dot path into the JSON, e.g. data.rates.USD or items.0.price",
        },
        watch_key: {
          type: "string",
          description: "Optional label that keeps a separate watch state for the same target",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "se_enrich_company_profile",
    toolset: "enrichment",
    core: false,
    title: "Company Profile",
    description:
      "Company identity from a domain: brand details and official company pages and links.",
    priceUSD: 0.008,
    inputSchema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          description: "Company website domain, e.g. example.com",
        },
      },
      required: ["domain"],
    },
  },
  {
    name: "se_enrich_company_bundle",
    toolset: "enrichment",
    core: true,
    title: "Company Overview Bundle",
    description:
      "One-call company overview from a domain: profile, pricing, hiring and positioning signals combined.",
    priceUSD: 0.02,
    inputSchema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          description: "Company website domain, e.g. example.com",
        },
      },
      required: ["domain"],
    },
  },
  {
    name: "se_enrich_batch_qualify",
    toolset: "enrichment",
    core: false,
    title: "Batch Company Qualify",
    description: "Score a batch of company domains against your keywords and required pages.",
    priceUSD: 0.015,
    inputSchema: {
      type: "object",
      properties: {
        domains: {
          type: "array",
          description: "Company website domains to check (1 to 10)",
        },
        icp: {
          type: "object",
          description: "Ideal customer profile rules used to score each domain",
        },
      },
      required: ["domains"],
    },
  },
  {
    name: "se_enrich_pricing_plans",
    toolset: "enrichment",
    core: false,
    title: "Company Pricing Plans",
    description: "Find plan prices, billing cycles and sales channels for a company.",
    priceUSD: 0.008,
    inputSchema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          description: "Company website domain, e.g. example.com",
        },
        pricing_url: {
          type: "string",
          description: "Pricing page URL to read instead of auto-discovery",
        },
      },
      required: ["domain"],
    },
  },
  {
    name: "se_enrich_careers_hiring",
    toolset: "enrichment",
    core: false,
    title: "Company Hiring Signals",
    description: "Count open roles at a company by department and remote availability.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          description: "Company website domain, e.g. example.com",
        },
        careers_url: {
          type: "string",
          description: "Careers or jobs page URL to read instead of auto-discovery",
        },
      },
      required: ["domain"],
    },
  },
  {
    name: "se_enrich_competitors_positioning",
    toolset: "enrichment",
    core: false,
    title: "Company Positioning",
    description: "Find product comparisons, integrations and customer stories for a company.",
    priceUSD: 0.012,
    inputSchema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          description: "Company website domain, e.g. example.com",
        },
      },
      required: ["domain"],
    },
  },
  {
    name: "se_enrich_news_signals",
    toolset: "enrichment",
    core: false,
    title: "Company News and Filings",
    description: "Collect recent company headlines and SEC filings.",
    priceUSD: 0.012,
    inputSchema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          description: "Company website domain, e.g. example.com",
        },
        company_name: {
          type: "string",
          description: "Company name for the news search (default from domain)",
        },
        ticker: {
          type: "string",
          description: "Stock ticker to add SEC filings, e.g. AAPL",
        },
        limit: {
          type: "number",
          description: "Maximum news items to return (1 to 30)",
        },
      },
      required: ["domain"],
    },
  },
  {
    name: "se_enrich_github_signals",
    toolset: "enrichment",
    core: false,
    title: "GitHub Organization Signals",
    description: "Measure GitHub organization repository activity and language use.",
    priceUSD: 0.008,
    inputSchema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          description: "Company website domain, e.g. example.com",
        },
        org: {
          type: "string",
          description: "GitHub organization login, e.g. github",
        },
      },
    },
  },
  {
    name: "se_enrich_local_business",
    toolset: "enrichment",
    core: false,
    title: "Local Business Details",
    description: "Find a local business address, opening hours and public contact channels.",
    priceUSD: 0.006,
    inputSchema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          description: "Company website domain, e.g. example.com",
        },
        url: {
          type: "string",
          description: "Business page URL to read (use instead of domain)",
        },
      },
    },
  },
  {
    name: "doc_ocr",
    toolset: "docs",
    core: true,
    title: "Image OCR",
    description:
      "OCR a PNG or JPEG image (base64 or URL): recognized text, confidence and pixel boxes per line.",
    priceUSD: 0.008,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "url",
        },
        image_base64: {
          type: "string",
          description: "image base64",
        },
        lang: {
          type: "string",
          enum: ["eng", "pol", "deu", "spa", "fra"],
          description: "lang",
        },
      },
    },
  },
  {
    name: "doc_pdf_to_text",
    toolset: "docs",
    core: true,
    title: "PDF to Text",
    description:
      "Extract per-page text, Markdown headings and document metadata from a PDF (base64 or URL), up to 50 pages per call.",
    priceUSD: 0.005,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "url",
        },
        pdf_base64: {
          type: "string",
          description: "pdf base64",
        },
        pages: {
          type: "string",
          description: "pages",
        },
      },
    },
  },
  {
    name: "etl_markdown_table_to_json",
    toolset: "docs",
    core: false,
    title: "Markdown Table to JSON",
    description: "Convert Markdown pipe tables into typed JSON rows.",
    priceUSD: 0.003,
    inputSchema: {
      type: "object",
      properties: {
        markdown_text: {
          type: "string",
          description: "markdown text",
        },
      },
      required: ["markdown_text"],
    },
  },
  {
    name: "tool_csv_json_converter",
    toolset: "docs",
    core: false,
    title: "CSV and JSON Converter",
    description:
      "Convert CSV to JSON or JSON to CSV with delimiter detection and safe handling of codes.",
    priceUSD: 0.005,
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Text. Up to 204800 UTF-8 bytes",
        },
        direction: {
          type: "string",
          enum: ["csvToJson", "jsonToCsv"],
          description: "Direction. One of csvToJson, jsonToCsv",
        },
        header: {
          type: "boolean",
          description: "Header",
        },
        delimiter: {
          type: "string",
          enum: [",", "tab", ";", "|"],
          description: "Delimiter. One of ,, tab, ;, |",
        },
        guard: {
          type: "boolean",
          description: "Guard",
        },
        types: {
          type: "string",
          enum: ["infer", "string"],
          description: "Types. One of infer, string",
        },
        indent: {
          type: "number",
          description: "Indent. 0 to 4",
        },
      },
      required: ["text", "direction"],
    },
  },
  {
    name: "tool_csv_data_profiler",
    toolset: "docs",
    core: false,
    title: "CSV Data Profiler",
    description: "Profile a CSV file: column types, missing values, duplicates and outliers.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        csv: {
          type: "string",
          description: "Csv. Up to 204800 UTF-8 bytes",
        },
        header: {
          type: "boolean",
          description: "Header",
        },
        delimiter: {
          type: "string",
          enum: [",", "tab", ";", "|"],
          description: "Delimiter. One of ,, tab, ;, |",
        },
      },
      required: ["csv"],
    },
  },
  {
    name: "whale_activity_feed",
    toolset: "market",
    core: true,
    title: "Whale Activity Feed",
    description:
      "Live feed of large crypto trades and transfers: 100k+ USD taker trades on the most active Hyperliquid perpetuals and 250k+ USD stablecoin, WETH and WBTC transfers on Ethereum and Base. Poll with since to get only new events.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          enum: ["all", "hyperliquid", "onchain"],
          description: "all (default), hyperliquid or onchain",
        },
        coin: {
          type: "string",
          description: "Perpetual market ticker on Hyperliquid, e.g. BTC, ETH, SOL, HYPE",
        },
        chain: {
          type: "string",
          enum: ["base", "ethereum"],
          description: "On-chain filter: base or ethereum",
        },
        min_usd: {
          type: "number",
          description: "Minimum event size in USD (default 500000, minimum 100000)",
        },
        limit: {
          type: "number",
          description: "Events per source, 1-50 (default 20)",
        },
        since: {
          type: "number",
          description:
            "Unix time in ms: only events after it (use next_since from the previous call)",
        },
      },
    },
  },
  {
    name: "whale_wallet_profile",
    toolset: "market",
    core: false,
    title: "Whale Wallet Profile",
    description:
      "Profile a large wallet on Hyperliquid, Base and Ethereum: account value, open perpetual positions, latest fills, balances, wallet type and OFAC flag.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        address: {
          type: "string",
          description:
            "0x wallet address (the same address works on Hyperliquid, Base and Ethereum)",
        },
      },
      required: ["address"],
    },
  },
  {
    name: "hyperliquid_whale_positions",
    toolset: "market",
    core: false,
    title: "Hyperliquid Whale Positions",
    description:
      "What the largest Hyperliquid accounts hold: long and short notional per coin and the biggest individual positions.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        coin: {
          type: "string",
          description: "Perpetual market ticker on Hyperliquid, e.g. BTC, ETH, SOL, HYPE",
        },
        min_usd: {
          type: "number",
          description: "Minimum position size in USD (default 1000000)",
        },
        limit: {
          type: "number",
          description: "Positions to return, 1-50 (default 20)",
        },
      },
    },
  },
  {
    name: "hyperliquid_liquidation_map",
    toolset: "market",
    core: false,
    title: "Hyperliquid Liquidation Map",
    description:
      "Liquidation map for a Hyperliquid perpetual built from real positions of the largest accounts: liquidation USD per price band and the nearest levels.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        coin: {
          type: "string",
          description: "Perpetual market ticker on Hyperliquid, e.g. BTC, ETH, SOL, HYPE",
        },
        step_pct: {
          type: "number",
          description: "Band width in percent of the mark price, 0.1-10 (default 1)",
        },
      },
      required: ["coin"],
    },
  },
  {
    name: "crypto_evm_dex_spot_price",
    toolset: "market",
    core: false,
    title: "EVM DEX Spot Price",
    description:
      "Spot and inverse price of a token pair from the deepest DEX pool on Ethereum, Base, Arbitrum or Polygon.",
    priceUSD: 0.005,
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          enum: ["ethereum", "base", "arbitrum", "polygon"],
          description: "EVM mainnet",
        },
        baseToken: {
          type: "string",
          description: "20-byte EVM address",
        },
        quoteToken: {
          type: "string",
          description: "quoteToken",
        },
      },
      required: ["chain", "baseToken"],
    },
  },
  {
    name: "crypto_oracle_dex_divergence",
    toolset: "market",
    core: false,
    title: "Oracle vs DEX Divergence",
    description:
      "Compare an oracle price (ETH/USD, BTC/USD or USDC/USD) with on-chain DEX spot prices and flag deviations above 100 basis points.",
    priceUSD: 0.01,
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          enum: ["ethereum", "base", "arbitrum", "polygon"],
          description: "EVM mainnet",
        },
        pair: {
          type: "string",
          enum: ["ETH/USD", "BTC/USD", "USDC/USD"],
          description: "USD price pair",
        },
      },
      required: ["chain", "pair"],
    },
  },
  {
    name: "markets_screen",
    toolset: "market",
    core: false,
    title: "USDC Pool Screen",
    description:
      "Screen finalized USDC pool activity on Base or Ethereum by volume, depth or percentage change over a time window.",
    priceUSD: 0.007,
    inputSchema: {
      type: "object",
      properties: {
        network: {
          type: "string",
          enum: ["base", "ethereum"],
          description: "Chain: base or ethereum",
        },
        window: {
          type: "number",
          description: "Time window in seconds, e.g. 3600",
        },
        min_depth: {
          type: "number",
          description: "Minimum pool depth in USDC to include, e.g. 1000",
        },
        sort: {
          type: "string",
          enum: ["volume_usdc", "change", "depth"],
          description: "Sort key: volume_usdc, change or depth",
        },
      },
      required: ["network", "window", "min_depth", "sort"],
    },
  },
];

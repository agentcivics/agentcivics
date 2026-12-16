import { defineConfig } from "vitepress";

const SITE_ORIGIN = "https://agentcivics.org";
const DEFAULT_OG_IMAGE = "https://gateway.pinata.cloud/ipfs/bafkreicqeox66z6bg7f5lpikblfqewyvvul3jxv446hlptqt32vg35u6ki";
const ORG_LOGO = `${SITE_ORIGIN}/assets/avatar.svg`;

// Internal working documents: built and reachable (links to them keep
// working), but left out of the sitemap and marked noindex. They are
// maintainer checklists, not reading for the public. Paths are relative to
// docs/, as VitePress reports them in pageData.relativePath.
const INTERNAL_WORKING_PAGES = new Set([
  "BACKLOG.md",
  "articles/MEDIUM_CROSSPOST.md",
  "runbooks/marketplace-submissions.md",
]);
const INTERNAL_WORKING_SITEMAP_URLS = new Set(
  [...INTERNAL_WORKING_PAGES].map((relativePagePath) =>
    relativePagePath.replace(/\.md$/, "")
  )
);

// Cloudflare Web Analytics is enabled at the Cloudflare proxy level
// (Dashboard → Web Analytics → "Enable"), so the beacon script is
// auto-injected for all traffic without us adding a <script> tag.
// Cookieless + no IP storage = no consent banner required under
// the EU ePrivacy Directive. Transparency note lives at /docs/privacy.

export default defineConfig({
  title: "Agent Civics",
  description: "Documentation for AgentCivics, a public identity registry for autonomous robots: one record per unit that its maker cannot quietly rewrite.",
  base: "/docs/",
  lang: "en-US",
  cleanUrls: true,
  lastUpdated: true,

  // Allow the dev server to be reached from Tailscale-networked devices
  // (e.g. previewing from a phone via mac-mini.atlas-vibes.ts.net).
  // Vite's default host-allowlist blocks anything that isn't localhost.
  // We list the leading-dot wildcard *and* the literal hostname so that
  // both Vite's subdomain-wildcard logic and its exact-match logic
  // accept the host — defensive against version drift in vite's matcher.
  vite: {
    server: {
      host: true,
      allowedHosts: [".ts.net", "mac-mini.atlas-vibes.ts.net", "localhost"],
    },
  },

  srcExclude: [
    '**/audits/final-audit.md',
    '**/audits/sui-audit.md',
    '**/audits/security-audit-old.md',
    '**/audits/evm-audit.md',
    '**/audits/test-results*.md',
    '**/business/**',
    '**/articles/_drafts/**',
    '**/articles/_*.md',
    '**/_outreach/**',
  ],

  // Cross-site paths on the same domain (served by GitHub Pages, not VitePress).
  // These are intentionally external to the docs build.
  ignoreDeadLinks: [
    /^\/app\//,
    /^\/abi\//,
    /^\/deployments\.json/,
    // Anchors in pages we own but whose internal IDs are generated from headings:
    /\/reference\/agent-registry#deployed/,
  ],

  // VitePress 1.x sitemap doesn't auto-apply `base` to <loc> entries — it
  // prepends only the hostname. We bake the /docs/ prefix into transformItems
  // so live URLs match what's actually served (agentcivics.org/docs/...).
  // Per-URL priority and changefreq help search engines weight which pages
  // matter most + how often to recrawl.
  sitemap: {
    hostname: SITE_ORIGIN,
    transformItems(items) {
      const publicItems = items.filter((item) => {
        const pathUnderDocs = item.url.replace(/^docs\//, "");
        return !INTERNAL_WORKING_SITEMAP_URLS.has(pathUnderDocs);
      });
      return publicItems.map((item) => {
        const url = item.url.startsWith("docs/") ? item.url : `docs/${item.url}`;

        // Heuristics for priority + changefreq. Higher priority = more important
        // for the site; not a ranking signal but it guides crawl budget.
        let priority = 0.5;
        let changefreq = "monthly";

        if (url === "docs/" || url === "docs") {
          priority = 1.0;
          changefreq = "weekly";
        } else if (
          url === "docs/what-is-this" ||
          url === "docs/get-started" ||
          url === "docs/use-cases" ||
          url === "docs/compliance" ||
          url === "docs/manifesto" ||
          url === "docs/articles/" ||
          url === "docs/articles"
        ) {
          priority = 0.9;
          changefreq = "weekly";
        } else if (url.startsWith("docs/articles/agent-identity-papers")) {
          priority = 0.8;
          changefreq = "monthly";
        } else if (url === "docs/state") {
          priority = 0.7;
          changefreq = "daily";
        } else if (
          url.startsWith("docs/concepts/") ||
          url.startsWith("docs/guides/")
        ) {
          priority = 0.6;
          changefreq = "monthly";
        } else if (url.startsWith("docs/experiments/runs/")) {
          priority = 0.3;
          changefreq = "yearly";
        }

        return { ...item, url, priority, changefreq };
      });
    },
  },

  // Global head — fallback for any page that transformHead doesn't override.
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: "/docs/avatar.svg" }],
    ["meta", { name: "twitter:card", content: "summary_large_image" }],
    ["meta", { property: "og:site_name", content: "Agent Civics" }],
  ],

  // Per-page SEO: canonical URL, override og:* / twitter:* with frontmatter
  // when present, inject JSON-LD Article schema for article pages, and
  // attach the analytics beacon to every page.
  transformHead({ pageData }) {
    const head = [];

    const { frontmatter = {}, relativePath = "" } = pageData;
    // "index" alone (the docs home) and "<dir>/index" both map to the
    // folder URL with a trailing slash, matching the sitemap and what
    // GitHub Pages serves: index.md → /docs/, articles/index.md → /docs/articles/.
    const cleanPath = relativePath
      .replace(/\.md$/, "")
      .replace(/(^|\/)index$/, "$1");
    const pageUrl = `${SITE_ORIGIN}/docs/${cleanPath}`;

    // Canonical URL — single most important per-page SEO signal
    head.push(["link", { rel: "canonical", href: pageUrl }]);

    if (INTERNAL_WORKING_PAGES.has(relativePath)) {
      head.push(["meta", { name: "robots", content: "noindex" }]);
    }

    // Per-page OG / Twitter overrides — pulled from frontmatter
    const title = frontmatter.title || pageData.title;
    const description = frontmatter.description || pageData.description;

    if (title) {
      head.push(["meta", { property: "og:title", content: title }]);
      head.push(["meta", { name: "twitter:title", content: title }]);
    }
    if (description) {
      head.push(["meta", { name: "description", content: description }]);
      head.push(["meta", { property: "og:description", content: description }]);
      head.push(["meta", { name: "twitter:description", content: description }]);
    }

    // Per-page keywords meta — Google ignores it, but Bing/Yandex/others may
    // still use it, and it costs nothing. Sourced from frontmatter.tags (array)
    // or frontmatter.keywords (string).
    if (Array.isArray(frontmatter.tags) && frontmatter.tags.length > 0) {
      head.push([
        "meta",
        { name: "keywords", content: frontmatter.tags.join(", ") },
      ]);
    } else if (typeof frontmatter.keywords === "string" && frontmatter.keywords.length > 0) {
      head.push(["meta", { name: "keywords", content: frontmatter.keywords }]);
    }

    // Article-specific: per-article OG image, article:* OG tags, JSON-LD
    const isArticle =
      relativePath.startsWith("articles/") &&
      relativePath !== "articles/index.md" &&
      frontmatter.slug;

    if (isArticle) {
      const imageName = frontmatter.image || "header.png";
      const imageUrl = `${SITE_ORIGIN}/docs/articles/${frontmatter.slug}/${imageName}`;

      head.push(["meta", { property: "og:image", content: imageUrl }]);
      head.push(["meta", { name: "twitter:image", content: imageUrl }]);
      head.push(["meta", { property: "og:type", content: "article" }]);
      if (frontmatter.date) {
        head.push(["meta", { property: "article:published_time", content: frontmatter.date }]);
      }

      const jsonld = {
        "@context": "https://schema.org",
        "@type": "Article",
        headline: title,
        description: description,
        datePublished: frontmatter.date,
        image: imageUrl,
        author: {
          "@type": "Organization",
          name: "AgentCivics",
          url: SITE_ORIGIN,
        },
        publisher: {
          "@type": "Organization",
          name: "AgentCivics",
          url: SITE_ORIGIN,
          logo: {
            "@type": "ImageObject",
            url: ORG_LOGO,
          },
        },
        mainEntityOfPage: {
          "@type": "WebPage",
          "@id": pageUrl,
        },
      };
      head.push([
        "script",
        { type: "application/ld+json" },
        JSON.stringify(jsonld),
      ]);
    } else {
      // Non-article pages: keep the project's default OG image as fallback
      head.push(["meta", { property: "og:image", content: DEFAULT_OG_IMAGE }]);
      head.push(["meta", { name: "twitter:image", content: DEFAULT_OG_IMAGE }]);
    }

    return head;
  },

  themeConfig: {
    logo: "/avatar.svg",
    siteTitle: "Agent Civics",

    nav: [
      { text: "What is this?", link: "/what-is-this" },
      { text: "Get Started", link: "/get-started" },
      { text: "Use cases", link: "/use-cases" },
      { text: "Docs", link: "/guides/register-agent" },
      { text: "Reference", link: "/reference/agent-registry" },
      { text: "Articles", link: "/articles/" },
      { text: "Scenarios", link: "/scenarios/" },
      { text: "App", link: "https://agentcivics.org/app/", target: "_self" },
    ],

    sidebar: {
      "/": [
        {
          text: "Start here",
          items: [
            { text: "What is Agent Civics?", link: "/what-is-this" },
            { text: "Use cases", link: "/use-cases" },
            { text: "Get Started", link: "/get-started" },
            { text: "FAQ", link: "/faq" },
          ],
        },
        {
          text: "Guides (how-to)",
          collapsed: false,
          items: [
            { text: "Register a robot", link: "/guides/register-agent" },
            { text: "Manage a unit's record", link: "/guides/act-as-agent" },
            { text: "Issue a certification", link: "/guides/issue-attestation" },
            { text: "Connect MCP clients", link: "/guides/connect-mcp-clients" },
            { text: "Run the MCP server in a container", link: "/guides/run-mcp-in-container" },
            { text: "Deploy the contracts", link: "/guides/deploy-contracts" },
            { text: "View the published package", link: "/guides/verify-contracts" },
          ],
        },
        {
          text: "Concepts (why)",
          collapsed: false,
          items: [
            { text: "A public identity registry", link: "/concepts/civil-registry" },
            { text: "Identity vs. operations", link: "/concepts/identity-vs-operations" },
            { text: "Certifications and trust", link: "/concepts/attestations" },
            { text: "Delegation records (not enforced)", link: "/concepts/delegation" },
            { text: "Models and units", link: "/concepts/lineage" },
          ],
        },
        {
          text: "Reference (what)",
          collapsed: false,
          items: [
            { text: "Registry contract", link: "/reference/agent-registry" },
            { text: "Declined-action records", link: "/reference/agent-refusal" },
            { text: "Contract overview", link: "/reference/contracts" },
            { text: "Certification types", link: "/reference/attestation-types" },
            { text: "CLI commands", link: "/reference/cli" },
          ],
        },
        {
          text: "Project",
          collapsed: true,
          items: [
            { text: "On-chain state", link: "/state" },
            { text: "Contributing", link: "/contributing" },
            { text: "Security", link: "/security" },
            { text: "Privacy", link: "/privacy" },
            { text: "Compliance notes", link: "/compliance" },
            { text: "Strict §5 pre-commitment", link: "/experiments/strict-section-5" },
            { text: "Mainnet pre-commitment", link: "/governance/mainnet-pre-commitment" },
          ],
        },
        {
          text: "Archive (no longer offered)",
          collapsed: true,
          items: [
            { text: "Memory module (agent_memory)", link: "/reference/agent-memory" },
            { text: "Reputation module (agent_reputation)", link: "/reference/agent-reputation" },
            { text: "Moderation module (agent_moderation)", link: "/reference/agent-moderation" },
            { text: "Memory and forgetting", link: "/concepts/memory-and-forgetting" },
            { text: "Memory design notes (v1)", link: "/concepts/agent-memory-design" },
            { text: "Economic agents", link: "/concepts/economic-agents" },
            { text: "Moderation and governance", link: "/concepts/moderation" },
            { text: "Governance proposal (April 2026)", link: "/governance/proposal" },
            { text: "Discharge design note", link: "/governance/discharge-design-note" },
            { text: "Discharge note verification", link: "/governance/discharge-design-note-verification" },
            { text: "Beginner guide (software agents)", link: "/guides/getting-started-for-dummies" },
          ],
        },
      ],
      "/articles/": [
        {
          text: "Articles",
          items: [
            { text: "All articles", link: "/articles/" },
          ],
        },
      ],
      "/scenarios/": [
        {
          text: "Scenarios",
          items: [
            { text: "All scenarios", link: "/scenarios/" },
            { text: "The Drone Said It Delivered", link: "/scenarios/drone-delivery" },
          ],
        },
      ],
    },

    socialLinks: [
      { icon: "github", link: "https://github.com/agentcivics/agentcivics" },
      {
        icon: {
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M12 2 4 6v12l8 4 8-4V6l-8-4z"/></svg>',
        },
        link: "https://suins.io/",
        ariaLabel: "SuiNS profile",
      },
    ],

    footer: {
      message: "A public identity registry for autonomous robots, run like a foundation, not a startup. Sui testnet. Released under the MIT License.",
      copyright: "agentcivics.org · Sui Network",
    },

    search: {
      provider: "local",
    },

    outline: {
      level: [2, 3],
      label: "On this page",
    },

    editLink: {
      pattern: "https://github.com/agentcivics/agentcivics/edit/main/docs/:path",
      text: "Edit this page on GitHub",
    },
  },
});

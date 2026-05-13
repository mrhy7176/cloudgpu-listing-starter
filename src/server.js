/**
 * Minimal Fastify server: serves the branded form at / and proxies
 * generation requests at /api/generate to cloudgpu.app/v1/tools/listing.
 *
 * Why proxy instead of letting the browser call cloudgpu directly?
 * The agency's API key stays server-side. End-user never sees it. Each
 * request from a client merchant's browser hits this server, which adds
 * the bearer header and forwards.
 */

import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

function requireEnv(name) {
  const v = process.env[name];
  if (!v || v.startsWith("cgw-sk-xxxxx")) {
    throw new Error(
      `Missing required env var ${name}. Set it in your hosting provider's env panel.`
    );
  }
  return v;
}

const apiKey = requireEnv("CLOUDGPU_API_KEY");
const baseUrl = (process.env.CLOUDGPU_BASE_URL || "https://cloudgpu.app").replace(/\/$/, "");
const port = parseInt(process.env.PORT || "3000", 10);

// Load branding.yml + env overrides
const brandingPath = path.join(ROOT, "branding.yml");
let branding = fs.existsSync(brandingPath) ? YAML.parse(fs.readFileSync(brandingPath, "utf8")) : {};
branding = {
  brand_name: process.env.BRAND_NAME || branding.brand_name || "Listing Generator",
  tagline: process.env.BRAND_TAGLINE || branding.tagline || "Multilingual product listings in 30 seconds.",
  primary_color: process.env.BRAND_PRIMARY_COLOR || branding.primary_color || "#10b981",
  logo_url: branding.logo_url || "",
  default_languages: branding.default_languages || ["en", "id", "vi", "es", "pt", "zh"],
  default_platform: branding.default_platform || "Shopee, Lazada, TikTok Shop",
  footer_html: branding.footer_html || "Powered by cloudgpu.app + DeepSeek-V4",
};

const app = Fastify({ logger: { level: "info" } });

await app.register(fastifyStatic, {
  root: path.join(__dirname, "static"),
  prefix: "/static/",
});

// Branded index page: render the HTML template with substitutions
app.get("/", async (req, reply) => {
  const tpl = fs.readFileSync(path.join(__dirname, "static", "index.html"), "utf8");
  const html = tpl
    .replace(/__BRAND_NAME__/g, escapeHtml(branding.brand_name))
    .replace(/__TAGLINE__/g, escapeHtml(branding.tagline))
    .replace(/__PRIMARY_COLOR__/g, escapeHtml(branding.primary_color))
    .replace(/__LOGO_URL__/g, escapeHtml(branding.logo_url))
    .replace(/__DEFAULT_LANGS__/g, JSON.stringify(branding.default_languages))
    .replace(/__DEFAULT_PLATFORM__/g, escapeHtml(branding.default_platform))
    .replace(/__FOOTER_HTML__/g, branding.footer_html); // intentionally not escaped — agency-owned
  reply.type("text/html").send(html);
});

app.get("/healthz", async () => ({
  ok: true,
  brand: branding.brand_name,
  ai_provider: baseUrl,
}));

app.post("/api/generate", async (req, reply) => {
  const body = req.body || {};
  // Forward to cloudgpu.app /v1/tools/listing with our agency key
  try {
    const upstream = await fetch(`${baseUrl}/v1/tools/listing`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        product_name: String(body.product_name || "").slice(0, 500),
        features: String(body.features || "").slice(0, 4000),
        platform: String(body.platform || branding.default_platform).slice(0, 200),
        languages: Array.isArray(body.languages) ? body.languages.slice(0, 8) : branding.default_languages,
      }),
    });
    const text = await upstream.text();
    reply.status(upstream.status).type("application/json").send(text);
  } catch (err) {
    app.log.error({ err: err.message }, "upstream failed");
    reply.status(502).send({ error: { code: "upstream_failed", message: err.message } });
  }
});

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

app.listen({ port, host: "0.0.0.0" }).then(() => {
  app.log.info(
    `cloudgpu-listing-starter ready — brand="${branding.brand_name}", upstream=${baseUrl}`
  );
});

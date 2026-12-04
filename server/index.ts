import "dotenv/config";
import express from "express";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { analyze, requestSchema } from "./analysis";
import { providerStatus, ConfigurationError } from "./provider-config";
import { ProviderError, providerErrorMessage } from "./provider";
const app = express();
app.disable("x-powered-by");
// Behind the publishing reverse proxy the app sees plain http on localhost, so
// the scheme must come from the forwarded headers for origin checks to work.
app.set("trust proxy", true);
app.use(express.json({ limit: "512kb" }));
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.get("/api/health", (_req, res) => res.json(providerStatus()));
let calls = 0;
let windowAt = Date.now();
let active = 0;
// Public deployments share one personal API key, so the hourly ceiling is
// configurable: an abused link must not be able to drain the model quota.
const HOURLY_LIMIT = Math.max(1, Number(process.env.HOURLY_CALL_LIMIT || 3000));
const PER_IP_LIMIT = Math.max(1, Number(process.env.PER_IP_MINUTE_LIMIT || 180));
const budgets = new Map<string, { count: number; at: number }>();
// Behind the publishing reverse proxy the process never learns the public
// hostname: the proxy rewrites Host to an internal address, so the browser's
// Origin can never match req.headers.host and every request would be rejected.
// ORIGIN_ALLOWLIST therefore names the public host(s) explicitly; an entry
// starting with "*." matches any subdomain.
// The published app is always served from a subdomain of the hosting platform,
// and re-publishing may rotate that subdomain, so those suffixes are accepted
// by default instead of relying on the environment reaching the process.
// ORIGIN_ALLOWLIST extends the list for any other hostname.
const PLATFORM_HOST_SUFFIXES = [".app.workbuddy.host", ".workbuddy.link"];
const ORIGIN_ALLOWLIST = (process.env.ORIGIN_ALLOWLIST || "")
  .split(",")
  .map((value) => value.trim().toLowerCase())
  .filter(Boolean);
const ALLOW_ANY_ORIGIN = /^(1|true|yes)$/i.test(
  process.env.ALLOW_ANY_ORIGIN || "",
);
const localPort = process.env.PORT || "3178";

function hostAllowed(host: string): boolean {
  if (ORIGIN_ALLOWLIST.some((rule) =>
    rule.startsWith("*.")
      ? host === rule.slice(2) || host.endsWith(rule.slice(1))
      : host === rule,
  ))
    return true;
  return PLATFORM_HOST_SUFFIXES.some(
    (suffix) => host === suffix.slice(1) || host.endsWith(suffix),
  );
}

function originAllowed(req: express.Request): boolean {
  if (ALLOW_ANY_ORIGIN) return true;
  const origin = req.headers.origin;
  // Non-browser callers (curl, health probes, tests) send no Origin, and
  // sandboxed iframes / file:// pages send the literal string "null". Neither
  // is a cross-site browser request, and this check is not an auth boundary
  // (there are no cookies or credentials), so both are allowed.
  if (!origin || origin === "null") return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const forwarded = String(req.headers["x-forwarded-host"] || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  const candidates = [
    req.headers.host,
    forwarded,
    "127.0.0.1:5178",
    "localhost:5178",
    `127.0.0.1:${localPort}`,
    `localhost:${localPort}`,
  ]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.toLowerCase());
  if (candidates.includes(originHost)) return true;
  return hostAllowed(originHost);
}

app.post("/api/analyze", async (req, res) => {
  if (!originAllowed(req)) {
    res.status(403).json({ error: "请求来源不允许" });
    return;
  }
  const valid = requestSchema.safeParse(req.body);
  if (!valid.success) {
    res.status(400).json({ error: "聊天结构或长度不符合要求，请校正后重试" });
    return;
  }
  const configuration = providerStatus();
  if (!configuration.configured) {
    res.status(503).json({ error: configuration.error });
    return;
  }
  const now = Date.now();
  if (now - windowAt > 3600000) {
    calls = 0;
    windowAt = now;
    budgets.clear();
  }
  const key = req.ip || "local";
  let entry = budgets.get(key);
  if (!entry || now - entry.at > 60000) {
    entry = { count: 0, at: now };
    budgets.set(key, entry);
  }
  if (entry.count >= PER_IP_LIMIT || calls >= HOURLY_LIMIT || active >= 8) {
    res.setHeader(
      "Retry-After",
      String(
        calls >= HOURLY_LIMIT
          ? Math.max(1, Math.ceil((windowAt + 3600000 - now) / 1000))
          : Math.max(1, Math.ceil((entry.at + 60000 - now) / 1000)),
      ),
    );
    res.status(429).json({ error: "分析请求较多，已保留进度，请稍后继续" });
    return;
  }
  entry.count++;
  calls++;
  active++;
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });
  try {
    res.json(await analyze(valid.data, controller.signal));
  } catch (error) {
    const code = Number((error as { status?: number }).status) || 502;
    if (!res.headersSent && !controller.signal.aborted)
      res.status(code >= 400 && code < 600 ? code : 502).json({
        error:
          error instanceof ConfigurationError || error instanceof ProviderError
            ? error.message
            : providerErrorMessage(error),
      });
  } finally {
    active--;
  }
});
const dist = join(dirname(fileURLToPath(import.meta.url)), "../dist");
app.use(express.static(dist));
app.get("/", (_req, res) => res.sendFile(join(dist, "index.html")));
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    res
      .status(
        (err as { type?: string }).type === "entity.too.large" ? 413 : 400,
      )
      .json({ error: "输入格式或体积不受支持" });
  },
);
const port = Number(process.env.PORT || 3178);
const host = process.env.HOST || "0.0.0.0";
app.listen(port, host, () => {
  const status = providerStatus();
  console.log(`Crush API: http://${host}:${port}`);
  console.log(
    status.configured
      ? `Jev: ${status.provider} · ${status.model} · Key configured (not yet verified)`
      : status.error,
  );
});

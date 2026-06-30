import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { Catalog, publisherOf } from "./catalog.js";
import type { Config } from "./config.js";
import { ApiException, badRequest, notFound } from "./errors.js";
import { runExplore } from "./explore.js";
import { runSearch } from "./search.js";
import { dashboardHtml } from "./dashboard.js";
import { Telemetry, type DiscoveredResult } from "./telemetry.js";
import type {
  CatalogEntry,
  ExploreRequest,
  ListResponse,
  RegistryReferral,
  SearchRequest,
  SearchResponse,
} from "./types.js";

const MAX_SEARCH_PAGE = 100;
const DEFAULT_SEARCH_PAGE = 10;
const MAX_LIST_PAGE = 100;
const DEFAULT_LIST_PAGE = 20;

function encodeToken(offset: number): string {
  return Buffer.from(JSON.stringify({ offset })).toString("base64url");
}

function decodeToken(token: string | undefined): number {
  if (!token) return 0;
  try {
    const { offset } = JSON.parse(
      Buffer.from(token, "base64url").toString("utf-8"),
    );
    return Number.isInteger(offset) && offset >= 0 ? offset : 0;
  } catch {
    throw badRequest("Invalid pageToken.");
  }
}

function baseUrlOf(req: Request, config: Config): string {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  return `${req.protocol}://${req.get("host")}`;
}

const toResult = (e: CatalogEntry, score: number): DiscoveredResult => ({
  identifier: e.identifier,
  displayName: e.displayName,
  type: e.type,
  score,
});

export function createApp(
  catalog: Catalog,
  config: Config,
  telemetry: Telemetry,
): Express {
  const app = express();
  app.set("trust proxy", true);
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  // Per-request timing -> telemetry (and Log Analytics).
  app.use((req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();
    res.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      telemetry.recordRequest(
        req.method,
        req.path,
        res.statusCode,
        Math.round(durationMs * 100) / 100,
      );
    });
    next();
  });

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", entries: catalog.entries.length });
  });

  app.get("/", (_req, res) => res.redirect("/dashboard"));

  app.get("/dashboard", (_req, res) => {
    res.type("html").send(dashboardHtml());
  });

  app.get("/api/usage", (_req, res) => {
    res.json(telemetry.snapshot());
  });

  // Static discovery manifest (§4.1 / §6.1).
  app.get("/.well-known/ai-catalog.json", (req, res) => {
    res
      .type("application/json")
      .set("Access-Control-Allow-Origin", "*")
      .json(catalog.manifestForBaseUrl(baseUrlOf(req, config)));
  });

  // ---- Registry REST API (§7). Mounted at root and at /api/v1. ----
  const registry = express.Router();

  registry.post("/search", (req, res) => {
    const body = (req.body ?? {}) as Partial<SearchRequest>;
    const query = body.query;
    if (!query || typeof query.text !== "string" || query.text.trim() === "") {
      throw badRequest("'query.text' is required and must be a non-empty string.");
    }
    if (query.filter !== undefined && typeof query.filter !== "object") {
      throw badRequest("'query.filter' must be an object.");
    }

    const federation = body.federation ?? "auto";
    if (!["auto", "referrals", "none"].includes(federation)) {
      throw badRequest("'federation' must be one of: auto, referrals, none.");
    }

    let pageSize = body.pageSize ?? DEFAULT_SEARCH_PAGE;
    if (!Number.isInteger(pageSize) || pageSize < 1) {
      throw badRequest("'pageSize' must be a positive integer.");
    }
    pageSize = Math.min(pageSize, MAX_SEARCH_PAGE);
    const offset = decodeToken(body.pageToken);

    const source = `${baseUrlOf(req, config)}/api/v1/`;
    const { matched } = runSearch(
      catalog.entries,
      { text: query.text, filter: query.filter },
      source,
    );

    const page = matched.slice(offset, offset + pageSize);
    const response: SearchResponse = { results: page };
    if (offset + pageSize < matched.length) {
      response.pageToken = encodeToken(offset + pageSize);
    }
    if (federation === "referrals") {
      response.referrals = referrals();
    }

    telemetry.recordSearch(
      query.text,
      query.filter,
      page.map((r) => toResult(r, r.score)),
    );
    res.json(response);
  });

  registry.post("/explore", (req, res) => {
    const body = (req.body ?? {}) as Partial<ExploreRequest>;
    const facets = body.resultType?.facets;
    if (!Array.isArray(facets) || facets.length === 0) {
      throw badRequest("'resultType.facets' is required and must be a non-empty array.");
    }
    for (const f of facets) {
      if (!f || typeof f.field !== "string" || f.field === "") {
        throw badRequest("Each facet requires a non-empty 'field'.");
      }
    }

    const response = runExplore(catalog.entries, {
      query: body.query,
      resultType: { facets },
    });
    telemetry.recordExplore(
      body.query?.text,
      facets.map((f) => f.field),
    );
    res.json(response);
  });

  registry.get("/agents", (req, res) => {
    const filterExpr =
      typeof req.query.filter === "string" ? req.query.filter : undefined;
    const orderBy =
      typeof req.query.orderBy === "string" ? req.query.orderBy : undefined;

    let pageSize = req.query.pageSize ? Number(req.query.pageSize) : DEFAULT_LIST_PAGE;
    if (!Number.isInteger(pageSize) || pageSize < 1) {
      throw badRequest("'pageSize' must be a positive integer.");
    }
    pageSize = Math.min(pageSize, MAX_LIST_PAGE);
    const offset = decodeToken(
      typeof req.query.pageToken === "string" ? req.query.pageToken : undefined,
    );

    let items = applyListFilter(catalog.entries, filterExpr);
    items = applyOrder(items, orderBy);
    const total = items.length;
    const page = items.slice(offset, offset + pageSize);

    const response: ListResponse = { items: page, total };
    if (offset + pageSize < total) {
      response.pageToken = encodeToken(offset + pageSize);
    }
    telemetry.recordList(filterExpr, total);
    res.json(response);
  });

  app.use("/api/v1", registry);
  app.use("/", registry);

  // 404 for everything else.
  app.use((req: Request, _res: Response, next: NextFunction) => {
    next(notFound(`Route ${req.method} ${req.path} not found.`));
  });

  // Central ARD error envelope (Appendix B).
  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (err instanceof ApiException) {
        res.status(err.status).json({ errorCode: err.errorCode, message: err.message });
        return;
      }
      if (err instanceof SyntaxError && "body" in err) {
        res
          .status(400)
          .json({ errorCode: "INVALID_ARGUMENT", message: "Malformed JSON request body." });
        return;
      }
      telemetry.log("error", {
        message: err instanceof Error ? err.message : String(err),
      });
      res
        .status(500)
        .json({ errorCode: "INTERNAL_ERROR", message: "Internal server error." });
    },
  );

  return app;
}

/** Upstream registries advertised in `referrals` federation mode (§8). */
function referrals(): RegistryReferral[] {
  return [
    {
      identifier: "urn:air:github.com:registry:agent-finder",
      displayName: "GitHub Agent Finder (public)",
      type: "application/ai-registry+json",
      url: "https://agentfinder.github.com/api/v1/search",
    },
  ];
}

/**
 * Minimal EBNF-style filter parser for GET /agents (Appendix A subset).
 * Supports `AND`-joined clauses: `displayName ~ '...'`, `type = 'a,b'`,
 * `publisher = '...'`, `updatedAfter > '<iso>'`.
 */
function applyListFilter(
  entries: CatalogEntry[],
  expr: string | undefined,
): CatalogEntry[] {
  if (!expr || expr.trim() === "") return [...entries];

  const clauses = expr.split(/\s+AND\s+/i);
  const predicates = clauses.map((clause) => {
    const m = clause.trim().match(/^([a-zA-Z][\w.]*)\s*(=|~|>)\s*'([^']*)'$/);
    if (!m) throw badRequest(`Invalid filter clause: ${clause.trim()}`);
    const [, field, op, value] = m;

    if (field === "displayName" && op === "~") {
      const needle = value.toLowerCase();
      return (e: CatalogEntry) => e.displayName.toLowerCase().includes(needle);
    }
    if (field === "type" && op === "=") {
      const wanted = value.split(",").map((s) => s.trim());
      return (e: CatalogEntry) => wanted.includes(e.type);
    }
    if ((field === "publisher" || field === "publisherId") && op === "=") {
      const wanted = value.split(",").map((s) => s.trim());
      return (e: CatalogEntry) => {
        const p = publisherOf(e.identifier);
        return p !== undefined && wanted.includes(p);
      };
    }
    if (field === "updatedAfter" && op === ">") {
      const ts = Date.parse(value);
      if (Number.isNaN(ts)) throw badRequest("updatedAfter requires an ISO 8601 timestamp.");
      return (e: CatalogEntry) =>
        e.updatedAt !== undefined && Date.parse(e.updatedAt) > ts;
    }
    throw badRequest(`Unsupported filter clause: ${clause.trim()}`);
  });

  return entries.filter((e) => predicates.every((p) => p(e)));
}

function applyOrder(
  entries: CatalogEntry[],
  orderBy: string | undefined,
): CatalogEntry[] {
  if (!orderBy) return entries;
  const [fieldRaw, dirRaw] = orderBy.trim().split(/\s+/);
  const desc = (dirRaw ?? "").toUpperCase() === "DESC";
  const field = fieldRaw as keyof CatalogEntry;

  const sorted = [...entries].sort((a, b) => {
    const av = String(a[field] ?? "");
    const bv = String(b[field] ?? "");
    return av.localeCompare(bv);
  });
  return desc ? sorted.reverse() : sorted;
}

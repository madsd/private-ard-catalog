import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
// Tests run against the compiled output (see "pretest" build step) so the
// NodeNext ".js" import specifiers resolve identically to production.
import { createApp } from "../dist/app.js";
import { Catalog } from "../dist/catalog.js";
import { loadConfig } from "../dist/config.js";
import { Telemetry } from "../dist/telemetry.js";

let app: Express;

beforeAll(() => {
  const config = loadConfig();
  const catalog = Catalog.load(config.catalogPath, config.schemaPath);
  app = createApp(catalog, config, new Telemetry(50));
});

describe("health & manifest", () => {
  it("reports healthy with entry count", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.entries).toBeGreaterThan(0);
  });

  it("serves a spec-version 1.0 manifest and rewrites the registry URL", async () => {
    const res = await request(app).get("/.well-known/ai-catalog.json");
    expect(res.status).toBe(200);
    expect(res.body.specVersion).toBe("1.0");
    const registry = res.body.entries.find(
      (e: { type: string }) => e.type === "application/ai-registry+json",
    );
    expect(registry.url).toMatch(/\/api\/v1\/$/);
  });
});

describe("POST /search", () => {
  it("requires query.text", async () => {
    const res = await request(app).post("/api/v1/search").send({ query: {} });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("INVALID_ARGUMENT");
  });

  it("ranks the most relevant entry first with score and source", async () => {
    const res = await request(app)
      .post("/api/v1/search")
      .send({ query: { text: "deploy my app to azure container apps" } });
    expect(res.status).toBe(200);
    expect(res.body.results.length).toBeGreaterThan(0);
    const top = res.body.results[0];
    expect(top.displayName).toBe("Azure Deploy Skill");
    expect(top.score).toBeGreaterThan(0);
    expect(top.score).toBeLessThanOrEqual(100);
    expect(top.source).toMatch(/\/api\/v1\/$/);
  });

  it("applies a type filter", async () => {
    const res = await request(app)
      .post("/api/v1/search")
      .send({
        query: {
          text: "github pull request",
          filter: { type: ["application/mcp-server-card+json"] },
        },
      });
    expect(res.status).toBe(200);
    expect(res.body.results.length).toBeGreaterThan(0);
    for (const r of res.body.results) {
      expect(r.type).toBe("application/mcp-server-card+json");
    }
  });

  it("returns an empty set for irrelevant queries (relevance cutoff)", async () => {
    const res = await request(app)
      .post("/api/v1/search")
      .send({ query: { text: "quantum teleportation blockchain unicorn" } });
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(0);
  });

  it("includes referrals only in referrals federation mode", async () => {
    const res = await request(app)
      .post("/api/v1/search")
      .send({ query: { text: "azure" }, federation: "referrals" });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.referrals)).toBe(true);
    expect(res.body.referrals.length).toBeGreaterThan(0);
  });

  it("paginates with pageSize and pageToken", async () => {
    const first = await request(app)
      .post("/api/v1/search")
      .send({ query: { text: "azure github expense knowledge deck" }, pageSize: 1 });
    expect(first.body.results).toHaveLength(1);
    expect(first.body.pageToken).toBeTruthy();
    const second = await request(app)
      .post("/api/v1/search")
      .send({
        query: { text: "azure github expense knowledge deck" },
        pageSize: 1,
        pageToken: first.body.pageToken,
      });
    expect(second.body.results).toHaveLength(1);
    expect(second.body.results[0].identifier).not.toBe(
      first.body.results[0].identifier,
    );
  });
});

describe("POST /explore", () => {
  it("computes facet buckets by type and publisher", async () => {
    const res = await request(app)
      .post("/api/v1/explore")
      .send({ resultType: { facets: [{ field: "type" }, { field: "publisher" }] } });
    expect(res.status).toBe(200);
    expect(res.body.resultType).toBe("facets");
    expect(res.body.facets.type.buckets.length).toBeGreaterThan(0);
    expect(res.body.facets.publisher.buckets[0].value).toBe("contoso.com");
  });

  it("rejects a request without facets", async () => {
    const res = await request(app)
      .post("/api/v1/explore")
      .send({ resultType: { facets: [] } });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("INVALID_ARGUMENT");
  });
});

describe("GET /agents", () => {
  it("lists entries with a total", async () => {
    const res = await request(app).get("/api/v1/agents");
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(0);
    expect(res.body.items.length).toBe(res.body.total);
  });

  it("filters by type", async () => {
    const res = await request(app)
      .get("/api/v1/agents")
      .query({ filter: "type = 'application/ai-skill'" });
    expect(res.status).toBe(200);
    for (const item of res.body.items) {
      expect(item.type).toBe("application/ai-skill");
    }
  });
});

describe("errors & telemetry", () => {
  it("returns an ARD NOT_FOUND envelope for unknown routes", async () => {
    const res = await request(app).get("/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.errorCode).toBe("NOT_FOUND");
  });

  it("rejects malformed JSON", async () => {
    const res = await request(app)
      .post("/api/v1/search")
      .set("Content-Type", "application/json")
      .send("{ not json ");
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("INVALID_ARGUMENT");
  });

  it("records usage in the snapshot", async () => {
    await request(app).post("/api/v1/search").send({ query: { text: "azure" } });
    const res = await request(app).get("/api/usage");
    expect(res.status).toBe(200);
    expect(res.body.totals.searches).toBeGreaterThan(0);
    expect(res.body.totals.requests).toBeGreaterThan(0);
  });
});

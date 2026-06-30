import { readFileSync } from "node:fs";
import _Ajv2020, { type ValidateFunction } from "ajv/dist/2020.js";
import _addFormats from "ajv-formats";
import type { CatalogEntry, CatalogManifest } from "./types.js";

// ajv ships CJS; under NodeNext ESM the constructor/callable live on `.default`.
// The 2020 build bundles the draft 2020-12 meta-schema used by ai-catalog.schema.json.
const Ajv2020 = _Ajv2020 as unknown as typeof _Ajv2020.default;
const addFormats = _addFormats as unknown as typeof _addFormats.default;

/**
 * Loads and validates the ai-catalog.json manifest against the vendored ARD
 * JSON Schema. Throws on invalid input so a bad catalog fails fast at startup.
 */
export class Catalog {
  readonly manifest: CatalogManifest;

  private constructor(manifest: CatalogManifest) {
    this.manifest = manifest;
  }

  get entries(): CatalogEntry[] {
    return this.manifest.entries;
  }

  static load(catalogPath: string, schemaPath: string): Catalog {
    const schema = JSON.parse(readFileSync(schemaPath, "utf-8"));
    const raw = JSON.parse(readFileSync(catalogPath, "utf-8"));

    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    const validate: ValidateFunction = ajv.compile(schema);

    if (!validate(raw)) {
      const details = (validate.errors ?? [])
        .map((e) => `  - ${e.instancePath || "(root)"} ${e.message}`)
        .join("\n");
      throw new Error(
        `Invalid ai-catalog.json (${catalogPath}):\n${details}`,
      );
    }

    return new Catalog(raw as CatalogManifest);
  }

  /**
   * Returns a copy of the manifest with the self-referential
   * `application/ai-registry+json` entry's URL rewritten to this server's public
   * base URL (so clients discover the live search endpoint, not the seed value).
   */
  manifestForBaseUrl(baseUrl: string | undefined): CatalogManifest {
    if (!baseUrl) return this.manifest;
    const apiBase = `${baseUrl.replace(/\/+$/, "")}/api/v1/`;
    return {
      ...this.manifest,
      entries: this.manifest.entries.map((e) =>
        e.type === "application/ai-registry+json"
          ? { ...e, url: apiBase }
          : e,
      ),
    };
  }
}

/** Extracts the publisher FQDN from a `urn:air:<publisher>:...` identifier (§4.2.1). */
export function publisherOf(identifier: string): string | undefined {
  const parts = identifier.split(":");
  // urn : air : <publisher> : <namespace...> : <name>
  return parts.length >= 4 && parts[0] === "urn" && parts[1] === "air"
    ? parts[2]
    : undefined;
}

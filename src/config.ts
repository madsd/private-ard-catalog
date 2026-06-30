import path from "node:path";

/** Runtime configuration, sourced from environment variables with sensible defaults. */
export interface Config {
  port: number;
  /** Public base URL of this registry, used to compute `source` and the self-registry entry URL. */
  publicBaseUrl: string | undefined;
  catalogPath: string;
  schemaPath: string;
  /** Max events retained in the in-memory telemetry ring buffer. */
  telemetryBufferSize: number;
}

export function loadConfig(): Config {
  const cwd = process.cwd();
  return {
    port: Number(process.env.PORT ?? 8080),
    publicBaseUrl: process.env.PUBLIC_BASE_URL?.replace(/\/+$/, ""),
    catalogPath:
      process.env.CATALOG_PATH ?? path.resolve(cwd, "data", "ai-catalog.json"),
    schemaPath:
      process.env.SCHEMA_PATH ??
      path.resolve(cwd, "schemas", "ai-catalog.schema.json"),
    telemetryBufferSize: Number(process.env.TELEMETRY_BUFFER_SIZE ?? 500),
  };
}

import { createApp } from "./app.js";
import { Catalog } from "./catalog.js";
import { loadConfig } from "./config.js";
import { Telemetry } from "./telemetry.js";

function main(): void {
  const config = loadConfig();
  const telemetry = new Telemetry(config.telemetryBufferSize);

  let catalog: Catalog;
  try {
    catalog = Catalog.load(config.catalogPath, config.schemaPath);
  } catch (err) {
    console.error(
      `[ard-catalog] Failed to load catalog: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    process.exit(1);
    return;
  }

  const app = createApp(catalog, config, telemetry);

  const server = app.listen(config.port, () => {
    telemetry.log("startup", {
      port: config.port,
      entries: catalog.entries.length,
      host: catalog.manifest.host?.displayName,
    });
    console.log(
      `[ard-catalog] listening on :${config.port} — ${catalog.entries.length} entries · dashboard at /dashboard`,
    );
  });

  const shutdown = (signal: string) => {
    telemetry.log("shutdown", { signal });
    server.close(() => process.exit(0));
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main();

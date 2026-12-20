import { loadConfig } from "./config.js";
import { createApp } from "./app.js";

const config = loadConfig();
const app = await createApp(config);
const port = await app.listen();
const log = app.fastify.log;
log.info(`NEBULA X ULTIMATE listening on http://${config.host}:${port}`);
if (!config.accessPassword) log.warn("NEBULA_ACCESS_PASSWORD is not set: anyone who can reach this server can use the proxy.");
if (config.allowPrivateTargets) log.warn("NEBULA_ALLOW_PRIVATE_TARGETS is enabled: SSRF protection for private networks is OFF. Use only for local testing.");
if (!config.contentOrigin) log.info("NEBULA_CONTENT_ORIGIN not set: proxied pages share the UI origin (see README > Security).");
log.info(`Egress nodes: ${app.core.egress.nodes.map((n) => n.label).join(", ")}`);
log.info(`Remote engines: ${app.remote.engines().map((e) => `${e.id}=${e.available ? "yes" : "no"}`).join(", ")}`);

// A failure while serving one request must never take the whole proxy down.
process.on("uncaughtException", (err) => log.error({ err }, "uncaught exception"));
process.on("unhandledRejection", (err) => log.error({ err }, "unhandled rejection"));

let closing = false;
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    if (closing) return;
    closing = true;
    log.info(`${sig} received, shutting down`);
    const t = setTimeout(() => process.exit(1), 10_000);
    t.unref();
    await app.close().catch((e) => log.error(e));
    process.exit(0);
  });
}

import { loadConfig, loadDotEnv } from './config.ts';
import { buildApp } from './app.ts';

loadDotEnv();
const cfg = loadConfig();
const app = await buildApp(cfg);
const close = async () => { await app.close(); process.exit(0); };
process.on('SIGTERM', close);
process.on('SIGINT', close);
await app.listen({ host: cfg.host, port: cfg.port });
console.log(`VitrinTR (${cfg.mode}) → ${cfg.publicOrigin}  [dinleniyor: ${cfg.host}:${cfg.port}]`);

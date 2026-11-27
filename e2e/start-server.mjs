// Starts a fresh SecureSpace server with an empty temporary database for the E2E tests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-e2e-'));
Object.assign(process.env, { DATA_DIR: dir, RATE_LIMIT_LOGIN: '1000', RATE_LIMIT_PARAMS: '1000', RATE_LIMIT_REGISTER: '1000' });
const { createApp } = await import('../server/src/index.js');
const app = await createApp();
const port = Number(process.env.E2E_PORT) || 4173;
app.listen(port, () => console.log(`E2E server on http://localhost:${port} (data: ${dir})`));
const cleanup = () => { fs.rmSync(dir, { recursive: true, force: true }); process.exit(0); };
process.on('SIGTERM', cleanup); process.on('SIGINT', cleanup);

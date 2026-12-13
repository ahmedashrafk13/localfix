// Boots the real API + built web client against a brand-new embedded MongoDB for end-to-end tests.
// Every run gets an empty data directory, so the server seeds the same sample marketplace each time
// and tests never touch a developer's local database.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverDir = path.join(root, 'server');
const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localfix-e2e-'));

process.chdir(serverDir);
process.env.PORT = process.env.E2E_PORT || '5055';
process.env.LOCAL_DB_PORT = process.env.E2E_DB_PORT || '27055';
process.env.LOCAL_DB_PATH = dbDir;
process.env.AUTO_SEED = 'true';
// Hermetic: no calls to real third-party services from the test server.
process.env.GOOGLE_MAPS_API_KEY = '';
process.env.ANTHROPIC_API_KEY = '';
process.env.SENTRY_DSN = '';
// Payments, SMS, email and AI stay in their offline modes even when server/.env has real keys.
for (const key of [
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'PAYFAST_MERCHANT_ID',
  'PAYFAST_SECURED_KEY',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_VERIFY_SERVICE_SID',
  'AZURE_OPENAI_API_KEY',
  'AZURE_OPENAI_ENDPOINT',
  'SMTP_HOST',
  'GOOGLE_CLIENT_ID',
])
  process.env[key] = '';

const cleanup = () => fs.rmSync(dbDir, { recursive: true, force: true });
process.on('exit', cleanup);

await import(pathToFileURL(path.join(serverDir, 'src/index.js')).href);

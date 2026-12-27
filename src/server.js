import path from 'node:path';
import { openDb } from './db.js';
import { seed, DEMO_PASSWORD } from './seed.js';
import { createApp } from './app.js';

if (process.env.NODE_ENV === 'production') {
  console.error('This is a prototype with published demo passwords. See "Before real clients" in README.md.');
  process.exit(1);
}
const dataDir = path.join(import.meta.dirname, '..', 'data');
const db = openDb(dataDir);
seed(db, dataDir);
const port = Number(process.env.PORT) || 3000;
// Loopback only: other machines can't reach the demo.
createApp(db, dataDir).listen(port, '127.0.0.1', (err) => {
  if (err) throw err;
  console.log(`Client portal: http://localhost:${port}\nDemo password for every account: ${DEMO_PASSWORD}`);
});

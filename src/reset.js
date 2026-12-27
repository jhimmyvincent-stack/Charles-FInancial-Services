import { rmSync } from 'node:fs';
import path from 'node:path';
rmSync(path.join(import.meta.dirname, '..', 'data'), { recursive: true, force: true });
console.log('Demo data cleared. It is recreated on the next start.');

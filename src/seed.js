import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { hashPassword } from './auth.js';
import { TAX_YEAR } from './config.js';

export const DEMO_PASSWORD = 'demo-portal-only';

function tinyPdf(line) {
  const stream = `BT /F1 18 Tf 72 700 Td (${line}) Tj ET`;
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let out = '%PDF-1.4\n';
  const offsets = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  return `${out}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
}

// Every person here is invented.
export function seed(db, dataDir) {
  if (db.prepare('SELECT 1 FROM users').get()) return;
  const pass = hashPassword(DEMO_PASSWORD);
  const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();
  const add = (sql, ...a) => Number(db.prepare(sql).run(...a).lastInsertRowid);
  const user = (role, name, email) => add('INSERT INTO users (role, name, email, pass_hash) VALUES (?,?,?,?)', role, name, email, pass);
  const work = (c, title, stage, d) => add('INSERT INTO engagements (client_id, title, stage, updated_at) VALUES (?,?,?,?)', c, title, stage, ago(d));
  const need = (c, label, received = 0) => add('INSERT INTO requests (client_id, label, received) VALUES (?,?,?)', c, label, received);
  const msg = (c, from, body, d, read = 1) => add('INSERT INTO messages (client_id, sender_id, body, created_at, read) VALUES (?,?,?,?,?)', c, from, body, ago(d), read);
  const doc = (c, by, category, name, d) => {
    const stored = randomUUID(), body = tinyPdf(`SAMPLE ONLY - ${name}`);
    writeFileSync(path.join(dataDir, 'uploads', stored), body, { mode: 0o600 });
    add('INSERT INTO documents (client_id, uploaded_by, category, name, stored, size, created_at) VALUES (?,?,?,?,?,?,?)', c, by, category, name, stored, body.length, ago(d));
  };

  const admin = user('admin', 'Practice Admin', 'admin@example.com');
  const dana = user('client', 'Dana Sample', 'dana@example.com');
  const lee = user('client', 'Lee Example', 'lee@example.com');
  const bakery = user('client', 'Placeholder Bakery LLC', 'bakery@example.com');

  work(dana, `${TAX_YEAR} individual return`, 0, 2);
  need(dana, 'W-2 from your employer', 1); need(dana, '1099-INT from your bank'); need(dana, 'Copy of last year’s return');
  doc(dana, dana, 'W-2', 'W-2 sample.pdf', 3);
  msg(dana, dana, 'I uploaded my W-2. What else do you need?', 3);
  msg(dana, admin, 'Thanks, got it. I still need your 1099-INT and a copy of last year’s return. Both are on your list.', 2, 0);

  work(lee, 'IRS notice response', 2, 1);
  need(lee, 'All pages of the IRS notice', 1);
  doc(lee, lee, 'IRS or state notice', 'IRS notice sample.pdf', 9);
  doc(lee, admin, 'Letter', 'Draft response letter.pdf', 1);
  msg(lee, admin, 'The draft response is ready for you to review.', 1);
  msg(lee, lee, 'I read it and it looks right. Can we send it this week?', 0.2, 0);
  db.prepare('INSERT INTO intakes VALUES (?,?,?,?,?)').run(lee, TAX_YEAR, JSON.stringify({
    filing_status: 'Head of household', dependents: '1', changes: ['Changed jobs'], income: ['Wages (W-2)', 'Interest or dividends'],
    deductions: ['Child care'], foreign: 'No', notice: 'Yes', notes: 'The notice is about a prior year.' }), 1, ago(6));

  work(bakery, `${TAX_YEAR} business return`, 1, 5);
  need(bakery, 'Year-end profit and loss', 1); need(bakery, 'December bank statement');
}

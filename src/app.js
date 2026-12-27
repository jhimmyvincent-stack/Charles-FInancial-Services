import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { audit, now } from './db.js';
import { createAuth, checkPassword, hashPassword } from './auth.js';
import { TAX_YEAR, STAGES, CATEGORIES, INTAKE, MAX_UPLOAD_BYTES } from './config.js';

const root = path.join(import.meta.dirname, '..');
const COOKIE = 'portal_session';

// Allowed upload types: the file's first bytes must match its extension.
const SIGNATURES = {
  '.pdf': '25504446', '.jpg': 'ffd8ff', '.jpeg': 'ffd8ff', '.png': '89504e47', '.docx': '504b0304', '.xlsx': '504b0304'
};
const NOTICES = {
  uploaded: 'Document added.', sent: 'Message sent.', saved: 'Changes saved.',
  draft: 'Draft saved. You can come back and finish it later.', submitted: 'Questionnaire submitted. Thank you.',
  password: 'Password changed.'
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function createApp(db, dataDir) {
  const app = express();
  const auth = createAuth(db);
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }).single('file');
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);

  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', path.join(root, 'views'));
  Object.assign(app.locals, {
    TAX_YEAR, STAGES, CATEGORIES, INTAKE,
    date: (s) => new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    time: (s) => new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
    size: (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
  });

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin'
    });
    next();
  });
  app.use(express.static(path.join(root, 'public')));
  // The public website: plain files, so it can also be hosted on its own.
  app.use(express.static(path.join(root, 'site'), { extensions: ['html'] }));
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const token = (req.headers.cookie ?? '').split('; ').find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    req.user = token ? auth.session(token) : undefined;
    Object.assign(res.locals, { user: req.user, csrf: req.user?.csrf, notice: NOTICES[req.query.ok], page: '' });
    next();
  });
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  // --- Signed-out routes ---
  app.get('/login', (req, res) => (req.user ? res.redirect('/portal') : res.render('login', { error: null, email: '' })));
  app.post('/login', (req, res) => {
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') throw new HttpError(403, 'Please sign in from the portal itself.');
    const email = text(req.body?.email, 200);
    const { user, locked } = auth.login(email, String(req.body?.password ?? '').slice(0, 200));
    if (!user) {
      audit(db, null, 'login_failed', email);
      return res.status(locked ? 429 : 401).render('login', {
        email, error: locked ? 'Too many attempts. Try again in 15 minutes.' : 'That email and password don’t match. Check both and try again.'
      });
    }
    audit(db, user.id, 'login');
    res.cookie(COOKIE, auth.startSession(user.id), { httpOnly: true, sameSite: 'lax' });
    res.redirect('/portal');
  });

  // --- Everything below needs a session, and every POST needs that session's CSRF token ---
  app.use((req, res, next) => (req.user ? next() : res.redirect('/login')));
  app.use((req, res, next) => (req.method === 'POST' && req.is('multipart/form-data') ? upload(req, res, next) : next()));
  app.use((req, res, next) => {
    if (req.method === 'POST' && req.body?._csrf !== req.user.csrf) throw new HttpError(403, 'This form has expired. Go back, reload the page and try again.');
    next();
  });

  app.post('/logout', (req, res) => {
    auth.endSession(req.user.token_hash);
    audit(db, req.user.id, 'logout');
    res.clearCookie(COOKIE).redirect('/login');
  });
  app.get('/account', (req, res) => res.render('account', { page: 'account', error: null }));
  app.post('/account', (req, res) => {
    const { current = '', password = '' } = req.body;
    const stored = get('SELECT pass_hash FROM users WHERE id = ?', req.user.id).pass_hash;
    const error = !checkPassword(String(current), stored) ? 'Your current password is not correct.'
      : String(password).length < 12 ? 'Use at least 12 characters for the new password.' : null;
    if (error) return res.status(400).render('account', { page: 'account', error });
    auth.changePassword(req.user.id, String(password), req.user.token_hash);
    audit(db, req.user.id, 'password_changed');
    res.redirect('/account?ok=password');
  });
  app.get('/documents/:id', (req, res) => {
    const doc = get('SELECT * FROM documents WHERE id = ?', Number(req.params.id) || 0);
    // Same answer for "missing" and "someone else's", so ids can't be probed.
    if (!doc || (req.user.role !== 'admin' && doc.client_id !== req.user.id)) throw new HttpError(404, 'We couldn’t find that document.');
    audit(db, req.user.id, 'document_downloaded', `document ${doc.id}`);
    res.download(doc.stored, doc.name, { root: path.join(dataDir, 'uploads') });
  });

  // --- Shared by both roles ---
  function clientData(id) {
    const intake = get('SELECT * FROM intakes WHERE client_id = ? AND tax_year = ?', id, TAX_YEAR);
    return {
      engagements: all('SELECT * FROM engagements WHERE client_id = ? ORDER BY id DESC', id),
      requests: all('SELECT * FROM requests WHERE client_id = ? ORDER BY received, id', id),
      documents: all('SELECT d.*, u.role AS from_role FROM documents d JOIN users u ON u.id = d.uploaded_by WHERE client_id = ? ORDER BY d.id DESC', id),
      messages: all('SELECT m.*, u.name AS sender, u.role AS from_role FROM messages m JOIN users u ON u.id = m.sender_id WHERE client_id = ? ORDER BY m.id', id),
      intake: intake && { ...intake, data: JSON.parse(intake.data) }
    };
  }
  function saveUpload(req, clientId) {
    if (!req.file) throw new HttpError(400, 'Choose a file first.');
    const name = path.basename(Buffer.from(req.file.originalname, 'latin1').toString('utf8')).slice(-150);
    const sig = SIGNATURES[path.extname(name).toLowerCase()];
    if (!sig || !req.file.buffer.toString('hex', 0, 4).startsWith(sig)) throw new HttpError(400, 'That file type isn’t accepted. Use PDF, JPG, PNG, DOCX or XLSX.');
    const category = CATEGORIES.includes(req.body.category) ? req.body.category : 'Other';
    const stored = randomUUID();
    writeFileSync(path.join(dataDir, 'uploads', stored), req.file.buffer, { mode: 0o600 });
    const { lastInsertRowid } = run('INSERT INTO documents (client_id, uploaded_by, category, name, stored, size, created_at) VALUES (?,?,?,?,?,?,?)',
      clientId, req.user.id, category, name, stored, req.file.size, now());
    audit(db, req.user.id, 'document_uploaded', `document ${lastInsertRowid} for client ${clientId}`);
    return lastInsertRowid;
  }
  function saveMessage(req, clientId) {
    const body = text(req.body.body, 5000);
    if (!body) throw new HttpError(400, 'Write a message first.');
    run('INSERT INTO messages (client_id, sender_id, body, created_at) VALUES (?,?,?,?)', clientId, req.user.id, body, now());
    audit(db, req.user.id, 'message_sent', `client ${clientId}`);
  }
  const markRead = (clientId, fromRole) => run(
    'UPDATE messages SET read = 1 WHERE client_id = ? AND read = 0 AND sender_id IN (SELECT id FROM users WHERE role = ?)', clientId, fromRole);

  app.get('/portal', (req, res) => res.redirect(req.user.role === 'admin' ? '/admin' : '/home'));

  // --- Practice side ---
  const admin = express.Router();
  admin.use((req, res, next) => {
    if (req.user.role !== 'admin') throw new HttpError(404, 'We couldn’t find that page.');
    next();
  });
  admin.param('id', (req, res, next, id) => {
    req.client = get("SELECT id, name, email FROM users WHERE id = ? AND role = 'client'", Number(id) || 0);
    next(req.client ? undefined : new HttpError(404, 'We couldn’t find that client.'));
  });
  const addClientError = (res, error, values) => res.status(400).render('new-client', { page: 'clients', error, values });

  admin.get('/', (req, res) => res.render('admin', {
    page: 'clients',
    clients: all(`SELECT u.id, u.name, u.email,
      (SELECT stage FROM engagements WHERE client_id = u.id ORDER BY id DESC LIMIT 1) AS stage,
      (SELECT title FROM engagements WHERE client_id = u.id ORDER BY id DESC LIMIT 1) AS title,
      (SELECT COUNT(*) FROM requests WHERE client_id = u.id AND received = 0) AS waiting,
      (SELECT COUNT(*) FROM messages WHERE client_id = u.id AND sender_id = u.id AND read = 0) AS unread,
      (SELECT submitted FROM intakes WHERE client_id = u.id AND tax_year = ?) AS intake
      FROM users u WHERE role = 'client' ORDER BY unread DESC, u.name`, TAX_YEAR)
  }));
  admin.get('/activity', (req, res) => res.render('activity', {
    page: 'activity', rows: all('SELECT a.*, u.name FROM audit a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200')
  }));
  admin.get('/clients/new', (req, res) => res.render('new-client', { page: 'clients', error: null, values: {} }));
  admin.post('/clients', (req, res) => {
    const values = { name: text(req.body.name, 100), email: text(req.body.email, 200), title: text(req.body.title, 120) };
    if (!values.name || !values.title || !/^\S+@\S+\.\S+$/.test(values.email)) return addClientError(res, 'Enter a name, a valid email and the work you’re doing for them.', values);
    if (get('SELECT 1 FROM users WHERE email = ?', values.email)) return addClientError(res, 'Someone already uses that email.', values);
    const password = randomBytes(9).toString('base64url');
    const { lastInsertRowid: id } = run("INSERT INTO users (role, name, email, pass_hash) VALUES ('client',?,?,?)", values.name, values.email, hashPassword(password));
    run('INSERT INTO engagements (client_id, title, updated_at) VALUES (?,?,?)', id, values.title, now());
    audit(db, req.user.id, 'client_created', `client ${id}`);
    res.render('client-created', { page: 'clients', id, values, password });
  });
  admin.get('/clients/:id', (req, res) => {
    const data = clientData(req.client.id);
    markRead(req.client.id, 'client');
    audit(db, req.user.id, 'client_viewed', `client ${req.client.id}`);
    res.render('client', { page: 'clients', client: req.client, ...data });
  });
  const back = (req, res, ok, hash) => res.redirect(`/admin/clients/${req.client.id}?ok=${ok}#${hash}`);
  admin.post('/clients/:id/stage', (req, res) => {
    const stage = Number(req.body.stage);
    if (!STAGES[stage]) throw new HttpError(400, 'Choose a stage.');
    run('UPDATE engagements SET stage = ?, updated_at = ? WHERE id = ? AND client_id = ?', stage, now(), Number(req.body.engagement) || 0, req.client.id);
    audit(db, req.user.id, 'stage_changed', `client ${req.client.id}: ${STAGES[stage]}`);
    back(req, res, 'saved', 'status');
  });
  admin.post('/clients/:id/requests', (req, res) => {
    const label = text(req.body.label, 200);
    if (!label) throw new HttpError(400, 'Describe what you need from the client.');
    run('INSERT INTO requests (client_id, label) VALUES (?,?)', req.client.id, label);
    back(req, res, 'saved', 'requests');
  });
  admin.post('/clients/:id/requests/:rid', (req, res) => {
    run('UPDATE requests SET received = 1 - received WHERE id = ? AND client_id = ?', Number(req.params.rid) || 0, req.client.id);
    back(req, res, 'saved', 'requests');
  });
  admin.post('/clients/:id/documents', (req, res) => { saveUpload(req, req.client.id); back(req, res, 'uploaded', 'documents'); });
  admin.post('/clients/:id/messages', (req, res) => { saveMessage(req, req.client.id); back(req, res, 'sent', 'messages'); });
  admin.post('/clients/:id/intake/reopen', (req, res) => {
    run('UPDATE intakes SET submitted = 0 WHERE client_id = ? AND tax_year = ?', req.client.id, TAX_YEAR);
    audit(db, req.user.id, 'intake_reopened', `client ${req.client.id}`);
    back(req, res, 'saved', 'intake');
  });
  app.use('/admin', admin);

  // --- Client side: always scoped to req.user.id, never to an id from the request ---
  const client = express.Router();
  client.use((req, res, next) => {
    if (req.user.role !== 'client') return next('router');
    res.locals.unread = get(`SELECT COUNT(*) AS n FROM messages m JOIN users u ON u.id = m.sender_id
      WHERE client_id = ? AND read = 0 AND u.role = 'admin'`, req.user.id).n;
    next();
  });
  client.get('/home', (req, res) => res.render('home', { page: 'home', ...clientData(req.user.id) }));
  client.get('/documents', (req, res) => res.render('documents', { page: 'documents', ...clientData(req.user.id) }));
  client.post('/documents', (req, res) => {
    const docId = saveUpload(req, req.user.id);
    run('UPDATE requests SET received = 1, document_id = ? WHERE id = ? AND client_id = ?', docId, Number(req.body.request) || 0, req.user.id);
    res.redirect('/documents?ok=uploaded');
  });
  client.get('/messages', (req, res) => {
    const data = clientData(req.user.id);
    markRead(req.user.id, 'admin');
    res.locals.unread = 0;
    res.render('messages', { page: 'messages', ...data });
  });
  client.post('/messages', (req, res) => { saveMessage(req, req.user.id); res.redirect('/messages?ok=sent'); });
  client.get('/intake', (req, res) => res.render('intake', { page: 'intake', error: null, ...clientData(req.user.id) }));
  client.post('/intake', (req, res) => {
    const current = clientData(req.user.id);
    if (current.intake?.submitted) throw new HttpError(409, 'You already submitted this questionnaire. Send us a message if something needs to change.');
    const data = {};
    for (const q of INTAKE) {
      const v = req.body[q.key];
      if (q.type === 'checks') data[q.key] = [v ?? []].flat().filter((o) => q.options.includes(o));
      else if (q.type === 'select') data[q.key] = q.options.includes(v) ? v : '';
      else if (q.type === 'number') data[q.key] = /^\d{1,2}$/.test(v ?? '') ? v : '';
      else data[q.key] = text(v, 3000);
    }
    const missing = INTAKE.filter((q) => q.required && !data[q.key]);
    const submit = req.body.action === 'submit' && !missing.length;
    run(`INSERT INTO intakes VALUES (?,?,?,?,?) ON CONFLICT (client_id, tax_year)
      DO UPDATE SET data = excluded.data, submitted = excluded.submitted, updated_at = excluded.updated_at`,
      req.user.id, TAX_YEAR, JSON.stringify(data), submit ? 1 : 0, now());
    if (req.body.action === 'submit' && missing.length) {
      return res.status(400).render('intake', { page: 'intake', ...clientData(req.user.id),
        error: `Your answers are saved, but these still need one: ${missing.map((q) => q.label).join('; ')}.` });
    }
    if (submit) audit(db, req.user.id, 'intake_submitted', String(TAX_YEAR));
    res.redirect(submit ? '/intake?ok=submitted' : '/intake?ok=draft');
  });
  app.use(client);

  app.use(() => { throw new HttpError(404, 'We couldn’t find that page.'); });
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : err.status ?? (err instanceof multer.MulterError ? 400 : 500);
    if (status >= 500) console.error(err);
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'That file is over 10 MB. Try a smaller scan.'
      : err instanceof HttpError ? err.message : 'Something went wrong on our side. Please try again.';
    res.status(status).render('error', { message });
  });
  return app;
}

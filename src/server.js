import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, hydrate } from './db.js';
import { canonTraits, fit, pickTwin, linkStrength, prettyJoined, MIN_FIT, norm } from './match.js';
import { readCardImage, readerAvailable, fetchCardFromLink } from './reader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ db = openDb() } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => cb(null, /^image\/(png|jpeg|webp|gif)$/.test(file.mimetype)),
  });

  // ---- tiny per-IP rate limiter -------------------------------------------
  const hits = new Map();
  const limit = (key, max, windowMs) => (req, res, next) => {
    const k = `${key}:${req.ip}`;
    const now = Date.now();
    const h = hits.get(k)?.filter((t) => now - t < windowMs) || [];
    if (h.length >= max) return res.status(429).json({ error: 'Slow down a little and try again in a minute.' });
    h.push(now);
    hits.set(k, h);
    next();
  };

  // ---- data access ----------------------------------------------------------
  const q = {
    all: db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM profiles o WHERE o.twin_id = p.id) AS taken_count FROM profiles p`),
    byToken: db.prepare('SELECT * FROM profiles WHERE token = ?'),
    byId: db.prepare('SELECT * FROM profiles WHERE id = ?'),
    byHash: db.prepare('SELECT id FROM profiles WHERE card_hash = ?'),
    insert: db.prepare(`INSERT INTO profiles (token, card, me, artists, socials, card_hash) VALUES (?, ?, ?, ?, ?, ?)`),
    setTwin: db.prepare(`UPDATE profiles SET twin_id = ?, twin_hits = ?, twin_mutual = ?, twin_score = ?, linked_at = datetime('now') WHERE id = ?`),
    clearTwin: db.prepare('UPDATE profiles SET twin_id = NULL, twin_hits = NULL, twin_mutual = 0, twin_score = NULL, linked_at = NULL WHERE id = ?'),
    foundBy: db.prepare('SELECT * FROM profiles WHERE twin_id = ? ORDER BY linked_at DESC LIMIT 20'),
    skips: db.prepare('SELECT skipped_id FROM skips WHERE profile_id = ?'),
    addSkip: db.prepare('INSERT OR IGNORE INTO skips (profile_id, skipped_id) VALUES (?, ?)'),
    del: db.prepare('DELETE FROM profiles WHERE id = ?'),
    stats: db.prepare('SELECT COUNT(*) AS people, SUM(twin_id IS NOT NULL) AS linked FROM profiles'),
  };

  const pool = () => q.all.all().map(hydrate);

  function linkFor(profile, everyone = pool()) {
    const blocked = new Set(q.skips.all(profile.id).map((r) => r.skipped_id));
    const pick = pickTwin(profile, everyone, { blocked });
    if (!pick) return null;
    setTwin(profile, pick.profile);
    return pick;
  }

  function setTwin(profile, twin) {
    const f = fit(profile.card, twin.me);
    const back = fit(twin.card, profile.me);
    const mutual = !!back && back.score >= MIN_FIT;
    q.setTwin.run(twin.id, JSON.stringify(f.hits), mutual ? 1 : 0, linkStrength(profile, twin), profile.id);
  }

  // ---- validation ------------------------------------------------------------
  const HANDLE = /^[A-Za-z0-9._]{1,30}$/;
  function cleanSocials(s = {}) {
    const out = {};
    for (const k of ['instagram', 'x', 'tiktok', 'snapchat']) {
      const v = String(s[k] ?? '').trim().replace(/^@+/, '').replace(/^https?:\/\/\S+\//, '');
      if (!v) continue;
      if (!HANDLE.test(v)) throw Object.assign(new Error(`That ${k === 'x' ? 'X' : k} handle doesn’t look right`), { status: 400 });
      out[k] = v;
    }
    const wa = String(s.whatsapp ?? '').replace(/[^\d+]/g, '');
    if (wa) {
      if (!/^\+?\d{7,15}$/.test(wa)) throw Object.assign(new Error('Add your WhatsApp number with the country code, e.g. +233 24 123 4567'), { status: 400 });
      out.whatsapp = wa.startsWith('+') ? wa : `+${wa}`;
    }
    if (Object.keys(out).length === 0) throw Object.assign(new Error('Add at least one way for your twin to reach you'), { status: 400 });
    return out;
  }

  function checkTraits(t, who) {
    const c = canonTraits(t);
    if (!c.place.includes(',') && c.place.length < 2) throw Object.assign(new Error(`${who}: add a place like “Accra, Ghana”`), { status: 400 });
    if (c.age == null || c.age < 13 || c.age > 99) throw Object.assign(new Error(`${who}: age is missing`), { status: 400 });
    if (!c.sign) throw Object.assign(new Error(`${who}: pick a star sign`), { status: 400 });
    return c;
  }

  // ---- views -----------------------------------------------------------------
  const view = (t) => ({ ...t, joined: prettyJoined(t.joined) });
  function person(p, hitsList, mutual, viewer) {
    const mine = new Set(viewer.artists.map(norm));
    return {
      traits: view(p.me),
      artists: p.artists,
      sharedArtists: p.artists.filter((a) => mine.has(norm(a))),
      socials: p.socials,
      hits: hitsList,
      mutual,
      since: p.linkedAt,
    };
  }
  function profileView(p) {
    const twin = p.twinId ? hydrate(q.byId.get(p.twinId)) : null;
    const foundBy = q.foundBy.all(p.id).map(hydrate).filter((o) => o.id !== p.twinId);
    return {
      you: { card: view(p.card), me: view(p.me), artists: p.artists, socials: p.socials, createdAt: p.createdAt },
      twin: twin ? person(twin, p.twinHits, p.twinMutual, p) : null,
      foundBy: foundBy.map((o) => person(o, (fit(o.card, p.me) || { hits: [] }).hits, false, p)),
    };
  }

  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ error: e.status ? e.message : 'Something broke on our side. Try again.' });
    }
  };

  // ---- routes ----------------------------------------------------------------
  app.get('/api/config', (_req, res) => res.json({ serverReader: readerAvailable() }));

  app.get('/api/stats', (_req, res) => {
    const s = q.stats.get();
    res.json({ people: s.people || 0, linked: s.linked || 0 });
  });

  app.post('/api/read-card', limit('read', 12, 60_000), upload.single('card'), wrap(async (req, res) => {
    let img;
    if (req.file) img = { buffer: req.file.buffer, mediaType: req.file.mimetype };
    else if (req.body?.link) img = await fetchCardFromLink(String(req.body.link));
    else return res.status(400).json({ error: 'Upload your card screenshot or paste its link' });
    const traits = await readCardImage(img.buffer, img.mediaType);
    if (!traits.isTwinCard) return res.status(422).json({ error: 'That doesn’t look like an Audio Twin card. Try the one with “My Audio Twin” at the top.' });
    res.json({ traits, hash: crypto.createHash('sha256').update(img.buffer).digest('hex') });
  }));

  app.post('/api/profiles', limit('create', 5, 10 * 60_000), wrap(async (req, res) => {
    const b = req.body || {};
    if (b.adult !== true) return res.status(400).json({ error: 'You need to be 18 or older to use this' });
    const card = checkTraits(b.card, 'Twin card');
    const me = checkTraits(b.me, 'About you');
    if (me.age < 18) return res.status(400).json({ error: 'You need to be 18 or older to use this' });
    const artists = (Array.isArray(b.artists) ? b.artists : [])
      .map((a) => String(a).trim().slice(0, 60)).filter(Boolean).slice(0, 5);
    const socials = cleanSocials(b.socials);
    const hash = /^[a-f0-9]{64}$/.test(b.cardHash || '') ? b.cardHash : null;
    if (hash && q.byHash.get(hash)) {
      return res.status(409).json({ error: 'This exact card is already in. Open your personal link to see your twin, or delete that entry first.' });
    }

    const token = crypto.randomBytes(18).toString('base64url');
    const { lastInsertRowid } = q.insert.run(token, JSON.stringify(card), JSON.stringify(me),
      JSON.stringify(artists), JSON.stringify(socials), hash);
    const fresh = hydrate(q.byId.get(Number(lastInsertRowid)));

    // 1) find a twin for the newcomer
    linkFor(fresh);
    // 2) anyone whose card describes the newcomer: link them if they were
    //    waiting, or move them over if the newcomer is a clearly better fit
    const everyone = pool();
    for (const other of everyone) {
      if (other.id === fresh.id) continue;
      const f = fit(other.card, fresh.me);
      if (!f || f.score < MIN_FIT) continue;
      if (!other.twinId) linkFor(other, everyone);
      else if (linkStrength(other, fresh) > (other.twinScore ?? 0)) setTwin(other, fresh);
    }
    res.status(201).json({ token, ...profileView(hydrate(q.byId.get(fresh.id))) });
  }));

  app.get('/api/profiles/:token', limit('view', 60, 60_000), wrap(async (req, res) => {
    let p = hydrate(q.byToken.get(req.params.token));
    if (!p) return res.status(404).json({ error: 'We couldn’t find that link. It may have been deleted.' });
    if (!p.twinId && linkFor(p)) p = hydrate(q.byId.get(p.id));
    res.json(profileView(p));
  }));

  app.post('/api/profiles/:token/skip', limit('skip', 10, 60_000), wrap(async (req, res) => {
    let p = hydrate(q.byToken.get(req.params.token));
    if (!p) return res.status(404).json({ error: 'Link not found' });
    if (p.twinId) { q.addSkip.run(p.id, p.twinId); q.clearTwin.run(p.id); }
    p = hydrate(q.byId.get(p.id));
    linkFor(p);
    res.json(profileView(hydrate(q.byId.get(p.id))));
  }));

  app.delete('/api/profiles/:token', wrap(async (req, res) => {
    const p = q.byToken.get(req.params.token);
    if (!p) return res.status(404).json({ error: 'Link not found' });
    q.del.run(p.id);
    res.status(204).end();
  }));

  app.get('/me/:token', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, () => console.log(`twinline on http://localhost:${port}`));
}

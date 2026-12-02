import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fit, pickTwin, canonTraits, canonJoined, splitPlace } from '../src/match.js';
import { openDb } from '../src/db.js';
import { createApp } from '../src/server.js';

test('normalises card values', () => {
  assert.equal(canonJoined('August 2025'), '2025-08');
  assert.equal(canonJoined('aug 2025'), '2025-08');
  assert.deepEqual(splitPlace('Blantyre, Malawi'), { city: 'blantyre', country: 'malawi' });
  assert.equal(canonTraits({ sign: 'SAGITTARIUS' }).sign, 'Sagittarius');
});

test('fit rejects wrong country or age gap, ranks exact hits higher', () => {
  const card = canonTraits({ place: 'Blantyre, Malawi', age: 19, sign: 'Sagittarius', listen: 'Early evening', joined: 'August 2025' });
  const exact = canonTraits({ place: 'Blantyre, Malawi', age: 19, sign: 'Sagittarius', listen: 'Early evening', joined: 'August 2025' });
  const near = canonTraits({ place: 'Lilongwe, Malawi', age: 20, sign: 'Sagittarius' });
  assert.equal(fit(card, exact).score, 11);
  assert.ok(fit(card, near).score < 11);
  assert.equal(fit(card, { ...exact, place: 'Accra, Ghana' }), null);
  assert.equal(fit(card, { ...exact, age: 23 }), null);
});

test('pickTwin chooses randomly within the best tier only', () => {
  const card = canonTraits({ place: 'Accra, Ghana', age: 22, sign: 'Leo' });
  const me = canonTraits({ place: 'Kumasi, Ghana', age: 21, sign: 'Aries' });
  const seeker = { id: 1, card, me };
  const a = { id: 2, card: me, me: card };
  const b = { id: 3, card: me, me: card };
  const weak = { id: 4, card, me: canonTraits({ place: 'Tema, Ghana', age: 23, sign: 'Leo' }) };
  const seen = new Set();
  for (let i = 0; i < 40; i++) seen.add(pickTwin(seeker, [a, b, weak]).profile.id);
  assert.deepEqual([...seen].sort(), [2, 3]);
});

async function withServer(fn) {
  const app = createApp({ db: openDb(':memory:') });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.close(); }
}
const post = (base, path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('two people whose cards describe each other get linked both ways', () => withServer(async (base) => {
  const kofi = { place: 'Accra, Ghana', age: 22, sign: 'Leo', listen: 'Late night', joined: 'March 2019' };
  const ama = { place: 'Blantyre, Malawi', age: 19, sign: 'Sagittarius', listen: 'Early evening', joined: 'August 2025' };

  let r = await post(base, '/api/profiles', { adult: true, card: ama, me: kofi, artists: ['Kweku Smoke', 'Drake'], socials: { instagram: '@kofi', whatsapp: '+233 24 111 2222' } });
  assert.equal(r.status, 201);
  const k = await r.json();
  assert.equal(k.twin, null, 'nobody to match yet');

  // a decoy in the right country but wrong sign
  await post(base, '/api/profiles', { adult: true, card: kofi, me: { ...ama, sign: 'Pisces' }, socials: { x: 'decoy' } });

  r = await post(base, '/api/profiles', { adult: true, card: kofi, me: ama, artists: ['kweku smoke'], socials: { x: 'ama_x', snapchat: 'ama.snaps' } });
  const a = await r.json();
  assert.equal(a.twin.socials.instagram, 'kofi');
  assert.equal(a.twin.socials.whatsapp, '+233241112222');
  assert.deepEqual(a.twin.sharedArtists, ['Kweku Smoke']);
  assert.ok(a.twin.mutual);

  const again = await (await fetch(`${base}/api/profiles/${k.token}`)).json();
  assert.equal(again.twin.socials.x, 'ama_x', 'waiting person got linked when their twin arrived');
  assert.ok(!JSON.stringify(again).includes(a.token), 'tokens never leak');
}));

test('validation: adults only, at least one contact', () => withServer(async (base) => {
  const t = { place: 'Accra, Ghana', age: 22, sign: 'Leo' };
  assert.equal((await post(base, '/api/profiles', { adult: false, card: t, me: t, socials: { x: 'a' } })).status, 400);
  assert.equal((await post(base, '/api/profiles', { adult: true, card: t, me: { ...t, age: 16 }, socials: { x: 'a' } })).status, 400);
  assert.equal((await post(base, '/api/profiles', { adult: true, card: t, me: t, socials: {} })).status, 400);
}));

test('skip finds someone else and delete removes data', () => withServer(async (base) => {
  const card = { place: 'Accra, Ghana', age: 22, sign: 'Leo' };
  const me = { place: 'Kumasi, Ghana', age: 25, sign: 'Virgo' };
  const seeker = await (await post(base, '/api/profiles', { adult: true, card, me, socials: { x: 's' } })).json();
  await post(base, '/api/profiles', { adult: true, card: me, me: card, socials: { x: 'one' } });
  await post(base, '/api/profiles', { adult: true, card: me, me: card, socials: { x: 'two' } });
  const first = (await (await fetch(`${base}/api/profiles/${seeker.token}`)).json()).twin.socials.x;
  const second = (await (await post(base, `/api/profiles/${seeker.token}/skip`, {})).json()).twin.socials.x;
  assert.notEqual(first, second);
  assert.equal((await fetch(`${base}/api/profiles/${seeker.token}`, { method: 'DELETE' })).status, 204);
  assert.equal((await fetch(`${base}/api/profiles/${seeker.token}`)).status, 404);
}));

test('a closer match arriving later replaces a weaker link', () => withServer(async (base) => {
  const card = { place: 'Accra, Ghana', age: 22, sign: 'Leo', joined: 'March 2019' };
  const seeker = await (await post(base, '/api/profiles', { adult: true, card, me: { place: 'Tema, Ghana', age: 30, sign: 'Virgo' }, socials: { x: 's' } })).json();
  await post(base, '/api/profiles', { adult: true, card: { place: 'x, Peru', age: 40, sign: 'Leo' }, me: { place: 'Kumasi, Ghana', age: 22, sign: 'Leo' }, socials: { x: 'close' } });
  assert.equal((await (await fetch(`${base}/api/profiles/${seeker.token}`)).json()).twin.socials.x, 'close');
  await post(base, '/api/profiles', { adult: true, card: { place: 'x, Peru', age: 40, sign: 'Leo' }, me: card, socials: { x: 'exact' } });
  assert.equal((await (await fetch(`${base}/api/profiles/${seeker.token}`)).json()).twin.socials.x, 'exact');
}));

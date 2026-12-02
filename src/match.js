// Matching logic. A "card" is what Spotify printed on someone's Audio Twin
// card: it describes the TWIN, not the uploader. A "me" profile is what the
// uploader told us about themselves. A finds B when A.card matches B.me.

export const SIGNS = [
  'Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo',
  'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces',
];

export const LISTEN_TIMES = [
  'Early morning', 'Morning', 'Midday', 'Afternoon',
  'Early evening', 'Evening', 'Late night', 'Night',
];

export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December',
];

export function norm(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9, ]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// "Blantyre, Malawi" -> { city: 'blantyre', country: 'malawi' }
export function splitPlace(place) {
  const parts = norm(place).split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return { city: '', country: '' };
  if (parts.length === 1) return { city: parts[0], country: parts[0] };
  return { city: parts[0], country: parts[parts.length - 1] };
}

export function canonSign(s) {
  const n = norm(s);
  return SIGNS.find((x) => x.toLowerCase() === n) || '';
}

export function canonListen(s) {
  const n = norm(s).replace(/\s+/g, ' ');
  return LISTEN_TIMES.find((x) => x.toLowerCase() === n) || (n ? s.trim() : '');
}

// "August 2025" / "aug 2025" / "2025-08" -> "2025-08"
export function canonJoined(s) {
  const n = norm(s);
  if (!n) return '';
  let m = n.match(/^(\d{4})[ -](\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  m = n.match(/([a-z]+) ?(\d{4})/);
  if (m) {
    const idx = MONTHS.findIndex((mo) => mo.toLowerCase().startsWith(m[1].slice(0, 3)));
    if (idx >= 0) return `${m[2]}-${String(idx + 1).padStart(2, '0')}`;
  }
  m = n.match(/(\d{4})/);
  return m ? m[1] : '';
}

export function prettyJoined(c) {
  if (!c) return '';
  const [y, mo] = c.split('-');
  return mo ? `${MONTHS[Number(mo) - 1]} ${y}` : y;
}

// Clean up and validate one set of traits (works for card and me).
export function canonTraits(t = {}) {
  const age = Number.parseInt(t.age, 10);
  return {
    place: String(t.place ?? '').trim().slice(0, 80),
    age: Number.isFinite(age) ? age : null,
    sign: canonSign(t.sign),
    listen: canonListen(t.listen ?? ''),
    joined: canonJoined(t.joined ?? ''),
  };
}

// How well a card (what Spotify says about the twin) fits a person.
// Returns null when the person can't be that twin at all.
export function fit(card, me) {
  const a = splitPlace(card.place);
  const b = splitPlace(me.place);
  if (!a.country || a.country !== b.country) return null;
  if (card.age == null || me.age == null || Math.abs(card.age - me.age) > 1) return null;

  let score = 0;
  const hits = [];
  if (a.city === b.city) { score += 3; hits.push('place'); } else score += 1;
  if (card.age === me.age) { score += 3; hits.push('age'); } else score += 1;
  if (card.sign && me.sign && card.sign !== me.sign) return null; // Spotify knows their sign: a different one isn't them
  if (card.sign && card.sign === me.sign) { score += 2; hits.push('sign'); }
  if (card.listen && me.listen && norm(card.listen) === norm(me.listen)) { score += 1; hits.push('listen'); }
  if (card.joined && me.joined) {
    if (card.joined === me.joined) { score += 2; hits.push('joined'); }
    else if (card.joined.slice(0, 4) === me.joined.slice(0, 4)) score += 0.5;
    else score -= 1;
  }
  return { score, hits };
}

export const MAX_FIT = 11; // 3 + 3 + 2 + 1 + 2
export const MIN_FIT = 6; // below this we'd rather keep waiting

// Pick a twin for `seeker` among `pool` (other profiles).
// The best-scoring candidates form a tier; one is chosen at random, preferring
// people nobody has been linked to yet and links that also work both ways.
export function pickTwin(seeker, pool, { blocked = new Set(), rand = Math.random } = {}) {
  const scored = [];
  for (const p of pool) {
    if (p.id === seeker.id || blocked.has(p.id)) continue;
    const f = fit(seeker.card, p.me);
    if (!f || f.score < MIN_FIT) continue;
    const back = fit(p.card, seeker.me);
    const mutual = !!back && back.score >= MIN_FIT;
    const total = f.score + (mutual ? 2 : 0) + (p.takenCount ? 0 : 0.5);
    scored.push({ p, f, mutual, total });
  }
  if (scored.length === 0) return null;
  const best = Math.max(...scored.map((s) => s.total));
  const tier = scored.filter((s) => s.total >= best - 0.25);
  const choice = tier[Math.floor(rand() * tier.length)];
  return { profile: choice.p, hits: choice.f.hits, score: choice.f.score, mutual: choice.mutual, total: choice.total };
}

// Strength of a single link, comparable with pickTwin's `total` (minus the
// small "nobody has them yet" nudge, so an existing link is never replaced by an equal one).
export function linkStrength(seeker, candidate) {
  const f = fit(seeker.card, candidate.me);
  if (!f) return null;
  const back = fit(candidate.card, seeker.me);
  return f.score + (back && back.score >= MIN_FIT ? 2 : 0);
}

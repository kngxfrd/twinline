const SIGNS = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'];
const LISTEN = ['Early morning', 'Morning', 'Midday', 'Afternoon', 'Early evening', 'Evening', 'Late night', 'Night'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PLATFORMS = {
  instagram: { label: 'Instagram', url: (h) => `https://instagram.com/${h}`, show: (h) => `@${h}` },
  x: { label: 'X', url: (h) => `https://x.com/${h}`, show: (h) => `@${h}` },
  tiktok: { label: 'TikTok', url: (h) => `https://www.tiktok.com/@${h}`, show: (h) => `@${h}` },
  snapchat: { label: 'Snapchat', url: (h) => `https://www.snapchat.com/add/${h}`, show: (h) => h },
  whatsapp: {
    label: 'WhatsApp',
    url: (n) => `https://wa.me/${n.replace(/\D/g, '')}?text=${encodeURIComponent('hey, I think we’re audio twins')}`,
    show: (n) => n,
  },
};

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const state = { card: null, cardHash: null, me: null, artists: [], token: localStorage.getItem('twinline.token'), config: {} };

// ---------- setup ---------------------------------------------------------------
for (const sel of $$('[data-signs]')) sel.innerHTML = `<option value="" disabled selected>Pick</option>${SIGNS.map((s) => `<option>${s}</option>`).join('')}`;
for (const sel of $$('[data-listen]')) sel.innerHTML = `<option value="">Not sure</option>${LISTEN.map((s) => `<option>${s}</option>`).join('')}`;
for (const sel of $$('[data-months]')) sel.innerHTML = `<option value="">Month</option>${MONTHS.map((m) => `<option>${m}</option>`).join('')}`;

fetch('/api/config').then((r) => r.json()).then((c) => { state.config = c; }).catch(() => {});
fetch('/api/stats').then((r) => r.json()).then(({ people }) => {
  if (people >= 10) { const el = $('[data-stat]'); el.textContent = `${people.toLocaleString()} cards in so far`; el.hidden = false; }
}).catch(() => {});

// ---------- navigation ---------------------------------------------------------
const ORDER = ['card', 'me', 'contact'];
function go(name, { push = true } = {}) {
  for (const s of $$('.screen')) s.hidden = s.dataset.screen !== name;
  document.body.classList.toggle('is-violet', name === 'me');
  const i = ORDER.indexOf(name);
  const prog = $('.progress');
  prog.hidden = i < 0;
  $$('li', prog).forEach((li, j) => li.classList.toggle('on', j <= i));
  $('[data-action=delete]').hidden = !state.token;
  if (push && history.state?.screen !== name) history.pushState({ screen: name }, '', name === 'result' && state.token ? `/me/${state.token}` : (i >= 0 || name === 'home' ? '/' : location.pathname));
  window.scrollTo({ top: 0, behavior: 'instant' });
  const heading = $(`[data-screen=${name}] h1, [data-screen=${name}] h2, [data-screen=${name}] .display`);
  heading?.setAttribute('tabindex', '-1');
  heading?.focus({ preventScroll: true });
}
window.addEventListener('popstate', (e) => go(e.state?.screen || 'home', { push: false }));
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-go]');
  if (t) go(t.dataset.go);
});

const showError = (where, msg) => { $(`[data-error=${where}]`).textContent = msg || ''; };

// ---------- step 1: read the card ---------------------------------------------
const uploadBox = $('[data-upload]');
const reading = $('[data-reading]');
const cardForm = $('[data-cardform]');
const drop = $('.drop');

drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('[data-file]').click(); } });
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) readFile(f); });
$('[data-file]').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) readFile(f); e.target.value = ''; });

$('[data-linkform]').addEventListener('submit', async (e) => {
  e.preventDefault();
  const link = $('#cardlink').value.trim();
  if (!link) return;
  showError('card');
  setReading(true, null, 'Opening your link…');
  try {
    const r = await fetch('/api/read-card', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ link }) });
    const data = await r.json();
    if (!r.ok) throw new Error(r.status === 501 ? 'Links can’t be read on this server yet. Upload the screenshot instead.' : data.error);
    state.cardHash = data.hash;
    fillCard(data.traits, 'Here’s what we read. Fix anything that’s off.');
  } catch (err) {
    setReading(false);
    showError('card', err.message);
  }
});

async function readFile(file) {
  if (!/^image\//.test(file.type)) return showError('card', 'That file isn’t an image. Upload a PNG or JPG screenshot.');
  showError('card');
  setReading(true, URL.createObjectURL(file), 'Reading your card…');
  state.cardHash = await sha256(file);
  try {
    if (state.config.serverReader !== false) {
      const body = new FormData();
      body.append('card', file);
      const r = await fetch('/api/read-card', { method: 'POST', body });
      const data = await r.json().catch(() => ({}));
      if (r.ok) return fillCard(data.traits, 'Here’s what we read. Fix anything that’s off.');
      if (r.status === 422) { setReading(false); return showError('card', data.error); }
      if (r.status !== 501) throw new Error(data.error);
    }
    $('[data-reading-text]').textContent = 'Reading your card on this device…';
    const traits = await readInBrowser(file);
    fillCard(traits, filled(traits) >= 3 ? 'Here’s what we read. Check every line, the text on these cards is tricky.' : 'We could only read part of it. Fill in the rest from your card.');
  } catch {
    fillCard({}, 'We couldn’t read that one. Type the details from your card.');
  }
}

function setReading(on, src, text) {
  uploadBox.hidden = on;
  reading.hidden = !on;
  cardForm.hidden = true;
  if (src) $('[data-preview]').src = src;
  $('[data-preview]').hidden = !src;
  if (text) $('[data-reading-text]').textContent = text;
}

const filled = (t) => ['place', 'age', 'sign', 'listen', 'joined'].filter((k) => t[k]).length;

function fillCard(t, note) {
  reading.hidden = true;
  uploadBox.hidden = true;
  cardForm.hidden = false;
  $('[data-cardnote]').textContent = note;
  setTraits(cardForm, t);
  (cardForm.querySelector(':invalid, .tc-place:placeholder-shown') || $('button[type=submit]', cardForm)).focus();
}

function setTraits(form, t = {}) {
  form.elements.place.value = t.place || '';
  form.elements.age.value = t.age || '';
  form.elements.sign.value = SIGNS.includes(t.sign) ? t.sign : '';
  form.elements.listen.value = LISTEN.find((l) => l.toLowerCase() === String(t.listen || '').toLowerCase()) || '';
  const [mo, yr] = String(t.joined || '').split(' ');
  form.elements.month.value = MONTHS.includes(mo) ? mo : '';
  form.elements.year.value = /^\d{4}$/.test(yr || '') ? yr : '';
}

function getTraits(form) {
  const f = form.elements;
  return {
    place: f.place.value.trim(),
    age: Number(f.age.value) || null,
    sign: f.sign.value,
    listen: f.listen.value,
    joined: [f.month.value, f.year.value].filter(Boolean).join(' '),
  };
}

$('[data-action=manual]').addEventListener('click', () => { state.cardHash = null; fillCard({}, 'Type what’s printed on your card.'); });
$('[data-action=reupload]').addEventListener('click', () => { cardForm.hidden = true; uploadBox.hidden = false; showError('card'); });

cardForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const t = getTraits(cardForm);
  if (!t.place.includes(',')) return showError('card', 'Write the place like it is on the card, e.g. “Blantyre, Malawi”.');
  showError('card');
  state.card = t;
  go('me');
});

// ---------- step 2: about you ---------------------------------------------------
const meForm = $('[data-meform]');
const artistIn = $('[data-artist-in]');
function renderChips() {
  $('[data-chips]').innerHTML = state.artists.map((a, i) => `<li><button type="button" data-i="${i}" aria-label="Remove ${esc(a)}">${esc(a)}</button></li>`).join('');
  artistIn.hidden = state.artists.length >= 5;
}
artistIn.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ',') return;
  e.preventDefault();
  addArtist();
});
artistIn.addEventListener('blur', addArtist);
function addArtist() {
  const v = artistIn.value.trim().replace(/,$/, '');
  if (v && state.artists.length < 5 && !state.artists.some((a) => a.toLowerCase() === v.toLowerCase())) state.artists.push(v);
  artistIn.value = '';
  renderChips();
}
$('[data-chips]').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.artists.splice(Number(b.dataset.i), 1);
  renderChips();
  artistIn.focus();
});
meForm.addEventListener('submit', (e) => {
  e.preventDefault();
  addArtist();
  const t = getTraits(meForm);
  if (!t.place.includes(',')) return showError('me', 'Add your city and country, e.g. “Accra, Ghana”.');
  if (t.age < 18) return showError('me', 'You need to be 18 or older to use this.');
  showError('me');
  state.me = t;
  go('contact');
});

// ---------- step 3: contact + submit --------------------------------------------
$('[data-socialform]').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target.elements;
  const socials = Object.fromEntries(Object.keys(PLATFORMS).map((k) => [k, f[k].value.trim()]).filter(([, v]) => v));
  if (!Object.keys(socials).length) return showError('contact', 'Add at least one way for your twin to reach you.');
  if (!state.card || !state.me) return go('card');
  showError('contact');
  const btn = $('button[type=submit]', e.target);
  btn.disabled = true;
  go('search');
  const started = Date.now();
  try {
    const r = await fetch('/api/profiles', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ card: state.card, me: state.me, artists: state.artists, socials, adult: f.adult.checked, cardHash: state.cardHash }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    state.token = data.token;
    localStorage.setItem('twinline.token', data.token);
    await wait(Math.max(0, 1800 - (Date.now() - started)));
    render(data, true);
  } catch (err) {
    go('contact');
    showError('contact', err.message || 'Couldn’t save that. Check your connection and try again.');
  } finally {
    btn.disabled = false;
  }
});

// ---------- result -----------------------------------------------------------------
let poll;
function render(data, fresh = false) {
  const box = $('[data-result]');
  box.innerHTML = '';
  clearInterval(poll);
  if (data.twin) {
    box.append(twinCard(data.twin, 'Your audio twin', fresh));
  } else {
    const w = $('#tpl-waiting').content.cloneNode(true);
    $('[data-mylink]', w).value = `${location.origin}/me/${state.token}`;
    box.append(w);
    poll = setInterval(refresh, 25_000);
  }
  if (data.foundBy?.length) box.append(foundBy(data.foundBy, !!data.twin));
  go('result');
}

function twinCard(p, kicker, animate) {
  const n = $('#tpl-found').content.cloneNode(true);
  $('[data-kicker]', n).textContent = kicker;
  const first = ['instagram', 'x', 'tiktok', 'snapchat'].find((k) => p.socials[k]);
  $('[data-name]', n).textContent = first ? PLATFORMS[first].show(p.socials[first]) : 'Your twin';
  $('[data-score]', n).textContent = `${p.hits.length} of 5 match`;
  $('[data-mutual]', n).hidden = !p.mutual;
  const t = p.traits;
  const rows = [
    ['place', 'Located close to', t.place],
    ['age', 'Age', t.age],
    ['sign', 'Star sign', t.sign],
    ['listen', 'Usually listens', t.listen],
    ['joined', 'Joined', t.joined],
  ].filter(([, , v]) => v);
  $('[data-stats]', n).innerHTML = rows.map(([k, label, v]) =>
    `<div class="${p.hits.includes(k) ? 'hit' : ''}"><dt>${label}</dt><dd>${esc(v)}</dd></div>`).join('');
  if (p.sharedArtists?.length) {
    const s = $('[data-shared]', n);
    s.hidden = false;
    $('ul', s).innerHTML = p.sharedArtists.map((a) => `<li>${esc(a)}</li>`).join('');
  }
  $('[data-reach]', n).innerHTML = Object.entries(p.socials).map(([k, v]) =>
    `<a href="${PLATFORMS[k].url(v)}" target="_blank" rel="noopener noreferrer"><span>${PLATFORMS[k].label}</span><span>${esc(PLATFORMS[k].show(v))}</span></a>`).join('');
  if (animate) $('[data-card]', n).classList.add('in');
  return n;
}

function foundBy(list, hasTwin) {
  const sec = document.createElement('section');
  sec.className = 'also';
  sec.innerHTML = `<h3>${list.length === 1 ? 'Someone’s card points to you' : `${list.length} cards point to you`}</h3>
    <p>${hasTwin ? 'Your card led you to someone else, but these people’s cards describe you.' : 'Your twin isn’t here yet, but these people’s cards describe you.'}</p>
    ${list.map((p) => {
      const links = Object.entries(p.socials).map(([k, v]) => `<a href="${PLATFORMS[k].url(v)}" target="_blank" rel="noopener noreferrer">${PLATFORMS[k].label}</a>`).join('');
      return `<div class="mini"><b>${esc(p.traits.place.split(',')[0])}, ${esc(p.traits.age)}</b>${links}<small>${esc(p.traits.sign)}${p.sharedArtists.length ? `, also plays ${esc(p.sharedArtists.join(', '))}` : ''}</small></div>`;
    }).join('')}`;
  return sec;
}

async function load(token) {
  const r = await fetch(`/api/profiles/${encodeURIComponent(token)}`);
  if (r.status === 404) { forget(); go('home'); return null; }
  return r.json();
}
async function refresh() {
  const data = await load(state.token).catch(() => null);
  if (data?.twin) render(data, true);
}

document.addEventListener('click', async (e) => {
  const a = e.target.closest('[data-action]')?.dataset.action;
  if (!a) return;
  if (a === 'resume') { const d = await load(state.token); if (d) render(d); }
  if (a === 'copy') {
    const inp = $('[data-mylink]');
    await navigator.clipboard?.writeText(inp.value).catch(() => inp.select());
    e.target.textContent = 'Copied';
  }
  if (a === 'share') {
    const url = $('[data-mylink]').value;
    if (navigator.share) navigator.share({ title: 'My twinline link', url }).catch(() => {});
    else location.href = `mailto:?subject=${encodeURIComponent('My twinline link')}&body=${encodeURIComponent(url)}`;
  }
  if (a === 'skip') {
    e.target.disabled = true;
    const r = await fetch(`/api/profiles/${state.token}/skip`, { method: 'POST' });
    const d = await r.json();
    if (!d.twin) d.skipped = true;
    render(d, true);
  }
  if (a === 'delete') {
    if (!confirm('Delete your card, your details and your link? Your twin will no longer see your handles.')) return;
    await fetch(`/api/profiles/${state.token}`, { method: 'DELETE' });
    forget();
    location.href = '/';
  }
});

function forget() { localStorage.removeItem('twinline.token'); state.token = null; }

// ---------- boot -------------------------------------------------------------------
(async () => {
  const m = location.pathname.match(/^\/me\/([\w-]{10,})$/);
  if (m) {
    state.token = m[1];
    localStorage.setItem('twinline.token', m[1]);
    const d = await load(m[1]);
    if (d) { history.replaceState({ screen: 'result' }, '', location.pathname); return render(d); }
  }
  if (state.token) $('[data-action=resume]').hidden = false;
  history.replaceState({ screen: 'home' }, '', '/');
  go('home', { push: false });
})();

// ---------- helpers ---------------------------------------------------------------
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function sha256(file) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

// Fallback reader: OCR in the browser when the server has no vision key.
async function readInBrowser(file) {
  if (!window.Tesseract) {
    await new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
      s.onload = ok; s.onerror = fail;
      document.head.append(s);
    });
  }
  const img = await createImageBitmap(file);
  // The text sits in the middle band of the card; crop it, invert and boost contrast.
  const top = Math.round(img.height * 0.25);
  const h = Math.round(img.height * 0.40);
  const c = document.createElement('canvas');
  c.width = img.width; c.height = h;
  const ctx = c.getContext('2d');
  ctx.filter = 'grayscale(1) invert(1) contrast(2.2)';
  ctx.drawImage(img, 0, top, img.width, h, 0, 0, img.width, h);
  const { data } = await window.Tesseract.recognize(c, 'eng');
  return parseCardText(data.text);
}

export function parseCardText(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const all = lines.join(' ');
  const out = {};
  const ci = lines.findIndex((l) => /close\s*to/i.test(l));
  const placeLine = (ci >= 0 ? lines.slice(ci + 1) : lines).find((l) => /^[A-Za-zÀ-ÿ' .-]+,\s*[A-Za-zÀ-ÿ' .-]+$/.test(l));
  if (placeLine) out.place = placeLine.replace(/\s+/g, ' ');
  const sign = SIGNS.find((s) => new RegExp(s.replace(/t+/g, 't+'), 'i').test(all));
  if (sign) out.sign = sign;
  const joined = all.match(new RegExp(`(${MONTHS.join('|')})\\s*(20\\d\\d)`, 'i'));
  if (joined) out.joined = `${joined[1][0].toUpperCase()}${joined[1].slice(1).toLowerCase()} ${joined[2]}`;
  const listen = [...LISTEN].sort((a, b) => b.length - a.length).find((l) => new RegExp(l.replace(' ', '\\s*'), 'i').test(all.replace(/usually listens/i, '')));
  if (listen) out.listen = listen;
  const ageLine = lines.find((l) => /^\s*\d{2}\b/.test(l) && !/20\d\d/.test(l));
  const age = ageLine?.match(/\d{2}/)?.[0];
  if (age && +age >= 13 && +age <= 99) out.age = +age;
  return out;
}

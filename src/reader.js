// Reads an Audio Twin card image with Claude's vision API, and resolves
// share links to the card image behind them.
import dns from 'node:dns/promises';
import net from 'node:net';
import { canonTraits, prettyJoined } from './match.js';

const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';

const PROMPT = `This should be a screenshot of a Spotify Wrapped "Audio Twin" card.
It lists: "Located close to" (a place), "Age", "Star sign", "Usually listens" (a time of day) and "Joined Spotify" (month and year).
Reply with JSON only, no prose:
{"is_twin_card": true|false, "place": "", "age": 0, "sign": "", "listen": "", "joined": ""}
Copy values exactly as printed. Use "" or 0 for anything you can't read. If the image is not an Audio Twin card, set is_twin_card to false.`;

export const readerAvailable = () => !!process.env.ANTHROPIC_API_KEY;

export async function readCardImage(buffer, mediaType) {
  if (!readerAvailable()) {
    const e = new Error('Server card reader is not configured');
    e.status = 501;
    throw e;
  }
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 300,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: buffer.toString('base64') } },
          { type: 'text', text: PROMPT },
        ],
      }],
    }),
  });
  if (!res.ok) {
    const e = new Error(`Card reader failed (${res.status})`);
    e.status = 502;
    throw e;
  }
  const data = await res.json();
  const text = data.content?.map((c) => c.text || '').join('') || '';
  const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  const t = canonTraits(json);
  return {
    isTwinCard: json.is_twin_card !== false,
    place: t.place,
    age: t.age,
    sign: t.sign,
    listen: t.listen,
    joined: prettyJoined(t.joined),
  };
}

function isPrivateIp(ip) {
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:127.') || l === '::';
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

async function safeFetch(rawUrl, accept) {
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw Object.assign(new Error('Only web links work here'), { status: 400 });
  const { address } = await dns.lookup(url.hostname);
  if (isPrivateIp(address)) throw Object.assign(new Error('That link can’t be opened'), { status: 400 });
  const res = await fetch(url, {
    headers: { accept, 'user-agent': 'Mozilla/5.0 (compatible; twinline/1.0)' },
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw Object.assign(new Error(`Link returned ${res.status}`), { status: 400 });
  return res;
}

// A share link points at a web page; the card is its og:image.
export async function fetchCardFromLink(link) {
  let res = await safeFetch(link, 'text/html,image/*');
  let type = (res.headers.get('content-type') || '').split(';')[0];
  if (!type.startsWith('image/')) {
    const html = (await res.text()).slice(0, 500_000);
    const m = html.match(/<meta[^>]+(?:property|name)=["']og:image(?::secure_url)?["'][^>]*content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']og:image["']/i);
    if (!m) throw Object.assign(new Error('No card image found behind that link — upload the screenshot instead'), { status: 422 });
    res = await safeFetch(new URL(m[1].replace(/&amp;/g, '&'), res.url).toString(), 'image/*');
    type = (res.headers.get('content-type') || '').split(';')[0];
  }
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(type)) {
    throw Object.assign(new Error('That link isn’t an image we can read'), { status: 422 });
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 8 * 1024 * 1024) throw Object.assign(new Error('Image too large'), { status: 413 });
  return { buffer: buf, mediaType: type };
}

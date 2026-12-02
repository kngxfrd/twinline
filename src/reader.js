// Reads an Audio Twin card image with Claude's vision API.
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
      max_tokens: 1000,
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

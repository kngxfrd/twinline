# twinline

Upload your Audio Twin card from this year's Wrapped, and twinline links you to the real person it describes. You get their Instagram, X, TikTok, Snapchat or WhatsApp.

## How matching works

- **Card:** what Wrapped printed about your twin (place, age, star sign, when they usually listen, when they joined).
- **Me:** the same five things about *you*, filled in the way Wrapped would write them.
- **A finds B** when A's card fits B's "me". The rules:
  - Same country and age within one year, or no match at all.
  - A different star sign also rules them out.
  - Points: same city +3, exact age +3, sign +2, listening time +1, joined month +2.
  - A link needs at least 6 points.
- Among the top scorers, one is picked **at random**. Links that work both ways, and people nobody is linked to yet, get a small boost.
- If nobody fits yet, you wait. As soon as someone arrives whose details fit your card, you're linked. If you're already linked and a clearly better fit arrives later, you move to them.
- "Not them?" skips that person for good and picks again.
- Anyone whose card points to you appears under "cards that point to you", even if your own card led you elsewhere.
- Handles are shown **only** to linked people. Every person gets a private link (`/me/<token>`). Nobody signs up, and "Delete my data" removes everything.
- The card image is never stored. Only the extracted details and a hash are kept, so the same screenshot can't be submitted twice.

## Reading the card

- If `ANTHROPIC_API_KEY` is set, the server reads uploads and share links with Claude vision (`CLAUDE_MODEL`, default `claude-haiku-5-5`). A share link is resolved through its `og:image`.
- Without a key, the browser runs OCR on the screenshot (Tesseract.js from jsDelivr).
- Either way, the user checks and edits the details before anything is saved.

## Run

Requires Node 22.5 or newer. It uses the built-in `node:sqlite`, so there are no native dependencies.

```
npm install
npm start            # http://localhost:3000
npm test
```

Environment variables: `PORT`, `DB_PATH` (default `./data/twinline.db`), `ANTHROPIC_API_KEY`, `CLAUDE_MODEL`.

## Deploy (Railway)

1. Push this folder to GitHub and create a Railway service from it. The start command is `npm start`.
2. Add a volume mounted at `/data` and set `DB_PATH=/data/twinline.db`.
3. Set `ANTHROPIC_API_KEY`.

## Files

- `src/match.js`: scoring and random tier pick
- `src/server.js`: API and rate limits
- `src/reader.js`: card reading and safe link fetching
- `public/`: the site (no build step), with self-hosted Archivo and Barlow Condensed fonts (OFL)

Not affiliated with Spotify or any streaming service.

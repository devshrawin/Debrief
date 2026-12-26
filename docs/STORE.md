# Chrome Web Store listing

Live page: https://chromewebstore.google.com/detail/debrief-%E2%80%93-meeting-minutes/meemggmmabgkfiojpgfcapkjalaiiofg

Source: the brand sheet (no longer kept in the repo).

## Short description (115 of 132 characters)

Records your Meet, Zoom or Teams tab and writes the minutes, in English, Hindi and Malayalam. Speaker names and who joined come from Google Meet only; on other apps it records the audio. Keys stay in your browser.

## Long description

Debrief records the audio of the meeting tab you choose, transcribes it, and writes the Minutes of Meeting while the call is still fresh: decisions, action items with owners and dates, and who was there.

What it does
- Records a Google Meet, Zoom or Teams tab. One click, or Alt+Shift+M. (Speaker names, captions and attendance: Google Meet only. Other apps: audio recording, with best-effort mute follow and end-of-call.)
- Transcribes English, Hindi, Malayalam and mixed speech such as Hinglish.
- Writes the minutes when the meeting ends: decisions, action items, attendance.
- Edit the minutes, share them, or email them to the people who were invited.
- Learns the names and voices you teach it, so people are called what you call them.
- Ask a question about one meeting, or about all of them.

Your data
- Your own API keys stay in your browser. Debrief has no server of its own.
- Audio is sent only to the transcription service you pick.
- Voice recognition is off by default. When you use it, one short clip per voice is kept on your computer, and deleted when you delete, merge or forget the voice, or never made if you switch samples off.

The icon tells you what is going on: an amber ring around the mark when a call is on and Debrief is idle, a red REC badge while recording, and a dark "!" badge when something needs attention (a rejected key, a quota hit, a silent microphone).

You bring the transcription and writing keys (a free Gemini key is enough to start). Debrief tells you plainly what each one is used for.

## Toolbar icon states and tooltips

| State | Icon | Tooltip |
| --- | --- | --- |
| Idle | plain mark | Debrief |
| Call on, not recording | glow variant swapped with the plain one every 600 ms | A call is on. Click to record. |
| Recording | red REC badge, never animated | Recording · 12:48 (live) |
| Needs attention | dark "!" badge | Debrief needs attention |

## Store assets (ready to upload)

All in `release/2026-11-21/store-assets/`, made from the real pages with fictional demo data and the new brand pack (`docs/brand/`).

| File | Size | Use |
| --- | --- | --- |
| `screenshot-1-minutes.png` to `screenshot-5-settings.png` | 1280 x 800 | Store screenshots: minutes, Ask, live transcript, tour, settings |
| `promo-small-440x280.png` | 440 x 280 | Small promo tile |
| `promo-marquee-1400x560.png` | 1400 x 560 | Marquee promo tile |
| `store-icon-128.png` | 128 x 128 | Store icon (96 px artwork, 16 px padding) |
| `debrief-brag-1.4.mp4` | 1920 x 1080, 23 s | Launch film for the listing's video field and social posts; `share-copy.txt` is its caption |

Regenerate the screenshots with `node scripts/screenshots.mjs`. The film's source is `brag-output/composition/`.

## Store package and the extension ID

`npm run pack` writes `release/<date>/Debrief-store-v<version>.zip` from a copy of `extension/` (plus NOTICE.md) whose manifest has **no `key` field** (the Web Store assigns the ID itself; the dev manifest keeps the key so the ID stays `nckojmcchehoejdfklcmllhpekagiddo` for local testing). Pack refuses to run when a zip with the same version number already exists in another date folder with different contents: bump the version first. Rebuilding the same day's zip is allowed. I could not confirm from Google's current docs whether an uploaded `key` is rejected or ignored, so the store package leaves it out.

Consequence: the store-installed extension gets a different ID, and the local helpers only accept the dev ID (`local/whisper_server.py` CORS regex, `OLLAMA_ORIGINS` in `local/start-local.ps1`). Before publishing, either upload your public key in the Developer Dashboard (Package tab) so the ID stays the same, or update those two places to the store ID.

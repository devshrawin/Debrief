<div align="center">

<img src="extension/icons/icon512.png" width="104" alt="Debrief logo">

# Debrief

### Meeting minutes without taking notes.

<img src="docs/img/logo-anim.gif" width="220" alt="The Debrief logo coming apart into its glass layers and back">

Records your Google Meet tab, transcribes it as people actually talk (Hindi, English, Malayalam and every mix in between), and writes clean minutes with owners and action items.<br>
**No backend. No subscription.** It runs in your browser with your own API key.

<a href="https://chromewebstore.google.com/detail/debrief-%E2%80%93-meeting-minutes/meemggmmabgkfiojpgfcapkjalaiiofg"><img src="https://img.shields.io/badge/Add%20to%20Chrome-Chrome%20Web%20Store-1F5FBF?style=for-the-badge&logo=googlechrome&logoColor=white" width="380" alt="Add Debrief to Chrome from the Chrome Web Store"></a>

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-v1.5.0-1F5FBF?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/debrief-%E2%80%93-meeting-minutes/meemggmmabgkfiojpgfcapkjalaiiofg)
[![Languages](https://img.shields.io/badge/20%20languages-Hinglish%20ready-C4271B)](#languages)
[![No backend](https://img.shields.io/badge/backend-none-10B981)](#privacy)
[![Voices](https://img.shields.io/badge/voice%20recognition-on--device-1F5FBF)](#who-said-what)
[![Tests](https://img.shields.io/badge/tests-unit%20%2B%20real%20Chrome-10B981)](#develop)

<br>

<img src="docs/img/minutes-official.png" width="880" alt="Debrief minutes page showing the official minutes layout with attendee tables, discussion and action items">

</div>

<br>

<table>
<tr>
<td width="33%" valign="top">

**1. Record**<br>
One click (or `Alt+Shift+M`) on a meeting tab. Your mic is optional and follows Meet's mute button.

</td>
<td width="33%" valign="top">

**2. Minutes appear**<br>
Decisions, owners and action items, written in the background. Close the tab; they are still written and emailed.

</td>
<td width="33%" valign="top">

**3. Send**<br>
Email them to yourself, share with the team, or copy, `.md`, Word and Print / PDF.

</td>
</tr>
</table>

---

## New in 1.6.0

- **Ask before writing the minutes** (on): the transcript opens first, and nothing is sent to be summarised until you press **Write minutes**.
- **Keep screen pictures** (off): open, copy or download the picture behind each "On screen" line.
- Previous action items are left out unless you tick them.
- Liquid glass on the menu, tabs, buttons and switches. The Calm background moves only with the cursor.
- The meetings list is now under the **Meetings** button. Full list in [CHANGELOG.md](CHANGELOG.md).

## New in 1.5.0

- **Glass**, a new look for every page and the popup, light and dark.
- **A new logo**: a D with three voice bars.
- **A Meetings page** and one main menu for Meetings, Actions and Ask.
- **Download a recording as MP3** (Export → Recording, with *Keep the recording* on).
- **A live page you can drive**: time, sound, mic, Pause and Stop in one bar.
- Recordings cut off by a crash are recovered, and many smaller fixes. Full list in [CHANGELOG.md](CHANGELOG.md).

## See it

<table>
<tr>
<td width="50%" valign="top"><img src="docs/img/meetings.png" alt="The Meetings page"><br><sub><b>Meetings.</b> Every meeting in one list, with search and the ones that need you.</sub></td>
<td width="50%" valign="top"><img src="docs/img/live.png" alt="The live transcript page with a summary so far"><br><sub><b>Live.</b> The transcript while the meeting runs, a summary so far, Pause and Stop.</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/img/popup.png" alt="The popup"><br><sub><b>The popup.</b> A mode switch, one big red button, and your last meeting.</sub></td>
 <td width="50%" valign="top"><img src="docs/img/popup-recording.png" alt="The popup while recording"><br><sub><b>Recording.</b> Live meters for the meeting and your mic, a red timer, and one red Stop button.</sub></td>
</tr>
<tr>
 <td width="50%" valign="top"><img src="docs/img/writing.png" alt="Minutes being written: a progress card shows the stage"><br><sub><b>Writing.</b> One card shows the stage (reading, writing, checking, emailing). Close the tab; it keeps going.</sub></td>
<td width="50%" valign="top"><img src="docs/img/countdown.png" alt="The countdown before the minutes are written"><br><sub><b>After the call.</b> Pick the format, then press <b>Write minutes</b>. With asking turned off, a 10 second countdown runs instead (shown here).</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/img/minutes-standard.png" alt="Standard minutes with the attendance table"><br><sub><b>Standard layout</b> with an attendance table: invited, seen, joined and left.</sub></td>
 <td width="50%" valign="top"><img src="docs/img/ask.png" alt="Ask your meetings"><br><sub><b>Ask your meetings.</b> One search box; every point in the answer links to its meeting, and to the moment when it came from the transcript.</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/img/voices.png" alt="Voices settings with Play sample buttons"><br><sub><b>Voices.</b> Name speakers by voice, on your computer. ▶ Play sample tells you who "Unnamed voice 1" is.</sub></td>
<td width="50%" valign="top"><img src="docs/img/usage.png" alt="Usage page"><br><sub><b>Usage.</b> Requests, tokens and audio per model, and an honest estimate of the free quota left.</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/img/appearance.png" alt="Settings, Appearance: theme, transparency, moving background and effects"><br><sub><b>Appearance.</b> Light, dark or follow the computer; moving background Lively / Calm / Still; page size; the floating panel and the in-call pill.</sub></td>
 <td width="50%" valign="top"><img src="docs/img/minutes-dark.png" alt="The minutes page in the dark theme"><br><sub><b>Dark.</b> The same pages in the dark theme, which follows your computer or can be set in Settings.</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/img/tour-key.png" alt="First-run tour"><br><sub><b>Three-step first run.</b> Paste a free Gemini key (tested live), allow the microphone, record.</sub></td>
<td width="50%" valign="top"><img src="docs/img/organisation-template.png" alt="Organisation template settings"><br><sub><b>Organisation template.</b> Your name, footer line and colour on the formal minutes.</sub></td>
</tr>
</table>

<div align="center"><img src="docs/img/pill.png" width="640" alt="The optional on-page pill in dark and light"><br><sub>The optional pill on the Meet page: timer, mic button, alerts. Off by default.</sub></div>

### The look

The Glass design: see-through panes over a plain ground where your pointer leaves a fading trail of colour. Blue buttons, red only for recording and danger, system fonts. One design system (`extension/style.css`, see [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md); tokens in `docs/tokens/`) is used on every page: one floating menu, one page header, one card, one list of rows. The minutes sit on the densest pane; printed, Word and email output stay plain. Text contrast is at least 4.5:1 over every colour the background can take, and control borders at least 3:1, in light and dark. **Settings → Appearance** sets the theme (light, dark or follow your computer) and the background (Calm or Still). Your computer's reduced-motion, reduced-transparency, high-contrast and forced-colours settings are honoured.

---

## Why it exists

Meeting notes in India are in Hinglish: Hindi sentences with English words in the middle, switching mid-sentence. Most transcribers mangle that. Debrief records the call, cuts the audio at natural pauses, sends it to a model that handles code-switching, and turns the transcript into minutes you can paste straight into an email or a ticket.

## What you get

| | |
|---|---|
| **One-click recording** | Popup or `Alt+Shift+M`. The toolbar icon glows amber during a call as a reminder (Meet, and Zoom, Teams, Webex, Whereby, Jitsi and others in the browser). |
| <a name="languages"></a>**Any language, any mix** | Tick the languages your meetings use from 20 (English, Hindi, Malayalam, Tamil, Telugu, Kannada, Marathi, Bengali, Gujarati, Punjabi, Odia, Urdu, Spanish, French, German, Portuguese, Russian, Arabic, Chinese, Japanese) or leave them on automatic. Each is written in its own script; English words stay English. |
| **Minutes that leave nothing out** | *Thorough* mode reads the transcript window by window, writes the minutes with that checklist, then audits them against the transcript and appends anything missing. Invented owners are dropped. |
| **Written in the background** | A runner writes the minutes and sends the email even if you close the minutes tab. If Chrome restarts mid-way, the job resumes and the email is sent once. |
| **Two layouts** | A formal **organisation template** (header block, Client / System Integrator attendee tables, numbered discussion, action items, Next Meeting; Print / PDF, Word and email) or the plain **Debrief standard**. Switch per meeting. |
| **Attendance** | Invited (from your calendar) against who was actually seen, with late joiners, early leavers and absentees. Rows read "Name (address)" and Debrief learns who is who from each meeting. |
| **Ask your meetings** | Ask about one meeting or all of them. Answers cite the source of every point, and say so when it isn't in your meetings. |
| <a name="who-said-what"></a>**Who said what** | Optional on-device voice recognition names the other speakers, saying *Unknown speaker* when unsure. Fingerprints stay in your browser. |
| **Email and share** | Auto-email from *your own* Gmail through a script you deploy once, with PDF / Word / Markdown / transcript attachments. Share with recipient lists (To / Cc / Bcc). |
| **Names that are right** | A personal dictionary (`Amal \| Aman`) and a per-meeting attendee list fix misheard names; Debrief remembers fixes. |
| **Fewer API requests** | With Gemini and your mic on, the call and your voice go in one request per piece. A "4 minute pieces" setting and a popup warning when a one-hour meeting won't fit today's free quota. |
| **Local models** | One-click presets for Ollama and a local Whisper server. Audio and text never leave your computer. |
| **Live transcript** | While recording, a Live page shows the text as each piece arrives, with a provisional summary and Ask about the meeting so far. Choose short pieces in Settings for a faster view. |
| **Actions you can track** | Minutes are built from structured data: tick actions off, see every open action across meetings, and the next meeting of a series reviews the open ones. |
| **Play it back, or take it with you** | Optional: switch on *Keep the recording* in the popup, then play any line or timestamp, read a stretch again, or download the whole meeting as an MP3 (Export → Recording). |
| **Shared-screen notes** | Optional: a vision model describes each new slide so figures and titles reach the minutes. |
| **Backup and export** | Back up and restore everything, download one meeting as JSON, or post the minutes to another tool with a webhook. |
| **Never loses audio** | If a service is down or out of quota, the audio is kept and retried. Red alerts say which model ran out and when it resets. |

## Quick start

**Install from the store (easiest).** [Debrief on the Chrome Web Store](https://chromewebstore.google.com/detail/debrief-%E2%80%93-meeting-minutes/meemggmmabgkfiojpgfcapkjalaiiofg) (Chrome 116 or newer). Click **Add to Chrome**, then follow the tour below.

**Or build it yourself.** You need Chrome 116+ and Node.js (only to build).

```bash
git clone https://github.com/devshrawin/Debrief.git
cd Debrief
npm install
npm run build
```

1. Open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and pick the `extension/` folder. (Skip this step if you installed from the store.)
2. The tour opens by itself: paste a free Gemini key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (no card needed), allow the microphone, done. Everything else (name, voices, email, sharing, local models) is an optional "Set up more" list you can open any time from the popup (**Tour**).
3. Join a Meet, click the Debrief icon, press **Start recording this tab**.
4. Press **Stop**. The minutes page opens with the transcript; press **Write minutes** and they are written (and emailed, if you set that up). With **Ask before writing the minutes** turned off, a 10 second countdown starts it for you.

> Free-tier Gemini data may be used by Google and seen by reviewers. For confidential meetings, turn on billing for the key, use another provider, or run local models.

More: [Chrome Web Store page](https://chromewebstore.google.com/detail/debrief-%E2%80%93-meeting-minutes/meemggmmabgkfiojpgfcapkjalaiiofg) · [setup guide](docs/SETUP.md) · [local models](docs/LOCAL.md) · [store listing notes](docs/STORE.md) · [audit and status](docs/AUDIT.md)

## How it works

```mermaid
flowchart LR
  A[Meet tab audio] --> M[Mix + level timeline]
  B[Your mic, optional] --> M
  M --> C[Cut at pauses]
  C --> S[Speech to text<br>Gemini · Sarvam · Deepgram · Whisper]
  S --> T[(Transcript<br>on this computer)]
  T --> J[Background job]
  J --> L[LLM writes the minutes]
  L --> O[Minutes page · Print · Word · .md]
  L --> E[Your Gmail via your own script]
```

- Everything runs in the browser. There is no Debrief server.
- With Gemini and the mic on, tab and mic are mixed into one stream and *who spoke* is worked out afterwards from how loud each side was. Other providers keep two separate streams.
- The minutes pipeline (`src/jobs.js`) runs in a background document, writes progress onto the meeting record, and the minutes page is just a viewer that shows it.

## Privacy

| | |
|---|---|
| **Your keys** | Stay in this browser (Chrome extension storage, unencrypted, as on any extension). |
| **Audio and text** | Go straight from Chrome to the provider you chose (Gemini by default; Sarvam, Deepgram, Claude, or models on your own computer). If you turn on email, minutes also pass through a script in your own Google account. |
| **Voices** | Recognition runs on your computer with a bundled model. Only 256-number fingerprints are stored, plus optional short sample clips you can play back and delete. **Forget all voices** removes everything. |
| **Kept recording** (off by default) | Stays on your computer for the days you choose, unless you use *Read this part again*, which sends that stretch to your speech-to-text provider. |
| **Shared screen** (off by default) | A still picture of the whole meeting tab (shared screen, participant tiles, chat) goes to your minutes provider. On Meet only while someone presents; on other apps whenever the picture changes. Pictures are not kept unless you turn on *Keep screen pictures*, which saves them on your computer. |
| **Webhook** (optional) | The minutes, never the transcript (not even source quotes) or email addresses, and only with Chrome's permission for that address. |
| **Backups** | A restored file never changes where data goes (servers, sharing, webhook, relay, chat notice) unless you tick each change. |
| **The local helpers** | The Whisper server only answers local requests from the Debrief extension. |

Tell participants when you are recording; your workspace may also restrict extensions.

## Honest status

Debrief Pro is in active development. This is what has and hasn't been seen working.

| Verified (tests and real headless Chrome) | Needs a live call to confirm |
|---|---|
| Recording plumbing, transcription clients, minutes pipeline, both layouts | Me / others attribution with the mixed mic + tab stream |
| Background job: minutes written with no tab open, resume after a restart, one job per meeting | The automatic email after closing every Debrief tab |
| Voices: naming, merge, ▶ Play sample, cleanup | The mail relay v8 on a real Apps Script deployment |
| 1.5.0: unit suites (one Windows-only test-harness failure in `test/pro-review.mjs`) and screenshots from real headless Chrome | 1.5.0 on a real call, and its real-Chrome suites |
| Org template, migration of existing installs, tour, attendance names | Speaker-recognition accuracy (only one small smoke test so far) |

Known limits: the Gemini free tier still runs out on long meetings; matching names gets slow with 800+ invitees sharing a first name; names with accents don't match addresses; speaker names, captions and attendance are Google Meet only (other apps: audio recording, best-effort mute and end detection). Details in [docs/AUDIT.md](docs/AUDIT.md).

---

<details>
<summary><b>Voice recognition</b> (optional, best guess)</summary>

Everything is off until you turn it on in **Settings → Voices**.

**How it works.** While recording, the other participants' audio is cut into 1.5 to 4 second pieces of speech. A pretrained speaker model turns each piece into a fingerprint of 256 numbers, in a web worker inside your browser. The fingerprints are compared with the people you enrolled. Transcription is unchanged; each passage is split into sentences and placed on the speech in proportion to its length.

**What leaves your computer.** Nothing for this feature. The model ships with the extension and runs locally. The recording you make when enrolling stays in memory until you save; then the fingerprint (and, if sampling is on, a short clip you can play back) is kept. **Forget all voices** deletes them, including the fingerprints kept with past meetings.

**The model.** [WeSpeaker](https://github.com/wenet-e2e/wespeaker) ResNet34-LM, ONNX, 26.5 MB, 256-dimension embedding, run with ONNX Runtime Web (WASM, MIT). CC-BY-4.0, see [NOTICE.md](NOTICE.md).

**Using it**
1. **Settings → Voices → Add a person.** Type the name, pick the language, record about 20 seconds in a quiet room, play it back, Save. Add a second recording per language for someone who switches.
2. Turn on **Name speakers by their voice** and Save. Names appear in the transcript, minutes, Ask and attendance.
3. **Learn on its own (optional).** Voices that keep coming back are grouped as *Unnamed voice 1, 2…*. Name one once and it is named in every meeting. A learned voice is not used until it has about 45 seconds of clean speech from two meetings.
4. **Right after a meeting** the minutes page shows a **Who was speaking?** box for unnamed voices, each with ▶ Play. Type the name, save, press **Rewrite minutes**.
5. **Export / import** voices as a file of fingerprints. Share only with the people's agreement.
6. **Room mode.** For an in-person meeting the popup's *In a room* switch labels lines by voice instead of with your name.

**Limits, honestly.** It is a statistical best guess: similar voices, echo, poor microphones and people talking over each other cause mistakes, and overlapping or low-confidence pieces are shown as *Unknown speaker* on purpose. Where Meet's captions name someone else, both names are shown. Accuracy on real meetings has not been established; check names before relying on them. A voice fingerprint identifies a person: tell people before you build profiles of them.

**Pause and full screen.** `Alt+Shift+P` pauses (nothing is transcribed or kept while paused); `Alt+Shift+F` follows Meet's full screen with the whole window.

</details>

<details>
<summary><b>Email the minutes</b></summary>

Debrief mails you the minutes as soon as they are written, as a clean HTML email with optional attachments (PDF, Word, Markdown, transcript). There is no server of ours in the loop: the extension posts to a small script in **your** Google account, which sends the email as you. One-time setup, about 2 minutes:

1. **Settings → Email → Copy the script** (it already contains this install's secret).
2. Open [script.google.com](https://script.google.com/home/start), **New project**, paste, save. The source is [`apps-script/Code.gs`](apps-script/Code.gs).
3. **Deploy → New deployment → Web app**, *Who has access: Anyone*, Deploy, allow access.
4. Paste the **Web app URL** into Debrief and press **Send test email**.

Safety: whatever a request says, the script only ever mails **your own address** plus those on its `ALLOWED` list, and it only answers the Debrief install whose secret is on its `SECRET` line. After reinstalling Debrief or using a new browser profile, copy the script again and deploy a new version. Rewriting or editing minutes never re-sends by itself; press **Email me** to send again. Details and troubleshooting: [setup guide](docs/SETUP.md#5-email-the-minutes-to-yourself-optional).

**Sharing.** Recipient lists per recurring meeting; you get the email first and press **Share** after checking it (or let it go out automatically). To / Cc / Bcc, replies come to you.

</details>

<details>
<summary><b>The organisation template</b></summary>

**Settings → Minutes** has a **Minutes format and organisation template** card. The template is generic by default. Set your **organisation name**, **footer line**, **accent colour** and **email domains**, or press **Use the Amnex preset** to fill the Amnex values in one click. Installs that existed before this option keep the Amnex look.

In the template format the minutes are a formal document: title, header block (Topic, Mode, Location, Date, Time, Chairperson), attendee tables split into **Client Side** and **System Integrator**, Agenda, a numbered Discussion table with Responsibility, numbered Action Items, and Next Meeting.

**Code builds the facts; the model writes only the wording.**

| Part | Who fills it |
|---|---|
| Topic, date, time, mode, location | code, from the meeting record |
| Attendee tables, numbering, Client / System Integrator split | code, from the invite and who was seen or heard, split by email domain |
| Honorific, department, designation, chairperson | code, from your **People directory** (`Name \| Honorific \| Department \| Designation \| Organisation [\| Chair]`); unknown ones stay `[DESIGNATION]` etc. |
| Agenda, discussion rows, action items, next meeting | the model, in a strict shape that code parses |
| Responsibility column | the model proposes, code checks: only a known attendee, a known organisation or a name actually said survives; anything else becomes `[RESPONSIBILITY]` |

If the model's reply doesn't fit the template, standard minutes are written instead and the status line says so. A line `Chairperson: Name` in the context box names the chair for one meeting.

**Where it appears.** *Print / PDF* (A4, repeating header rows, *Page X of Y* and your footer line), *Word* (per-cell borders and fills, Word header and footer fields), and the *email* (a short cover with the full document attached). The PDF built by the Apps Script relay comes from Google's HTML converter, which ignores `@page`, so use *Print / PDF → Save as PDF* when page numbers matter.

</details>

<details>
<summary><b>Providers and free-tier quotas</b></summary>

| Stage | Options | Notes |
|---|---|---|
| Speech-to-text | **Google Gemini** `gemini-3.5-transcribe` (default) | Free key, code-switching aware; general Gemini models take over if it returns nothing or runs out. |
| | **Sarvam AI** `saaras:v4` | Strong Hinglish; `codemix` writes Hindi in Devanagari and English in Latin. |
| | **Deepgram** `nova-3` | Hindi-English code-switching. No Malayalam. |
| | **OpenAI-compatible Whisper** | Groq, OpenAI, or a local server such as `http://localhost:8000/v1`. |
| Minutes | **Gemini** `gemini-3.8-flash` (default) | Same key; falls back across Gemini models on quota errors. |
| | **Claude** | Default `claude-opus-5-5`. |
| | **OpenAI-compatible chat** | OpenAI, Groq, OpenRouter, Ollama, LM Studio. |

Model IDs follow each provider's naming; `gemini-3.5-transcribe` and `nova-3` are confirmed in release notes, `gemini-3.8-flash` and `saaras:v4` could only be confirmed on third-party pages.

**Free-tier quotas.** Google limits requests per model, per project, per day; a second key from the same project shares that limit. Debrief tries your model, then other models (each has its own quota), on both keys; keeps the audio if everything is spent; and raises a red alert. It also reduces how many requests a meeting needs (one mixed stream, longer pieces on request) and warns in the popup if a one-hour meeting won't fit what is left today (close it with ×). For heavy use add a key from a *different* Google Cloud project, or enable billing.

</details>

<details>
<summary><b>Troubleshooting</b></summary>

| Symptom | What it means |
|---|---|
| Amber bars, "No sound data: stop and restart" | The recorder is not running. Stop and start again. |
| Meeting audio meter says *silent* | The Meet tab is muted or nobody is talking. Capture works per tab. |
| Mic meter says *silent* | Wrong input device, or Meet is muted and follow-mute is on. |
| Red "API limit reached" | A model's free quota is spent. The audio is kept. Wait, add another project's key, or enable billing. |
| Red "API key rejected" | The key is invalid or lacks access. Re-paste it in Settings. |
| Malayalam comes out as English letters | Under **Settings → Names and terms → Languages spoken in your meetings**, tick Malayalam and English. |
| Minutes never appeared | Open the meeting from the Meetings page: the job state and any error are shown there. A held countdown waits for **Write minutes**. |
| Test email says "set up for a different Debrief install" | Copy the script again from Settings → Email, paste it over the old one, deploy a new version. |

**Settings → Get started → Check my setup** lists what is ready and what isn't (keys, quota, microphone, mute button, email relay, voices, your last meeting) without showing any secret.

</details>

## Develop

```bash
npm run build        # bundle src/ into extension/dist/
npm run watch        # rebuild on change
npm test             # unit suites: chunker, mixer, providers on a mocked fetch,
                     # minutes pipeline, jobs, relay script, voices, org template, migration
npm run test:chrome          # builds, then every real-Chrome suite in turn (non-zero exit on any failure)
node test/chrome-smoke.mjs   # real headless Chrome drives every page
node test/chrome-job.mjs     # real Chrome: minutes written with no tab, resumed after a restart

npm run pack         # release/<date>/Debrief-store-v<version>.zip for the Web Store (no dev key)
npm run share        # release/<date>/Debrief-v<version>.zip to hand out for sideloading
npm run src-zip      # source zip without node_modules, release, .git, dist
node scripts/screenshots.mjs # regenerate the screenshots in docs/img
```

```
apps-script/Code.gs   the mail relay you deploy in your own Google account
src/
  background.js       service worker: recording state, mic logic, alerts, job start and resume
  offscreen.js        audio capture, mixing, chunking, transcription; hosts the minutes job runner
  mixer.js            mic + tab mixing, me / others from levels
  chunker.js          pause-aware chunking
  stt.js, gemini.js   speech-to-text clients and model fallback

  jobs.js             the minutes job: pipeline, runner, email and share (shared by the page and the background)
  jobstate.js         job states and resume rules
  minutes.js          the multi-pass minutes pipeline
  orgtemplate.js      the organisation template: facts, parsing, A4 / Word / email rendering
  attendance.js       invited vs present, "Name (address)", learned names
  llm.js, prompt.js   minutes generation and prompts
  mailer.js           builds and sends email through the relay
  voice/              speaker model, matching, learning, enrolment, clips
  dictionary.js       names and terms, attendee-aware correction
  usage.js            request / token counters, limit learning, quota check
  adapters/           page readers: Meet, and a generic one for other meeting apps
  popup.js, mom.js, options.js, welcome.js, pill.js   the pages
docs/                 setup, local models, store notes, audit, screenshots
```

The manifest pins the extension ID (`nckojmcchehoejdfklcmllhpekagiddo`) with a `key`; the store package leaves the key out (see [docs/STORE.md](docs/STORE.md)).

## Caveats

- **Tell participants you are recording.** Your workspace admin may block extensions or tab capture.
- **Use headphones**, or your mic also hears the speakers and lines appear twice.
- Chrome allows one recording tab at a time.
- Muting in Meet does not mute Debrief's mic stream, which is why Debrief follows Meet's mute button. If Meet changes its page and the state can't be read, use the mic button manually.

## Roadmap

- Speaker names from Meet's active-speaker indicator
- Voice recognition: measure accuracy on real labelled meetings and tune the thresholds
- Word-level timestamps for exact speaker boundaries
- Pill warning for the daily quota
- Slack / Teams / WhatsApp delivery of the minutes

---

<div align="center">

Built by <a href="https://github.com/devshrawin">@devshrawin</a>

</div>

# Changelog

## 1.6.0 — 2026-12-29
- New: *Keep screen pictures* (Settings, Shared screen; off by default). The picture behind each "On screen" line can be opened, copied or downloaded. It stays on your computer.
- New: *Ask before writing the minutes* (on). The transcript opens first; nothing is sent to be summarised until you press Write minutes.
- Previous action items are left out unless you tick them for a meeting (or set Settings to always include them).
- New look: liquid glass (bilalgursen/liquid-glass, MIT) on cards, menus, tabs, buttons, dropdowns, fields and dialogs, in light and dark, over slowly drifting colour orbs. The Background setting (Lively, Calm, Still) is gone.
- New: before writing, choose the length (short, standard, comprehensive) and the layout (overall, or person by person as well).
- New: a recording-only mode, and a redesigned tour and Settings.
- Fix: Settings cards are packed with no holes, and the page ends just under the last one.
- The meetings list moved into the Meetings button at the top; the side panel beside the minutes is gone.
- "Ask about this meeting" drops from the Ask button instead of a side panel, and is closed until you ask.
- Fix: Meet buttons ("Open in new window", "Pinned for yourself") were listed as attendees.

## 1.5.0 — 2026-12-28
- New logo: a white D with three voice bars, on every icon, page header and the brand pack.
- New look: Glass on every page and in the popup, in light and dark. See-through panes over a coloured current that moves by itself, follows the pointer and gets livelier with the sound while a meeting is recorded. Settings, Appearance, Background: Lively, Calm or Still. It stands still when your computer asks for less motion, and pauses when the tab is hidden.
- New: on a wide window your meetings are listed beside the minutes, with a search box.
- New: the live page has the time, the sound, and the microphone, Pause and Stop buttons in a bar at the bottom. Its transcript is larger.
- Fix: a long meeting title on the minutes page was cut off after the first line. The red box around "The minutes couldn't be written" had no fill.
- New: download a meeting's recording as an MP3 (minutes page, Export, Recording). It is made on your computer, and its times match the transcript. It needs *Keep the recording*, which now also has a switch in the popup; it is still off until you turn it on.
- New: a Meetings page, one main menu on every page, a one-screen popup, and one Send box for the minutes.
- Recording: a recording cut off by a browser crash is ended and its minutes are written at the next start (if it is less than a day old). Losing the microphone, or a room recording without one, is now said plainly. Audio that could not be transcribed can always be tried again, also when no text arrived at all. Screen notes work in real Chrome. Attendance no longer says everyone left the moment they joined.
- Minutes: Write minutes on the countdown card works. Notes under "Other context" save by themselves, and changes made while the minutes wait or are written are used. The editor keeps what you typed when you switch to Preview or leave the page. Dark-theme minutes print dark on white, and minutes in the organisation template print in full, without a blank first page. Holding Enter or double-clicking can no longer delete a meeting, or all of them. "Fix a name" also fixes the action list. A share that reached nobody is not shown as shared.
- Meetings, Actions and Ask: Pick meetings works, and a cited time opens the transcript at that line. Links to open actions go to the actions. Pages follow changes made in another window, and one damaged meeting no longer stops the list.
- Settings and tour: the minutes format can be saved, backups over 64 MB can be restored, the restore question shows what each choice changes, leaving with unsaved changes asks first, meters are visible, "Test it" uses what you typed, and Check my setup and the tour no longer call a missing or refused key ready.
- Keyboard, screen readers and narrow windows: focus rings in the pill, names on dialogs and tour steps, arrow keys in option groups, high-contrast switches, and menus that stay inside the window.


## 1.4.3 — 2026-12-17
- Fix: speech in Malayalam or Hindi could come out as an English translation in the transcript. The second read that fixes English words written in Malayalam letters is now used only if most of the Malayalam/Hindi stays in its own script, and the speech prompt says never to translate.
- Fix: open actions from an earlier meeting no longer clutter new minutes. Only the actions the meeting spoke about get a row; the rest are counted in one line. An action is closed on the earlier meeting only when the model gives a note saying what was said, and the prompt says those items are background, not things said in this meeting.
- New: on the minutes page, "Stop reviewing them here" removes the Previous Action Items section from that meeting and keeps it from coming back on a rewrite ("Review them again" undoes it). The earlier meeting is untouched.

- Audit fixes: a reused Meet room only counts as a series together with the same title; meeting-type words match whole words; the earlier meeting with open actions is the one carried; the carried-from note clears when nothing is carried and is not shown when the template format does not review; "Stop reviewing" waits for a running rewrite, closes the editor first, and reopens actions that meeting closed on the earlier one; speech after a short opener ("Okay team. …") is no longer cut as model thinking; a time range at the start of speech is no longer dropped as a note; Whisper/Groq always get the language sentence (also on automatic), placed last; Stop during a slow start is no longer lost; a stop cut off by the worker restarting is finished instead of blocking every new start; backups keep the Page size choice; provider keys are redacted from more error text.

## 1.4.2 — 2026-12-07
- Fix: the meeting audio you hear while Debrief records could crackle. The playback path now runs at the tab audio's own sample rate with a middle-sized buffer, so it no longer resamples on the fly or underruns when the page is busy.

## 1.4.1 — 2026-11-25
- Fix: kept audio now lines up with the transcript (audio is stamped on the same sample clock as the text), and the play button works across paused gaps in a recording.
- New: the Ask panel can be closed and reopened.
- New: a Page size setting (Auto, Smaller, Larger) in Appearance. It applies to the settings, tour, Ask and live pages, not the minutes page.
- Looks: page scrollbars are hidden (inner scroll areas keep thin scrollbars), favicons and the brand logo appear on every page, segmented controls have equal-width buttons, and settings widen and scale on big screens. The floating panel tint follows the system light or dark preference instead of the app theme.
- Safety: API keys can be read only by trusted extension pages. Secrets are removed from stored error text. Per-key quota cooldowns and request counting keep one exhausted key from blocking the others.
- Recordings: a failed start now deletes the meeting it created instead of leaving an empty one. Discarding a recording deletes its kept audio, and leftover audio of deleted meetings is cleared out. Stopping a recording is no longer mistaken for an orphaned recorder when the service worker wakes.
- Names: Devanagari and Malayalam names now match invitees. The placeholder example on the minutes page was corrected.
- Fixes from an end-to-end audit: the capture clock no longer slows down after about 30 seconds; a suspended audio context resumes properly; Hindi and Malayalam repeated lines are removed correctly; the thinking cleaner is much less likely to delete real speech; a 400 response is no longer retried over and over; usage is counted correctly; prompt tags in meeting text are sanitised; attendance names are escaped; placeholder names are handled; settings search and rail scrolling work. The preset button on the minutes template card is now labelled "Use the Amnex preset".
- Developers: `npm run test:chrome` builds and runs every real-Chrome suite. `npm run pack`, `pack-lite` and `share` now refuse to write a zip when that version number already exists in another dated folder with different contents (1.4.0 had four different builds under one number): bump the version first. Zips that are not this version's are skipped, and an unreadable one only warns. The store zip includes NOTICE.md, and the source zip leaves out archive, notes and local-only folders. The minutes page was checked: it does not load the speaker model unless voices are used (test/chrome-lazymodel.mjs).

## 1.4.0 — 2026-11-16
- New look: the Harbor design on every screen (popup, in-call pill, minutes, live, actions, ask, settings, tour). Solid surfaces and one blue; the old glass, moving background, orbs, beams and liquid controls are gone. Settings are now eleven pages in four groups with a search box and a setup card; the minutes page has an Export menu, a Share button and a Speakers tab (with a banner while voices are unnamed). The pill has a cross that hides it for one recording. Appearance keeps the colour theme and the floating-panel switch; the glass and motion switches are removed.
Nothing in this release has been tried on a live call or against a real provider yet: it is covered by automated tests on made-up data and by headless Chrome. See "Needs a live test" in docs/AUDIT.md.
- Fix: a full disk no longer hangs Stop (a failed save of an audio piece now settles, and Stop waits for transcription for at most two minutes); the offscreen document is not closed while a recorder is starting; a share that may have gone out says so before you send again; an automatic share that fails is recorded and notified; a restored meeting never mails or shares by itself on Rewrite (the Email button still works); only Google's own sign-in page is reported as "sign in"; "Completed (was pending)" is read as done.
- Fix (looks): the Ask send button no longer jumps on focus, a short placeholder on narrow screens, the Live header hides text behind it, a disabled red button is readable, the Usage cards keep their own height, the writing state has less blank space, template dates and numbers stay on one line on a phone.
- New: Live transcript page (popup → Live transcript while recording). The text appears as each piece is transcribed, with a provisional "Summary so far" and Ask about the meeting in progress. A new "Short pieces" setting (about 40 seconds) makes it keep up; it uses about three times the requests.
- New: structured minutes. The model returns decisions, actions, risks and questions as data and Debrief builds the page from them (one writing call instead of several). If a model cannot do that, the classic way is used by itself. Settings → Minutes → Structured / Classic.
- New: actions you can track. Tick an action off on the minutes page; an Open actions page lists every open action across meetings by meeting, owner or due date. The next meeting of the same series reviews the open ones (done, still open, not mentioned).
- New: real times for each line with Deepgram and Whisper-style providers (and who spoke from the levels inside each line). Gemini and Sarvam still estimate times within a piece.
- New: keep the recording (off by default). Stored on this computer in 30 second parts, about 11 MB an hour, deleted after the number of days you choose. Play any line or time in the minutes, and read a stretch again.
- New: shared-screen notes (off by default). A vision model describes each new slide so numbers and titles reach the minutes. One extra request per slide.
- New: recording notice in the meeting chat (off by default, Google Meet), and a reminder to record when a call matches one of your meeting types (Chrome does not let an extension start recording by itself).
- New: automatic sharing holds back addresses outside your organisation until you press Share; manual sharing asks first.
- New: back up and restore everything (API keys left out unless you tick the box), Download .json for one meeting, and an optional webhook that posts the minutes to another tool (a text digest for Slack and Teams).
- New: Check model names compares your model settings with what your account offers and suggests the closest one.
- Ask your meetings: one meeting is read whole instead of searched; questions match across Hindi, English and Malayalam spellings; actions and decisions are searched as data; screen notes are included.
- Faster and safer storage: a meeting's transcript, captions and voice pieces are stored in small parts. A new line used to rewrite the whole meeting (several megabytes late in a long call); now it writes about one kilobyte. A minutes page left open can no longer overwrite lines added since. Old meetings are read as they are and moved over when next changed.
- A smaller store package is possible (`npm run pack-lite`, 4 MB instead of 29 MB) that downloads the speaker model when Voices is first used. The normal package is unchanged.
- The organisation template is no longer named after one company in the code and stored settings (the "Use Amnex preset" button stays). The separate second Gemini key field is gone: backup keys are one list. Existing settings are moved over once.
- Fix: stopping a recording with Gemini and the microphone on could throw while the last audio was being cut.
- Developers: built files are no longer kept in git (`npm run build` first); `npm run eval` scores transcripts and minutes against reference meetings (docs/EVAL.md).

## 1.3.0 — 2026-11-02
- New: Meeting types (Settings > Minutes). A recurring meeting such as a daily cadence call gets an "Updates by person" table in its minutes: one row for everyone who was there, with columns you choose (default Yesterday, Today, Blockers), plus optional extra instructions for the writer. A type applies by itself when the meeting title contains your words (or the Meet code matches). On the minutes page a chooser lets you pick another type, or none, and rewrites the minutes. Works in the standard layout and in the organisation template (print, Word and email too).
- New: name a speaker by hand, for one meeting. On the minutes page, click the label on any transcript line ("Unknown speaker", "Others" or a wrong guess) and pick who it was, or type a name. Only that line changes, and only in this meeting: voice profiles and other meetings are not touched. The name shows in the transcript, in Download .txt and in the text the minutes are written from, so Rewrite minutes uses it for owners, actions and the updates table. A small reset puts the original label back.
- Fix: attendance matched `nolang@` and `rmarsh@` to nobody, so they were listed as absent although they were in the call; a person shown under two spellings (Nolan Gorden / Nolan Goden) is now counted once.
- Fix: the speech model sometimes wrote its own instructions into the transcript ("Part of speech context indicates…", "Ensure correct spelling…") and put "- 00:05:" time markers in front of each stretch. Both are removed.

## 1.2.2 — 2026-10-31 (the 1.1.3 fixes, renumbered because the store already holds 1.2.1)
- Settings: the speech and general Gemini model fields are dropdowns (with "Other…" to type a name).
- Settings → Appearance: "While recording" card with the recording pill (moved from Recording) and a new "Hide the recording icon on the toolbar" switch.
- Quota warnings: a per-minute 429 was saved as a daily limit and warned every morning; limits are now learned only from per-day errors (old learned limits are cleared once). The warning says when the count starts again (midnight Pacific, about 12:30 pm IST), and Settings → Usage has a switch to turn the warnings off.
- Speech to text: a stretch of a meeting could silently come back with almost no text (or none). A piece answered with far too little for the speech in it is now read again in short parts; if it is still thin it is reported. The minutes page shows "No transcript for 20:47–24:21" in the transcript and in the warning box, and the minutes carry a coverage warning that names it. Quiet stretches and pauses are not reported.
- Speech to text: notes a model writes about the audio ("Silent audio track…", "Analyse the audio: - 00:00 - 00:46 …", "Keywords to check…"), made-up speaker labels (Speaker 1, Female voice), romanised glosses after Malayalam, video offsets inside the words and a passage written twice (also across neighbouring pieces, also when the fillers differ) are removed from transcripts, in the transcript view and in what the minutes writer reads. Meetings already recorded are cleaned when opened.
- English written in Malayalam or Hindi letters by the transcription model is detected in meetings that mix English in; the piece is read once by a general model and its answer is used when it has the English words in English letters.
- Notifications from the background (quota or microphone alerts, "stopped recording", "minutes emailed") never appeared: the icon path was relative and resolved next to the service worker, so Chrome reported "Unable to download all specified images" (Errors page: extensions::notifications). The icon now has a full address.
- Tests: the recorder is run in Node with a fake browser and fake speech-to-text; real Chrome checks the gap display and that notifications are created.

## 1.1.2 — 2026-10-28
- Minutes page: naming the last unnamed voice with a name that already has a voice (a second device or headset of the same person) used to be refused, leaving it unnamed for ever. It now asks "Is this the same person?" and joins the two.
- People and their details (title, department, designation, organisation, email, chair) now live in Settings → Voices: a table next to the voices, details fields when naming or adding a voice, a details line and Add details on each voice. They feed the attendee tables of the minutes.
- Speech to text: the fallback model's thinking, repeated passages and made-up speaker labels are cleaned out of transcripts (also of meetings already recorded); Meet's button text no longer reaches the spelling hints; the fallback prompt keeps English in English letters.


## 1.1.1 — 2026-10-27
- Pill: the mic button shows "Mic off" while you are muted in the call and "Mic on" when you unmute (it had been stuck on "Mic on"); the "Debrief is recording" line is no longer drawn on top of the pill (it is spoken to screen readers only).
- Meet mute button is read more tolerantly if Meet rewords its labels.
- Test: a fake Meet page checks the mute following end to end.

## 1.1.0 — 2026-10-26
- Email settings: who else gets a copy is a table in the same step as the script setup, with the allow-list and the "copy script" button right under it (also in the tour).
- Any number of Gemini backup keys: a + button adds more, tried in order.
- People directory is a table you can add to, with paste from a spreadsheet.
- Voices: the merge dialog is laid out properly, a taken name offers to merge, unnamed voices have a Play clip; voice learning no longer fails on stored typed arrays and says which step failed if it does.
- Official minutes follow the house template more closely: footer and margins, organisation-level responsibility, "Not Applicable" for information-only topics.
- Minutes: Overview, Decisions, Risks and Blockers and Next Checkpoints; owners filled in; missed points merged into the right section.
- Pill: can be clicked and dragged again and no longer shows "muted in the call".
- Check my setup: the warning icon is a proper circle. Many small polish fixes across Settings, the tour, the popup and the minutes.

## 1.0.0 — 2026-10-26
- First public release. Glass design on every screen, in light and dark, with calm motion you can turn off (Settings → Appearance).
- Floating panel over the page; discard a recording started by mistake; a first-recording reminder to tell participants.
- Minutes: Overview, Decisions, Risks and Blockers, Next Checkpoints; every action has an owner; missed points are merged into the right section; attendance uses when people were actually in the call.
- Unnamed voices get a Play clip; the on-page pill can be dragged again and no longer shows "muted in the call".
- Polish pass on every screen (tour, Settings, popup, minutes); no links to the author's GitHub inside the extension.
- Store pre-flight check built into packaging.

## 0.2.4 — 2026-10-26
- The floating panel no longer shows a square scrollbar strip at its rounded edge, and grows to fit its content.
- "Close to a daily limit" can be closed (it comes back tomorrow).

## 0.2.3 — 2026-10-26
- No links to the author's GitHub inside the extension (setup guides removed from Settings and the tour). Only the store's privacy policy link remains. Store pre-flight now checks this.

## 0.2.2 — 2026-10-26
- Fix: the on-page pill could not be clicked or dragged (the glass restyle let clicks pass through it). It moves again, and a test now checks that a real click reaches it.
- Fix: "Name this voice" in Settings → Voices now has a Play button; a short clip is kept for each voice nobody has named yet. (Meetings recorded before this update have no clip: their audio was already deleted.)
- Settings pages leave room for the Save bar at the bottom.

## 0.2.1 — 2026-10-24
- Store readiness: panel page uses a dynamic URL, first recording asks you to confirm you will tell the others, shorter manifest description (store limit 132), store pre-flight check (`npm run store-check`) built into packing.
- Polish: usage table fits, search field, recording bar, tour progress.

## 0.2.0 — 2026-10-23
- New glass design on every screen, moving colour background, thinking orbs, border beam on search.
- Floating glass panel over the page instead of Chrome's popup (switch off in Settings → Appearance).
- Settings → Appearance: theme, reduce transparency, moving-background speed, animated effects.
- Discard a recording started by mistake (no transcript, no minutes).
- Minutes job runs in the background and resumes; structured minutes editor.
- Polish pass from an independent UI review (usage table, search field, recording bar, tour progress).

## 0.1.0
- First working build: Meet recorder, transcription, minutes, voices, email and sharing.

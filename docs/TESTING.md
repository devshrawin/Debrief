# Testing Debrief

## 1. Automated (run after every change)
```bash
npm install            # once
npm run build          # bundle src/ into extension/dist/
npm test               # unit suites, no browser, no live services
npm run test:chrome    # builds, then every real-Chrome suite (set CHROME to your Chrome)
```

## 2. Must be tested live, in your Chrome
1. **A real Google Meet recording** (10 min or more, two people, one speaking Hindi or Malayalam):
   - Popup shows the amber "A call is on" banner before recording.
   - While recording, the meters move and the mic switch still toggles.
   - Stop. The minutes page opens and shows the stage while the job runs.
   - Countdown and hold, resume after restarting Chrome, and attendance "Name (address)" behave as before.
2. **The automatic email:** exactly one email arrives, and the minutes page shows that it was emailed.
3. **The pill on a Meet page:** it stays readable over video and full screen and never covers Meet's bottom controls. The panel opens on click and closes on Escape or an outside click. The switch works from the keyboard (Tab, then Space).
4. **Voices:** enrol a voice; the language control switches; Play sample on an unnamed voice works.
5. **The computer's "reduce transparency" setting:** every open Debrief page turns solid (macOS Reduce transparency, Windows Transparency effects off).

## 3. Performance in real Chrome
1. Open chrome://extensions, find Debrief, click **Inspect views: service worker**, then right-click the toolbar icon and choose **Inspect popup**.
2. In the Performance panel, enable "Disable cache" and record a reload of `popup.html`. First Contentful Paint should be ≤ 120 ms on a warm profile.
3. Record scrolling the minutes page of a long meeting and watch for dropped frames.
4. Watch the Task Manager (Shift+Esc) while a recording runs and while the minutes are written: the moving background must not hold a CPU core.

# Debrief · Glass design system

## Principles

1. **Glass over a living background.** Panes let a slow coloured current show through. The more there is to read, the denser the pane; dialogs and tables of numbers are opaque. Menus (`.menu-list`) are lightly tinted glass where WebGL2 runs, and solid where it does not or when less transparency or more contrast is asked for. The top menu, tabs, buttons and switches use liquid glass (`src/glass/`, from bilalgursen/liquid-glass, MIT); panels get a glass rim.
2. **One loud thing per view.** One blue primary button per view. Red (`rec`) only ever means recording or danger.
3. **Rows, not paragraphs.** A setting is a label, one sentence and a control. Longer explanations move behind Advanced or a link.
4. **Same rhythm everywhere.** One floating dock, one page header (title, meta, actions on the right), one card and one row list.
5. **Centred.** Content sits in a centred column at every width; nothing hugs the left edge of a wide window.
6. **Say what happened.** Status is a badge or a banner: the fact in bold, then what happens next.

## Colour

Light is the default. Dark applies through `prefers-color-scheme`, or `data-theme="dark"` on `<html>`. Every text pair is at least 4.5:1 over every colour the background can take (`test/pro-backdrop.mjs` works it out, `test/chrome-backdrop.mjs` measures the real pages), and every control border and focus ring at least 3:1.

| Token | Light | Dark | Use |
|---|---|---|---|
| `bg` | `#ccdaea` | `#0a0f16` | Page ground under the moving background. |
| `pane` | `rgba(255, 255, 255, 0.55)` | `rgba(24, 35, 53, 0.6)` | Glass panes: cards, lists, the dock, the settings menu. |
| `read` | `rgba(255, 255, 255, 0.76)` | `rgba(20, 28, 43, 0.75)` | The denser pane for long text: the minutes, floating bars. |
| `solid` | `#f7fafd` | `#162030` | Opaque: dialogs, tables of numbers, and menus without glass. |
| `surface` | `rgba(255, 255, 255, 0.72)` | `rgba(255, 255, 255, 0.11)` | Controls on a pane: buttons, inputs, the selected item. |
| `surface-2` | `rgba(30, 70, 120, 0.09)` | `rgba(255, 255, 255, 0.07)` | Tint on a pane: segmented track, hover, table headers. |
| `border` | `rgba(30, 60, 100, 0.15)` | `rgba(255, 255, 255, 0.13)` | Hairline borders and dividers. |
| `border-strong` | `#64758a` | `#8296ae` | Input and control borders (3:1 on a pane). |
| `text` | `#10151c` | `#f2f6fa` | Primary text. |
| `text-2` | `#262e38` | `#d2dbe5` | Secondary text. 4.5:1 on every pane and on the bare background. |
| `text-3` | `#66727f` | `#94a3b4` | Disabled text and placeholders only. Not for content. |
| `primary` | `#0a5cc8` | `#1b69d6` | Main button fill. One per view. |
| `primary-hover` | `#084fae` | `#2470dc` | Main button hover. |
| `on-primary` | `#ffffff` | `#ffffff` | Text and icons on primary. |
| `accent` | `#0a5cc8` | `#7db4f7` | Brand accent: links, selected nav, focus ring, active tab. |
| `on-accent` | `#ffffff` | `#0b1420` | Text on a solid accent fill. |
| `accent-text` | `#073a80` | `#a5cdfb` | Accent used as text (4.5:1). |
| `accent-soft` | `#d9e8fb` | `#1a3352` | Selected nav background, info banner, accent badge fill. |
| `focus` | `#0a5cc8` | `#a5cdfb` | Focus ring (3:1 against bg and surface). |
| `on` | `#1b8241` | `#2a9c4e` | A switch that is on. |
| `rec` | `#c9101f` | `#d3202c` | Recording: Start recording fill, record dot, Stop. |
| `on-rec` | `#ffffff` | `#ffffff` | Text on rec. |
| `rec-text` | `#800c07` | `#ffbab5` | Recording and danger as text. |
| `rec-soft` | `#fbe2df` | `#3f1614` | Recording and danger banner fill. |
| `warn-text` | `#6e2f00` | `#f8c477` | Warning text and icon. |
| `warn-soft` | `#fdeccf` | `#33260f` | Warning banner fill (quota, free tier). |
| `warn-border` | `#e0ae62` | `#6b4f1d` | Warning banner border. |
| `ok-text` | `#0a5128` | `#7ee2a4` | Success text and icon: Saved, Emailed, Present. |
| `ok-soft` | `#d7efdf` | `#133020` | Success badge fill. |
| `pill-bg` | `#132031` | `#1a2839` | In-call pill and its card. Always dark: it floats over Google Meet. |
| `pill-text` | `#eef3f9` | `#eef3f9` | Text on the pill. |
| `scrim` | `rgba(20, 40, 66, 0.35)` | `rgba(0, 0, 0, 0.55)` | Modal backdrop. |
| `dye-a` | `#7dbcf2` | `#0e4a8a` | Background colour 1. |
| `dye-b` | `#86d3df` | `#0f505c` | Background colour 2. |
| `dye-c` | `#b9b4f3` | `#362f7a` | Background colour 3. |

`text-3` is only for placeholders and disabled text.

## The background

- Blue, violet and cyan orbs drifting slowly (`src/backdrop.js`, `compat.css`), for the glass to bend. No pointer effect; still with reduced motion; gone with reduced transparency, more contrast or forced colours.
- A list or group inside a card has no box of its own.
- Red is not a background colour: it means recording.

A new pane goes into the one list of panes in `style.css`. A pane is a containing block, so nothing with `position: fixed` may live inside one.

## Notices

Every callout, warning and error box (`.callout`, `.banner`, `.state`, `.alertbar`, the Ask notices) is the same calm glass: `--callout-bg`, an even rim, an icon. No red or amber fill and no side stripe. Red is only for recording and destructive actions. The rule lives in `compat.css`.

## Type

System fonts only: `-apple-system, "Segoe UI Variable Text", "Segoe UI", system-ui, "Nirmala UI"`. Nirmala UI covers Hindi and Malayalam on Windows.

| Class | Size / line | Weight | Use |
|---|---|---|---|
| `.t-display` | 32/40 (24/31 under 600px) | 700 | Page titles, tour steps |
| body | 14/21 | 400 | Default |
| `.t-small` | 13/19 | 400 | Descriptions, meta |
| `.doc p` | 15/25, max 72ch | 400 | Minutes and transcript |

## Space, radius, depth, motion

- **Space:** 4 · 8 · 12 · 16 · 20 · 24 · 32 · 48.
- **Radius:** `--radius-sm` 12 · `--radius-md` 16 (inputs, banners) · `--radius-lg` 26 (panes, modals) · `--radius-pill` 999 (buttons, badges, the dock).
- **Controls:** 40px default, 32px small, 50px large.
- **Shadow:** `--shadow-1` resting cards · `--shadow-2` menus, toasts · `--shadow-3` modals.
- **Motion:** 160ms `cubic-bezier(.2,.7,.2,1)`, hover, press and toggle; the background is described above. All motion is off under `prefers-reduced-motion`.

## Components

With glass running (WebGL2), the controls are the components of [liquid-glass](https://github.com/bilalgursen/liquid-glass) (`src/glass/kit`, styled into `dist/kit.css` by Tailwind). `src/glass/kit-mount.tsx` stands them in for the page's own controls, which stay in the page, out of sight, so page code is unchanged: status badges, dropdown lists, checkboxes, menus, the tab bar, dialogs (slide to confirm for anything destructive) and notices. Without WebGL2 the classes below draw the same controls.


| Component | Classes |
|---|---|
| Button | `.btn` + `.primary` `.plain` `.danger` `.rec`, sizes `.sm` `.lg` `.icon` `.round` `.block`, `:disabled` |
| Menu | `details.menu > summary.btn + .menu-list` |
| Field | `label.label + .input/.select + .hint(.error)`, `.search` |
| Switch | `button.switch[role=switch][aria-checked]` |
| Segmented | `.seg` (`.block`, `.sm`) with `button[aria-pressed]` |
| Badge, count, status, avatar | `.badge` (`.ok` `.warn` `.rec` `.accent`), `.count`, `.status` (`.done` `.now`), `.avatar` |
| Card | `.card`, `.card-head` `.card-body`, `details.card` |
| Rows | `.rows` |
| Banner | `.banner` + `.info` `.warn` `.danger` `.ok` |
| Modal | `dialog.dbmodal` (styled in `compat.css`) |
| Table | `.table` |
| Empty | `.empty > h + p + action` |
| Loading | `.progress > i` (`.ok` `.warn`) |
| Chrome | `.topbar > .topbar-inner`, `.mainnav.dock`, `.livebar`, `.brand`, `.mark`, `.crumbs`, `.tabs [role=tab]` |
| Page | `.page` (`.narrow`), `.page-head`, `.with-rail` + `.rail-stack` |
| Settings | `.settings > .settings-rail + .settings-main > .settings-page`, `.setup-card`, `.danger-zone` |
| Tour | `body.welcome` (layout in `welcome.css`) |
| Popup | `body.popup` (layout in `popup.css`) |
| Pill | Inline in `src/pill.js` (shadow root): `.pill .mic .panel .meter .note .psw .stop .alertbox` |

## Layout rules

- **Top bar** (`.topbar-inner`) and **page** (`.page`) share one centred 1680px column (1280px on narrow pages), so the logo lines up with the title.
- **Minutes:** the list of meetings is a drop-down from the **Meetings** button at the top; there is no side list. "Ask about this meeting" drops from the Ask button and is closed until you ask.
- **Live:** the transcript is large text straight on the background, the newest line largest, with the control bar at the bottom while recording.
- **Minutes, Live:** document plus a 320px side column of tools at 1040px and wider; below that the tools sit under the document.
- **Actions, Ask:** a single centred column (`.page.narrow`): 1280px, and 1040px for Ask. Ask centres its heading.
- **Settings:** a floating 280px menu as tall as the window, with its groups spread to fill it (`justify-content: space-between`), and the setup card and help at the bottom. The content is a centred 760px column. Under 760px the menu becomes the Settings home page.
- **Tour:** a centred 620px column with the step tracker above one card.
- **Popup:** 380px (works 360–400px), header, body, footer; one filled control per state.

## Logo

Two facing panels (white left, light blue right) on a rounded blue square. Brand pack in `docs/brand/` (mark, lockups, store and social images, colours). Use `icon-small.svg` at 32px and below; `icon-recording.svg` (red tile, white dot) is the recording state; `icon-mono.svg` is for one-colour uses. Recording Red is never part of the logo.

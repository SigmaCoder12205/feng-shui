# Feng Shui: project guide for Claude

> **Keep this file current.** At the end of every prompt that changes code, structure, decisions or
> plans, update the relevant sections below (especially "Current state", "Decisions" and "Next
> steps"), and bump the "Last updated" line. Remove anything that is no longer true. This file is the
> single source of truth between sessions; it replaces `HANDOFF.md`.

**Last updated:** 2026-12-13. Dec 2026 research review done (decisions D1–D8, fix list, milestones below). Lenis cleanup committed, not pushed.

## 1. What it is

Feng Shui is a flexible calendar and to-do app for unpredictable days. It supports:
- **Fuzzy times** ("about 7:10"; the block's `approx` flag).
- **TBD blocks** (not decided yet; the block's `tbd` flag).
- **Late-running plans** that reshape the rest of the day, following each later block's mode.

The web PWA ships first. Native apps follow, each fully native: Android (Kotlin, Compose), Windows
(C#, WinUI 3), Linux (C++, Qt Quick, follows the Omarchy theme), then iOS and macOS (SwiftUI).

- Repo: https://github.com/SigmaCoder12205/feng-shui
- Live: https://sigmacoder12205.github.io/feng-shui/
- **User priorities:** looks matter a lot (dark, sleek, bold motion). Features must stay **simple for
  new users**. When in doubt, cut the feature. Templates were rejected as too complex.

## 2. Repo layout

```
.github/workflows/web.yml   GitHub Pages deploy: on push to main touching web/**, shared/** or itself.
                            Steps: npm ci, npm test, npm run build, upload web/dist.
shared/
  shift-cases.json          Late-running rules as JSON test cases. EVERY platform must pass them.
  tokens.json               Themes (fengshui, gnome, ...) as CSS-variable maps, plus default categories.
supabase/schema.sql         `calendars` table (one row per user, jsonb `data`, RLS "own calendar").
                            Run by hand in the Supabase SQL editor.
README.md                   Public overview (rules, platforms, dev commands).
web/                        The PWA (see section 3).
HANDOFF.md                  Old handoff note (untracked). Superseded by this file.
note.txt                    User's private notes. Excluded via .git/info/exclude. Never commit it.
```

## 3. Web app (`web/`)

Stack: vanilla TypeScript, Vite 8, `motion` (animation), Lenis (smooth scroll), `@supabase/supabase-js`
and Fontsource variable fonts (Plus Jakarta Sans, JetBrains Mono, Bricolage Grotesque). There is
no framework: views are template strings written into `innerHTML`, and one `render()` redraws
everything.

`vite.config.ts`: `base: './'` (Pages subpath); `server.fs.allow: ['..']` so `shared/` can be imported.

### Files

| File | Lines | Role |
|---|---|---|
| `index.html` | | Static shell: `#rail` (mini-cal, legend, Account + Settings buttons), `#center` (`#page-back`, `#title`, view tabs, `#main`, `#dock`, and the pages `#settings` + `#account-page`), `#pool` (tasks, `#quick` add form, `#pool-note`), `<dialog id="editor">`, `<dialog id="ask">`, `#day-pop` popover, `#guide` popover. |
| `src/main.ts` | ~1330 | The entire app UI and state (sections below). |
| `src/menu.ts` | ~150 | Custom dropdowns. `enhance(select)` dresses a native `<select>` (it stays hidden as the source of truth; call `refresh(select)` after setting its value in code). `choose(anchor, opts)` pops the same menu anywhere and resolves with the pick. Options: `data-color` (dot), `data-hint` (2nd line), `data-short`. Keyboard: arrows, Home/End, typeahead, Enter, Escape, Tab. |
| `src/gaps.ts` | 20 | `gaps(blocks, from, to)` free ranges (skipped plans count as free); `fit(blocks, dur, from, to)` first gap long enough. Pure, tested in `gaps.test.ts`. |
| `src/shift.ts` | 44 | `delay(slots, id, minutes, answers)`: the late-running algorithm. Pure. Ported by every platform. |
| `src/merge.ts` | 11 | `merge(keep, add)`: folds two calendar copies together for sync. Pure. |
| `src/sync.ts` | 88 | Supabase auth and whole-row sync. Lazy-loaded with `import('./sync.ts')`. |
| `src/ics.ts` | 177 | `.ics`/`.zip` import parser (Google/Apple/Outlook), with time zones and RRULE expansion. |
| `src/kinetic.ts` | ~190 | Bold motion layer: header roll, panel morph, `freeze()` (inert copy for close animations), tilt/sheen/magnets (`settleFx()` resets them), liquid tab pill, tick burst. |
| `src/motion.ts` | 8 | Shared motion vocabulary: `calm` (reduced-motion query), `tactile`/`fluid` springs, `exit` easing. |
| `src/style.css` | ~600 | All styling. Theme values come in as CSS variables set from `tokens.json`. |
| `public/sw.js` | | Service worker: network-first with cache fallback (`fengshui-v1`), plus notification click focus/open. |
| `public/manifest.webmanifest`, `icon.svg`, PNGs | | PWA install metadata and icons. |
| `src/*.test.ts` | | `node --test` suites: shift (shared cases), ics, merge, gaps. |

### Data model (`main.ts`)

Everything lives in one `Data` object in localStorage under the key `fengshui:v1`:
```ts
Block   { id, date:'YYYY-MM-DD', start, end /* minutes from midnight */, mode:'shift'|'pinned'|'ask',
          title, cat, approx, tbd, todo, done, skipped, note?, src? /* import source id, for dedupe */ }
Task    { id, title, cat, dur, done }            // unscheduled to-dos in the pool
Cat     { id, name, color }
Settings{ remind?, dayStart, dayEnd, theme, accent, hidden?, railClosed?, seenGuide? }
Data    { blocks, tasks, cats, settings, copied?: {from, items: Slot[]}, updated?: ms, gone?: {id: ms} }
```
UI-only state (not saved): `view`, `cursor`, `page` (`'settings' | 'account' | null`), `armed`, `draft`.
- `seed()` creates starter data. Every starter id has the `sample-` prefix and is never merged into an account.
- `save()` stamps `updated`, writes to localStorage (a quota error is logged, not fatal), then calls `sync.changed()`.
- `commit()` is `save()` followed by a FLIP-animated `render()`. Use it after any data change.
- `bury(id)` records a deletion in `data.gone`. **Every code path that removes a block, task or category must call it**, or sync will bring the item back.

### `main.ts` sections (in file order; grep `// ---------- name`)
- **helpers:** `$`, `uid`, `esc` (HTML-escape every user string put into innerHTML), dates (`iso`, `parse`, `addDays`, `weekStart` (Monday), `weekNo` (ISO week)), minute math (`clock`, `hhmm`, `fromHhmm`, `snap` (5 min), `span`, `px` (80 px per hour)), and `MODE_LABEL`/`MODE_HINT` (plain words: Flexible, Fixed, Asks me).
- **motion:**
  - `enter()`: view transition on navigation.
  - `withFlip()`: FLIP layout animation around a render.
  - `openDialog`/`closeDialog`: morph from the origin element (editor and ask dialogs only now).
  - `freeze()` (now in `kinetic.ts`): an inert copy that plays the close animation, so the real dialog/menu closes instantly.
  - Global press-scale feedback.
- **data:** `seed`, `load`, `save`, `commit`, `bury`, `find`, `cat`, `shown` (hidden-category filter), `blocksOn(date)`.
- **state:** `view`, `cursor` (selected date), `page`, `miniMonth`, `range` (visible hours), `armed` (task picked up by tap), `navDir`, `lastNav`/`navQuick` (rapid navigation), Lenis instances (`lenis` on `#main`, `poolLenis` on `#pool`), `remeasure()` (deferred `lenis.resize()`), and `draft` (quick-add chips).
- **theme:** `applyTheme()` copies the token theme into CSS variables, plus the accent override and the `theme-color` meta tag.
- **render:**
  - `render()` builds `#main` for day/week (`timeline` → `column` → `lanes` for overlaps), `month()` or `year()`.
  - It then calls `renderHeader` (kinetic title roll; shows "Settings"/"Account" when a page is open), `renderDock` (+5m/+10m/+15m plus a **More** menu), `renderPool` (tasks, each with a duration menu and a **Fit** button), `renderRail` (mini-cal + legend), `renderChips` (quick-add chips are enhanced selects) and `catOptions` (with `data-color`).
  - Blocks show a mode glyph on every size (`GLYPH`: pin = Fixed, `?` = Asks me, down-arrow = Flexible). Rough times get a dashed accent bar; undecided gets a hatched fill. An empty single day shows one quiet "Nothing planned" line.
  - Day view appends `summary(date)` under the grid: free time left, counts, and each open gap (≥15 min, from `dayFrom(date)`: day start, or now if today) with a **Fit a task** menu.
  - `focusNow()` re-measures Lenis (`#main` may just have come back from behind a page), then scrolls to the current time.
- **actions:**
  - `runDelay(id, min)` calls `shift.delay`. Blocks in `ask` mode get the `ask()` modal, and the delay re-runs once answered.
  - `placeTask()` turns a pool task into a todo block (and buries the task).
  - `fitTask(id)` puts a task in the first gap long enough (`gaps.fit`) on the day on screen, or today; if none fits, `poolNote()` says so for 4 s.
  - Supporting helpers: `minuteAt`, `ghost` (drop preview).
- **quick add:** `readQuick()` handles the pool's add form, with duration and category chips.
- **editor:** `openEditor(block, from)` edits a block in `<dialog id="editor">`. Its return value is `save` or `delete`.
- **settings:** a page now, not a dialog. `openSettings` fills the fields, refreshes the menus, then `openPage('settings')`. Also `renderCats` (add/rename/recolour/delete categories; deleting one moves its items to the first category), `setRemind` (asks notification permission), theme/accent pickers, day range, and import/account entry points.
- **pages:** `showPage(p)` (DOM state: `body[data-page]`, which `.page` is shown, the back button), `openPage(p)` (pushes `#p` history, header roll, slide-in, its own Lenis), `closePage()` (goes through `history.back()` when the page pushed an entry; `popstate` lands back here), `openFromHash()` (a typed/reloaded `#settings` or `#account`). Escape, the back arrow and the browser/phone Back all close. `go()` drops the page when you pick a date from the rail.
- **day popover (month view):** `openDay`/`renderDayPop` for a day cell. Copy this day / Paste copies `Slot`s via `data.copied`, which syncs.
- **events:** all delegated listeners:
  - Nav, view tabs and the keyboard.
  - Drag: move and resize on the timeline (`slotHint`, `parting`). There is no drag-to-create: clicking empty time opens the editor with a 30-minute block.
  - Tapping a task arms it; tapping the timeline places it.
  - Ticking done (`ticked` + `burst`).
- **first-run guide:** a popover shown until `settings.seenGuide`.
- **account & sync:** the Account page. `showAccount(status, email)` sets `body[data-sync]` (drives the `.sync-dot`s on the rail and header) and redraws only when the account changes.
  - Signed out: segmented **Sign in | Create account | Email link** (`setAcctMode`), email + password with an eye toggle, inline validation on blur (`check()`), loading buttons (`busyBtn`), messages in `#acct-msg` (via `esc()`).
  - Signed in: status (Synced / Syncing… / Offline / Couldn't sync) with "Last synced", change password, sign out (still throw-safe).
  - `startSync(...)` is wired with `merge`. The window `offline` event shows Offline immediately.
- **import:** `#import-file` change → `calendarTexts` → `parseIcs` within `importWindow()` (-30..+366 days). Events become `pinned` blocks deduped by `src`; all-day events are counted only.
- **reminders:** `checkReminders()` runs every 20 s and on visibility change. It sends one notification per block per day, keyed `id@date@start`, and stores that key in `fengshui:reminded`. It works only while the app is alive (no push server).
- **boot:** fills the mode options from `MODE_LABEL`/`MODE_HINT`, `enhance()`s every `<select>`, pointer fx (busy while dragging or either Lenis is scrolling), theme, first render, scroll to now, guide, a 30 s re-render tick (skipped during drag or open dialogs), and SW registration in production only.

### Late-running algorithm (`shift.ts`, shared spec)
`delay()` extends block `id` by `minutes`. Then it walks the later blocks in start order:
- **shift:** moves later and keeps its length.
- **pinned:** never moves. The block pushing into it shrinks to fit, but never below `MIN_LENGTH` = 5 minutes. If it can't fit, it jumps past the pinned block. The late block itself is never shrunk; it overlaps instead.
- **ask:** needs an answer: `shift`, `shrink` or `leave`. `delay()` returns `{ needs: id }` until it gets one.
- **Free gap:** absorbs the rest of the delay and stops the cascade.

Any change here must also change `shared/shift-cases.json`, and every platform port must keep passing it.

### Sync (`sync.ts` + `merge.ts`)
- The whole calendar is one row in `calendars` (`data jsonb`, `updated_at`), guarded by RLS.
- **pull** runs on auth change, on tab visible, when back online, and every 30 s while visible.
  - First sign-in on a device (`fengshui:linked-user` doesn't match): the account wins. A device that was used before signing in merges its own items in.
  - After that, newest `updated_at` wins.
- **push** runs 800 ms after a change (debounced).
  - It first re-reads the row. If `updated_at > seen`, another device wrote, so it does `merge(local, remote)` before upserting.
- **merge:** a union of blocks, tasks and categories by id. `keep` wins on clashes. `sample-` items are skipped, and ids in either side's `gone` are dropped.
- **signOut** pushes first and **throws if the upload fails**, so local data is never lost. It signs out this device only (`scope: 'local'`).
- **Supabase project:** `tociqcltnftunltgbrar`.
  - The publishable key in `sync.ts` is public by design.
  - Email auth is on with autoconfirm ("Confirm email" off).
  - Google login is not set up.
- `Status` is `off | syncing | synced | offline | error`; a failed request while `!navigator.onLine` reports `offline`.
- **Known limits:**
  - `gone` only grows.
  - Same-item edits on two devices: the merging side wins; no per-item timestamps.

### ICS import (`ics.ts`)
- Supports UTC, `TZID` (converted with `Intl`) and floating times.
- Repeat rules (`RRULE`) are expanded in the event's own zone, using "wall time" stored as UTC so daylight-saving changes never shift them.
- Accepts `.zip` (Google Takeout) via `calendarTexts`.
- Not supported: BYSETPOS and BYMONTHDAY monthly rules, which fall back to the same date.
- Tests run under `TZ=Europe/London`.

### Magnets (`kinetic.ts`)
- Targets: `.today-btn, .send, .views, .nav .icon-btn, .dock-btn, .page-back` (mouse with a fine pointer only).
- Smoothstep falloff over 36 px from the control's edge, gain 0.18, cap `min(5px, 6% of the short side)`; `.views` capped at 2 px.
- CSS does the motion: `.pulled` follows in .16s; release springs home in .45s with overshoot (`cubic-bezier(.34,1.4,.64,1)`).
- Everything resets (`settleFx`) while a mouse button is held, text is being selected, a drag or Lenis scroll is running, the pointer leaves, or reduced motion turns on.

### Motion rules (learned the hard way)
- Motion `animate()` silently ignores an HTMLCollection. **Always spread it into an array.**
- Don't clone `#main` for exit animations; it lags when flicking through days.
- Rapid navigation (within 450 ms) skips the header roll and ripple. Use the `navQuick` flag set in `go()`, **not** `rapid()` inside render, where it's always true.
- Never await the close animation before `dialog.close()`, or clicks get swallowed.
- No backdrop blur on TBD blocks; it's too costly combined with the 3D tilt.
- Respect `calm` (reduced motion). Animate transforms and opacity only. Lenis handles reduced motion itself (live), so don't pass `smoothWheel` for it.
- Menus inside a `<label>` put their list *after* the label: a click inside a label re-clicks its control. Lists carry `data-lenis-prevent` so they scroll themselves.
- `[hidden]` is forced to `display:none !important`, because classes like `.icon-btn` set `display`.
- Anything shown in a modal dialog's top layer must live inside the dialog (menus are inserted next to their select for this reason).

## 4. Commands

```sh
cd web
npm run dev        # vite --host, http://localhost:5173 (+ LAN for phone)
npx tsc            # typecheck (must be clean)
npm test           # TZ=Europe/London node --test shift/ics/merge/gaps tests
npm run build      # tsc && vite build -> web/dist
```
- Pushing to `main` deploys the live site; confirm with the user before pushing.
- The Playwright MCP is available for browser checks. Stress passes run at 1440×900 and 390×844.

## 5. Decisions (and why)
- **Native per platform, shared behaviour via `shared/`:** each app feels native, and every app shifts a day the same way.
- **Whole-row sync with merge and tombstones:** simple, and good enough for one user on a few devices. Revisit with per-item rows if conflicts appear.
- **Supabase loads lazily:** initial JS dropped from 106 KB to 49 KB gzipped, and the app works offline without it.
- **Dialogs close instantly:** the animation plays on a frozen copy.
- **Imported events are pinned and deduped by `src`.**
- **Dropdowns wrap native selects** (not replace them): forms, `input` events and `freeze()` keep working unchanged.
- **Settings and Account are pages** in `#center` with history entries, not dialogs: room to breathe, and phone Back works.
- **Day summary lives under the timeline** in the same scroller; the task pool stays in its column/sheet (user's choice).
- **Comment conventions:** code comments explain *why*. A `ponytail:` comment marks a deliberate shortcut, names its limit and says how to upgrade.

## 5b. Decided, not built (research review, 2026-12-13)
**Fix first (bugs):**
- F5: escape or validate `cat`, `id` and colours in HTML attributes.
- F6: validate synced data before merge and before replace.
  - `id` and `cat` must match `^[A-Za-z0-9_-]{1,64}$`.
  - `src` is a string of at most 512 characters.
- F2: a pull runs `merge(remote, local)` instead of replacing. Push afterwards only if the id sets differ from remote.
- F3: `bury()` writes `gone['src:<uid>']`, and the import dedupe checks it.
- F1: "Start next now" moves Fixed blocks.
- F4: clamp blocks at midnight.
- F8: import size and decompression caps.

**Decisions:**
- D1: `~7:10` and `@~7:10` both mean rough time.
- D2: `@6pm?` means undecided (a `?` elsewhere stays in the title).
- D3: drag-move gets its own cases in `shift-cases.json`, written **before code**:
  - the dropped block stays where it was put;
  - Flexible neighbours yield;
  - Fixed neighbours stay and may overlap;
  - Ask neighbours ask once, at the drop.
  - Move and resize both follow the spec.
- D4: "Ask me each time…" is the third row of the mode menu.
- D5: imported times stay converted at import, with a one-line note under Import to re-import after travel.
- D6: per-occurrence `src:` tombstones. About 400 entries (~30 KB) per deleted daily series. Never prune them.
- D7: merge drops `add` items whose `src` already exists in `keep` (needs a test). **Native merges must copy this rule.**
- D8: `APPROX_SLACK = 5` (a constant, never a setting). Rough blocks absorb up to 5 minutes. Spec cases come first.

**Milestones:**
- M1: type scale (11/12/13/14/16/20/28) and spacing scale (2/4/8/12/16/24/32/48); 44px touch menus; undo toast.
- M2: cascade summary with undo; "Still on this?" prompt; Decide chip (only on blocks of 45 minutes or more); two visible modes; quick add with `~` and `?`; live sample day; merge signal (only when something on screen changed, at most once a minute).
- M3: keyboard shortcuts; rough slack.
- Cut order if time runs short: shortcuts, then rough slack.

## 6. Tried and ruled out
- Templates UI: too complex for the user. Replaced by Copy day / Paste and a single 10-minute reminder switch.
- `leave()` exit clone of `#main`: lag.
- `rapid()` inside render: always true there.
- HTMLCollection passed to `animate()`: silently skipped, so header names overlapped.
- Awaiting the close animation: swallowed clicks.
- Backdrop blur on TBD blocks: too costly.
- ICS tests in the machine's zone (AEDT): flaky. Pin `TZ`.

## 7. Current state
- Tombstone sync and UI Phase 1 are committed and pushed to `main` (deploys the live site).
- Checks: `npx tsc` clean, `npm test` 25/25, Playwright passes at 1440×900 and 390×844.
- impeccable audit (2026-12-10): contrast, undersized labels and the Settings heading order were fixed. Kept on purpose (brand choices): accent glow on the date badge and primary buttons, the quick-add box inside the pool panel, the magnet overshoot, and TBD stripes.
- No `PRODUCT.md` yet; `/impeccable init` would give future design passes product context.

## 8. Next steps / open questions
0. Start with fixes F5 and F6 (section 5b), then F2 and F3.
1. Next platform: **Android recommended**. The user has a Samsung A17.
   - The user must install Android Studio (or the SDK + JDK 17+), enable USB debugging, and connect the phone (`adb devices`).
   - Windows needs a Windows PC with Visual Studio; it can't be built on this Arch machine.
2. UI Phase 2 (deferred): task search/filter and per-task category, swipe between days, drag to reorder the pool, account deletion.
3. Optional:
   - Google login (the user must create the OAuth client in Google Cloud and enable it in Supabase).
   - BYSETPOS/BYMONTHDAY import rules.
   - Splitting `main.ts` into modules (a pure refactor, deferred).
   - Pruning old `gone` entries.
   - Web Push for reminders when the app is closed.

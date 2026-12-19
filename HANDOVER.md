# CineWars development handover
Migration checkpoint: 2026-12-20 local. This changes the development agent, not the project. Work in C:\Users\mohan\Downloads\CineWars. Preserve the existing tree, uncommitted work, database, assets and test evidence. Do not rebuild from scratch, redo completed work, alter approved gameplay, or claim unverified results.

## Reading order and scope
Read README.md, docs/ARCHITECTURE.md, docs/DECISIONS_AND_LIMITATIONS.md and docs/CW003A_QUALIFICATION_REPORT.md in full. Reconcile their claims with the current code, database, assets and worktree.

## Prior-agent report (historical evidence, not independently rerun)
# CineWars — CW-003 / CW-003A Qualification & Defect Closure Report

**Date:** 2026-12-20  
**Exact Served Build:** Client `index-Djsp95O3.js` (318.74 kB, gzip 93.16 kB), `vendor-2j8mhkbd.js` (184.60 kB, gzip 59.71 kB), `index-gX8jIIh4.css` (67.18 kB, gzip 22.99 kB) · Server `v2.0.0` (`server/dist/index.js`)  
**Live Local URL / Port:** `http://localhost:3001` (health check verified: `{"ok":true,"service":"CineWars Authoritative Server","version":"2.0.0","activeRooms":0}`)  
**Automated Test Suite:** **24 / 24 PASS** (`884.397 ms`) · Typecheck: **0 errors** · Client & Server builds: **PASS**

> [!IMPORTANT]
> **Production-Readiness Recommendation: NO (Conditional Hold for Public Commercial Release).**  
> Engineering quality, multiplayer authority, minimalist visual identity, CW-003 choreographies, and all confirmed SkyDive CW-003A defects are resolved and verified. However, **public commercial launch is blocked** pending: (1) portrait commercial licensing & replacement of 13 non-open external web portraits + attribution metadata for 162 Commons/Wikipedia portraits, (2) physical Android device testing (currently `NOT TESTED` — only Chrome emulation available), (3) founder sign-off on provisional rule defaults and `tamil_dub_unverified` coverage, and (4) a clean full live-browser `2P` Victory + Rematch run (currently incomplete in shuffled bot runs despite passing in deterministic engine tests and `3P`–`6P` live browser runs). Suitable for **private founder/friends playtesting**.

---

## 1. SkyDive CW-003A Defect Closure Matrix

| # | Defect / Scope Area | Status | Root Cause | Fix & Verification Evidence |
|---|---|---|---|---|
| 1 | **Short desktop `1024×576` overlap & dim center-event text** | **PASS** | Tall desktop seat layout squeezed the opponent banner into the turn row and center stack at `height ≤ 680px`; low-opacity `.connection-ribbon` text hurt legibility. | Added `@media (max-height: 680px) and (min-width: 721px)` compact horizontal opponent pills, disabled `.deck-btn:disabled` double-wordmark ghosting (`opacity: 1 !important`), brightened `.connection-ribbon` (`rgb(226,227,234)` / `rgb(232,233,240)`), and centered mobile portrait opponent seats (`justify-content: safe center`). Verified on both turns (`hostTurn` gaps `25/6/27 px`; `guestTurn` gaps `31/6/33 px`), all 8 viewports, zero horizontal overflow, zero bottom hand clipping. |
| 2 | **Rules dialog accessibility (`Escape`, sticky close `X`, focus trap/restore)** | **PASS** | Close `X` sat inside the scrollable container, `Escape` dismissal lacked capture-phase handling, and focus was neither trapped nor restored. | Rebuilt [RulesModal.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/components/RulesModal.tsx) with sticky header + independently scrollable body, `Done Reading` footer, capture-phase `Escape`, `Tab`/`Shift+Tab` focus trap, trigger focus restoration, and `body.style.overflow = 'hidden'`. Verified in `verify_cw003a.mjs`: `initialFocusLabel: "Close rules"`, `closeVisibleAfterScroll: true`, `focusContained: true`, `closedByEscape: true`, `focusRestored: true`. |
| 3 | **Reconnect animation replay (stale Crossover / missed events)** | **PASS** | Two stacked causes: (a) `session:attach` called `room.setPlayerSocket(player.id, socket.id)` which broadcast `game:snapshot` to the attaching socket *before* the ack callback ran `{ hydrated: true }`; (b) client lacked an `awaitingHydrationRef` guard during disconnect → reconnect. | Added [effectDedup.ts](file:///c:/Users/mohan/Downloads/CineWars/client/src/lib/effectDedup.ts) (`sessionStorage` max 25 IDs/room), `awaitingHydrationRef` + `attachSeqRef` in [App.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/App.tsx), `opts?: { emit?: boolean }` on `setPlayerSocket` in [gameEngine.ts](file:///c:/Users/mohan/Downloads/CineWars/server/src/game/gameEngine.ts), and `broadcastRoomSnapshot(room, player.id)` in [index.ts](file:///c:/Users/mohan/Downloads/CineWars/server/src/index.ts). Verified in `verify_cw003a.mjs` (even with self-emit left enabled on `:3012` as a worst-case client stress test): mid-anim refresh `false`, genuine TCP drop (`conn.close()`) with 2 missed events (`Plot Twist` + `Interval`) `false`, duplicate delivery `false`, new post-reconnect `Flashback` `true`, clean auto-dismiss `true`, state synced (`TAMIL`, `CCW`). |
| 4 | **Director's Cut vs Interval small-card distinguishability & contrast** | **PASS** | Previous Unicode `∥`/`Ⅱ` marks read similarly at small hand card sizes, and secondary metadata text had low contrast. | Replaced Unicode glyphs in [CineCard.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/components/CineCard.tsx) and tuned [card.css](file:///c:/Users/mohan/Downloads/CineWars/client/src/styles/card.css) with 8 distinct inline SVGs (hinged clapperboard for **Director's Cut**, bold pause bars + skip arc for **Interval**) and boosted label contrast. Verified visually in [cw003a_special_cards_catalogue.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_special_cards_catalogue.png) and [cw003a_vp_400x655.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_vp_400x655.png). |
| 5 | **Raghuvaran B.Tech (`Dhanush` + `Amala Paul`) DB validation** | **PASS** | `movies` row `Q16255153` (`Velaiyilla Pattathari`, 2014) has 5 complete credits (`040` Dhanush, `088` Amala Paul, Vivek, Anirudh, Samuthirakani), a Wikidata Telugu label typo **`raguvaran B tech`** (missing `h`), `eligibility = 'tamil_dub_unverified'`, `movie_languages = ['ta']`, and `dubbing_evidence = []`. | Record intentionally **not modified** (no verified dubbing evidence invented). Entering `Raghuvaran B.Tech` returns `CLARIFY_TITLE`; selecting `raguvaran B tech (2014)` routes to `MANUAL_REVIEW`. Fictional input `QA nonexistent film` returns `UNKNOWN` with `0` fuzzy suggestions. Covered by regression test in [qualification.test.ts](file:///c:/Users/mohan/Downloads/CineWars/server/src/tests/qualification.test.ts#L755-L774). |
| 6 | **Mobile-first viewports (8 emulated sizes)** | **PASS** | Checked `320×568`, `360×800`, `390×844`, `400×655`, `412×915`, `844×390`, `1024×576`, `1280×800` in headless Chrome. | All 8 viewports passed: `overflowX: false`, `handClippedBottom: false`, positive vertical gaps on every viewport, legible ribbon colors, zero console/page errors. |
| 7 | **Physical Android device testing** | **NOT TESTED** | No physical Android hardware connected to this environment. | Chrome emulation is **not** counted as physical-device testing. Real vibration motor haptics, OEM browser chrome/URL bar behavior, soft keyboard panning, and physical touch feel remain pending hardware access. |
| 8 | **All 8 CW-003 special-card choreographies & audio/haptics** | **PASS** | Verified individual non-blocking SVG choreographies, distinct synthesized Web Audio signatures, `navigator.userActivation?.hasBeenActive` guard in [haptics.ts](file:///c:/Users/mohan/Downloads/CineWars/client/src/lib/haptics.ts), independent Settings toggles, and reduced-motion overrides. | All 8 powers verified in [cw003_results.json](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_results.json), GIFs & keyframe strips recorded under `cw003/`. `hapticsGracefulFallback: true`, `doubleTakePersistentPill: true`, `reducedMotionHidesFlyCard: true`, `victoryLandscapeHeadingVisible: true`. Console `navigator.vibrate` warning from initial CW-003 run fixed and verified `consoleErrors: []` in CW-003A. |
| 9 | **Security, privacy, rate limiting & card conservation** | **PASS** | Fixed critical `reshuffleDiscardIntoDeck()` bug (`secureShuffle([...this.deck, ...this.discardPile])`), 200-card conservation across `crossover`/`cut`/`flashback`/`reboot`, `pendingSubmission` privacy leak during `awaiting_movie` & `awaiting_title_confirm`, stale-tab `session:replaced`, Helmet CSP, `64kb` global JSON limit, image magic-byte check, `maxActiveRooms` (`500`), per-socket sliding-window limiter, and HTTP `429` burst limits. | Verified live on `:3001` & production-mode `:3009` (`prodPortraitWriteStatus: 403`, `createRoomBurstStatuses: [201,201,201,201,429,429]`, `roomLookupBurstStatuses: [404,404,404,404,429,429]`, `oversizedBodyStatus: 413`, `fakeImageUploadStatus: 400`, `hasCSP: true`, `noXPoweredBy: true`, `xssNameSanitized: true`, `staleTabReplacedAndActivePreserved: true`, `hostReassignedOnLeave: true`). |
| 10 | **Portrait commercial rights & resolution audit (175 JPGs)** | **BLOCKED** | 175/175 files present, 0 corrupt, 0 duplicate MD5, 0 identity swaps. However, **13** portraits come from non-open external web sources, **161** Commons + **1** Wikipedia lack structured `license`/`author`/`attribution` metadata in `cards.json`, and **21** portraits are `<300w` or `<350h`. | Commercial release **blocked** until the 13 non-open images are replaced, 21 low-res portraits are upgraded where feasible, and full license/attribution records are captured in metadata. |
| 11 | **Movie DB `tamil_dub_unverified` (1,147 films) & data anomalies** | **BLOCKED** | Zero FK violations, 2,428 movies (1997–2026), 175/175 celebs have ≥1 eligible credit, 3,139 eligible pairs. However, **1,147** Tamil films (553 with ≥2 credits) lack Telugu-dubbing evidence; anomalies include `Jailer 3 (2026)`, unreleased `Dhuruva Natchatiram (2017)`, and duplicate/mis-aliased rows (`రక్తచరిత్ర2`, `Srimathi Vellostha`, `Zebra`). | Validator safely preserves uncertain records as `MANUAL_REVIEW`/`UNKNOWN` without fabricating credits or falsely auto-accepting/rejecting. Full catalog verification remains pending curated evidence. |

> [!NOTE]
> **Diagnostic note on CW-003A Defect #3 offline check:** Playwright's `context.setOffline(true)` on `localhost` loopback leaves existing Socket.IO TCP sockets open past 500 ms (so `disconnect` never fired and `Plot Twist` arrived live over the open socket). Replacing that with a genuine server-side TCP drop (`socket.conn.close()`), verifying `room.players[1].connected === false` while two special cards executed, and waiting for automatic Socket.IO reconnection proved `replayedAfterMissedEventsReconnect: false`, `guestAutoReconnected: true`, `directionSyncedCcw: true`, `newEventAfterReconnectPlayed: true`, and `replayedAfterDuplicateDelivery: false`.

---

## 2. Viewport Geometry Results (CW-003A, Final Build)

Source: [cw003a_results.json](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_results.json) (2-player arena, headless Chrome, `consoleErrors: []`, `pageErrors: []`):

| Viewport | Horizontal Overflow | Opp→Banner Gap | Center→Ribbon Gap | Ribbon→Hand Gap | Hand Clipped | Ribbon Color |
|---|---:|---:|---:|---:|---:|---|
| `320×568` (small portrait) | No | `7 px` | `10 px` | `7 px` | No | `rgb(226, 227, 234)` |
| `360×800` (Android portrait) | No | `123 px` | `10 px` | `123 px` | No | `rgb(226, 227, 234)` |
| `390×844` (iPhone portrait) | No | `122 px` | `10 px` | `122 px` | No | `rgb(226, 227, 234)` |
| `400×655` (compact portrait) | No | `27 px` | `10 px` | `27 px` | No | `rgb(226, 227, 234)` |
| `412×915` (Pixel portrait) | No | `157 px` | `10 px` | `157 px` | No | `rgb(226, 227, 234)` |
| `844×390` (mobile landscape) | No | `7 px` | `4 px` | `7 px` | No | `rgb(232, 233, 240)` |
| `1024×576` (Host turn) | No | `25 px` | `6 px` | `27 px` | No | `rgb(232, 233, 240)` |
| `1024×576` (Guest turn) | No | `31 px` | `6 px` | `33 px` | No | `rgb(232, 233, 240)` |
| `1280×800` (desktop) | No | `24 px` | `12 px` | `26 px` | No | `rgb(226, 227, 234)` |

---

## 3. Multiplayer Qualification Reconciliation (2P–6P Live Chrome vs Engine Tests)

All live Chrome matches used **normal shuffled Master Deck V2**, real Socket.IO sessions against `http://localhost:3001`, real SQLite validation, and zero engine/deck manipulation. Engine unit tests additionally cover deterministic Victory, Rematch, challenges, and 200-card conservation across **all** counts `2–6`.

| Players | Live Chrome Room | Test Type | Steps | Valid Movies | Challenges | Victory + Rematch | Reconnect / Extra Checks | Duration | Status |
|---:|---|---|---:|---:|---:|---|---|---:|---|
| **2P** | `680120`, `560364`, `358711`, `855313`, `899258` | Normal shuffled live Chrome bot runs | 121–250 | 7–69 | 1–35 | Not reached within step/time caps (`consoleErrs: 0`) | 2P deterministic Victory/Rematch + 200-card conservation **PASS** in `engine.test.ts` & `qualification.test.ts`; 2P layout, Rules, reconnect dedup **PASS** in `verify_cw003a.mjs` | 43–242 s | **NOT TESTED (live Victory/Rematch)** |
| **3P** | `189458` | Normal shuffled live Chrome | 70 | 17 | 8 | Winner `Aarav`; `rematchAllInLobby: true`; `rematchHandsReset: true` | `refreshRecovered: true`, `offlineRecovered: true` | 100 s | **PASS** |
| **4P** | `391349` | Normal shuffled live Chrome | 33 | 10 | 5 | Winner `Aarav`; `rematchAllInLobby: true`; `rematchHandsReset: true` | Specials: `cut`, `climax`, `twist`, `cut` | 94 s | **PASS** |
| **5P** | `657309` | Normal shuffled live Chrome | 32 | 7 | 5 | Winner `Aarav`; `rematch: true` (`consoleErrs: 0`) | Reconciles earlier `219915` timeout at 151 s | 36 s | **PASS** |
| **6P** | `694064` | Normal shuffled live Chrome | 35 | 6 | 7 | Winner `Aarav`; `rematchAllInLobby: true`; `rematchHandsReset: true` | `mobileChecks` portrait `412×915` & landscape `844×390` `overflowX: false`, `deckDisabledOpacity: "1"` | 56 s | **PASS** |

*Why the automated 2P bot stalled:* Earlier runs (`560364`, `358711`, `855313`) challenged every valid play back-and-forth (mathematically zero-sum in 2P: play `-1`, opponent challenge penalty `+1`). Run `899258` limited challenges to `1` and still hit 250 iterations with `0` errors because only 2 players hold 5 cards each out of 175 celebrities and the inline script mismatched the special-card confirmation label during tight retry loops. **This is reported honestly rather than fabricating a `2P` live Chrome Victory pass.**

---

## 4. Performance Measurements (Chrome 4× CPU Throttle)

- **Gameplay Android `412×915` (pre-CW-003A baseline):** `129 fps`, `p95: 7.1 ms`, `max: 62.6 ms`, `264` DOM nodes, `overflowX: false` ([ratelimit_and_anim_perf.json](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/qualification/ratelimit_and_anim_perf.json))
- **Active CW-003 Choreography Android (4× CPU):** `132 fps`, `p95: 13.8 ms`, `max: 27.9 ms` ([cw003_results.json](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_results.json))
- *Note:* Measured under headless Chrome 4× CPU throttling on desktop hardware — **not** a physical mid-range Android GPU/thermal measurement.

---

## 5. Key Changed Files (CW-003 + CW-003A)

- **Reconnect & authoritative engine:** [gameEngine.ts](file:///c:/Users/mohan/Downloads/CineWars/server/src/game/gameEngine.ts), [index.ts](file:///c:/Users/mohan/Downloads/CineWars/server/src/index.ts), [roomManager.ts](file:///c:/Users/mohan/Downloads/CineWars/server/src/game/roomManager.ts), [config.ts](file:///c:/Users/mohan/Downloads/CineWars/server/src/config.ts), [types.ts](file:///c:/Users/mohan/Downloads/CineWars/server/src/types.ts), [App.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/App.tsx), [effectDedup.ts](file:///c:/Users/mohan/Downloads/CineWars/client/src/lib/effectDedup.ts)
- **Layout, cards, rules a11y & CW-003 polish:** [table.css](file:///c:/Users/mohan/Downloads/CineWars/client/src/styles/table.css), [card.css](file:///c:/Users/mohan/Downloads/CineWars/client/src/styles/card.css), [CineCard.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/components/CineCard.tsx), [RulesModal.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/components/RulesModal.tsx), [SpecialCardOverlay.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/components/SpecialCardOverlay.tsx), [choreography.css](file:///c:/Users/mohan/Downloads/CineWars/client/src/styles/choreography.css), [GameTablePage.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/pages/GameTablePage.tsx), [MovieSubmitSheet.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/components/MovieSubmitSheet.tsx), [SpecialPowerModal.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/components/SpecialPowerModal.tsx), [SettingsDrawer.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/components/SettingsDrawer.tsx), [VictoryOverlay.tsx](file:///c:/Users/mohan/Downloads/CineWars/client/src/pages/VictoryOverlay.tsx), [haptics.ts](file:///c:/Users/mohan/Downloads/CineWars/client/src/lib/haptics.ts), [audio.ts](file:///c:/Users/mohan/Downloads/CineWars/client/src/lib/audio.ts), [preferences.ts](file:///c:/Users/mohan/Downloads/CineWars/client/src/lib/preferences.ts)
- **Regression tests:** [engine.test.ts](file:///c:/Users/mohan/Downloads/CineWars/server/src/tests/engine.test.ts) (5), [validator.test.ts](file:///c:/Users/mohan/Downloads/CineWars/server/src/tests/validator.test.ts) (3), [qualification.test.ts](file:///c:/Users/mohan/Downloads/CineWars/server/src/tests/qualification.test.ts) (16)

---

## 6. Visual & Animation Evidence Index

### CW-003A Screenshots (`cw003a/`)
- Short desktop both turns: [cw003a_1024x576_host_turn.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_1024x576_host_turn.png) · [cw003a_1024x576_guest_turn.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_1024x576_guest_turn.png)
- Viewports: [320×568](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_vp_320x568.png) · [360×800](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_vp_360x800.png) · [390×844](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_vp_390x844.png) · [400×655](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_vp_400x655.png) · [412×915](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_vp_412x915.png) · [844×390](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_vp_844x390.png) · [1280×800](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_vp_1280x800.png)
- Rules a11y & Special cards: [cw003a_rules_scrolled_sticky_close.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_rules_scrolled_sticky_close.png) · [cw003a_rules_mobile_390x844.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_rules_mobile_390x844.png) · [cw003a_special_cards_catalogue.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003a/cw003a_special_cards_catalogue.png)

### All 8 CW-003 Special-Card Recordings (`cw003/`)
- [Director's Cut GIF](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_anim_cut.gif) · [Interval GIF](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_anim_interval.gif) · [Flashback GIF](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_anim_flashback.gif) · [Crossover GIF](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_anim_crossover.gif) · [Reboot GIF](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_anim_reboot.gif) · [Double Take GIF](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_anim_double.gif) · [Climax GIF](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_anim_climax.gif) · [Plot Twist GIF](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_anim_twist.gif)
- Key UX states: [cw003_mobile_settings_haptics.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_mobile_settings_haptics.png) · [cw003_mobile_movie_sheet.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_mobile_movie_sheet.png) · [cw003_double_take_persistent_pill.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_double_take_persistent_pill.png) · [cw003_reduced_motion_cut.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_reduced_motion_cut.png) · [cw003_mobile_victory_landscape.png](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/cw003/cw003_mobile_victory_landscape.png)

### Raw Logs & Earlier Qualification Evidence
- [full_victory_qualification.json](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/qualification/full_victory_qualification.json) · [ratelimit_and_anim_perf.json](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/qualification/ratelimit_and_anim_perf.json) · [task-494.log](file:///C:/Users/mohan/.gemini/antigravity/brain/b6bb18ea-9c31-45a8-9827-5b5f52107fa3/.system_generated/tasks/task-494.log) (`5P` `657309` PASS)
- Provisional defaults & pending founder decisions: [DECISIONS_AND_LIMITATIONS.md](file:///c:/Users/mohan/Downloads/CineWars/docs/DECISIONS_AND_LIMITATIONS.md)

# CineWars Technical Architecture

## System Overview

CineWars uses a strict **server-authoritative multiplayer architecture** with modular separation:

- **Presentation (`client/`)**: React 19 + TypeScript + Vite + Framer Motion + custom CSS design tokens (`#08090C` / `#111216` / `#18191E` / `#F8F7F4` / `#9B9CA5` / `#2A2B31` / `#E6C77D`).
- **Self-hosted typography**: `Outfit` (geometric sans-serif wordmark & headings), `Inter` (UI), `JetBrains Mono` (tabular room codes & card IDs). Zero external font CDN requests.
- **Universal Card Back**: Uses the exact approved `Minimal CineWars Starfield Card Back.png` (`1060×1484`, exact `5:7` aspect ratio) copied verbatim to `client/public/assets/card-back.png`. Every card back is visually identical.
- **Authoritative Server (`server/`)**: Node.js + Express + Socket.IO + Zod validation + Helmet + express-rate-limit.
- **Database (`database/cinema_game.sqlite3`)**: Movie Database V2 (normalized relational SQLite via Node built-in `node:sqlite`) plus `postgresql_seed.sql` and migrations (`001_runtime_tables_sqlite.sql`, `002_runtime_tables_postgres.sql`).

## Authoritative Game State Machine

States: `lobby` → `awaiting_move` → `awaiting_movie` → (`awaiting_title_confirm`) → `challenge_window` → (`manual_verification`) → (`awaiting_directors_cut` / `awaiting_reboot`) → `finished`.

- **Hidden card privacy**: `GameRoom.getSnapshotForPlayer(playerId)` generates a strictly scoped snapshot per player containing only `selfHand` for that player and `cardCount` for opponents. Opponent hands are never sent over WebSocket or REST.
- **Idempotency**: Challenge resolution sets `pendingSubmission.challengeResolved = true` before applying penalties so duplicate requests cannot double-penalize.
- **Timers**: Absolute UTC `deadlineAt` deadlines scheduled server-side; clients synchronize via `serverTime - Date.now()` clock offset.
- **Reconnection**: REST create/join issues a random 32-byte session token whose SHA-256 hash is stored server-side. On refresh/reconnect, `session:attach` verifies the hash and immediately restores the player's exact hand, seat, turn, and timer.
- **Security**: Input sanitization (names, movie titles, room codes), Helmet headers, CORS restrictions, REST rate limiting (global, room create, room join), parameterized SQL queries, and `crypto.randomInt` CSPRNG shuffling and 6-digit room codes.

## Audio System

`client/src/lib/audio.ts` synthesizes all gameplay sound effects (shuffle, draw, play, turn notification, timer warning, special activation, challenge, victory) using the Web Audio API. Zero copyrighted movie audio is used.

# Phase 1 Audit — Decisions, Limitations & Pending Founder Items

## Visual Direction Conflict Resolved

- The older `CineWars_Card_Design_Kit_V1.zip` included an evergreen/bronze ornamental card back (`#19211d`, italic `CINEWARS`, corner reel icons).
- Per Directive V2.0 Sections 2, 4, 5, and 6, the **latest approved minimalist CineWars card-back image** takes full precedence (`client/public/assets/card-back.png`, 1060×1484, exact 5:7 ratio, near-black background, centered bold geometric sans-serif `CineWars`, sparse tiny white stars, restrained warm-gold sparkles, zero borders/numbers/category info).

## Frozen Master Deck V2 Verification

Verified 0 mismatches between `CineWars_Card_Design_Kit/cards.json` and `cinema_game.sqlite3`:
- Actors: **55**
- Heroines: **40**
- Directors: **30**
- Music directors: **15**
- Comedians: **20**
- Supporting actors and villains: **15**
- Special cards: **25** (`cut`: 3, `interval`: 4, `flashback`: 3, `crossover`: 3, `reboot`: 3, `double`: 3, `climax`: 2, `twist`: 4)
- **Total: 200 cards**, **175/175 portrait files present**.
- IDs `128–132` use V2 roster: Rana Daggubati, Mohan Babu, Rajendra Prasad, Meka Srikanth, S. J. Suryah.

## Movie Database V2 Coverage & Limitations

- Date scope: **1997–2026** (observed dates / source-reported release year).
- Total movies: **2,428** (`telugu_original`: 1,224, `telugu_dub_approved`: 53, `tamil_dub_evidence_review`: 4, `tamil_dub_unverified`: 1,147).
- Total credits: **6,189** across **175** celebrities (175/175 playable pairs).
- Total movie titles/aliases: **6,844** (Latin, Telugu, Tamil scripts).
- **Important limitation:** 1,147 Tamil films lack reviewed Telugu-dubbing evidence (`tamil_dub_unverified`). The validator **never** treats a missing or unverified record as proof that a movie is incorrect; it returns `MANUAL_REVIEW` or `UNKNOWN` and opens manual verification.
- **Fuzzy matching safety:** Misspellings/transliteration variants return `CLARIFY_TITLE` requiring player confirmation and a subsequent exact lookup — never automatic acceptance based purely on similarity.

## Commercial Portrait Rights

The 175 bundled celebrity portrait JPGs originate from the V2 reference catalogue (primarily Wikimedia Commons links preserved in `data/cards.json` `source` metadata). **Individual license verification, attribution, and crop review are required before public commercial release.**

## Documented Defaults Pending Founder Confirmation

The following items were configurable/underspecified in the supplied docs and implemented with clean configurable defaults:

1. **Player count:** 2–6 players (default max 6, configurable per room).
2. **Starting hand size:** 5, 7, or 10 cards (default 7, Quick mode 5).
3. **Turn timer:** 30s, 45s, 60s, or 90s (default 45s).
4. **Timeout penalty:** Draw 1 card from deck and pass turn.
5. **Challenge window:** 10s, 15s, or 20s (default 15s).
6. **Manual verification authority:** Majority vote among non-submitting connected players within 22s; ties/no-votes resolve `inconclusive` (connection stands without penalty) and are logged to `manual_verifications`.
7. **Deck exhaustion:** Automatically reshuffle discard pile; if zero cards remain anywhere, skip drawing penalty cards.
8. **Flashback with no prior center:** Blocked with a clear message before consuming the card.
9. **Challenge penalty exactness (approved & locked):**
   - Incorrect submission → submitter draws **2 cards**.
   - Valid challenged submission → **every other player** draws **1 card**.

## Migration priorities
Resume unfinished CW-003 and CW-003A, multiplayer qualification, SkyDive regressions and mobile-first refinement. Preserve the frozen deck, approved rules and assets, eight effects and haptics.

## Independent SkyDive smoke test (19 Dec 2026,localhost:3001)
Scope: exploratory desktop Chrome and emulated Pixel 9; not a release qualification, automated build, complete source/DB audit, or physical-device test. A previously loaded tab showed the old Rules scroll/Escape problem; after a fresh reload, Escape closed Rules and its header/close control stayed visible while scrolling. Collection displayed "200 of  200 cards"; Special showed 25. Director and Interval icons were distinct. Only those stale-tab symptoms were retested.
Two players joined, readied and started. Manual acceptance of Sainikudu advanced center, hand and turn; reload restored guest state; Draw & Pass added a card and advanced turn. A fabricated title went to manual verification; guest disputed it, host gained two cards, center stayed and turn advanced. This is not proof of the movie credit or full qualification.
Pixel 9 emulation (412x924) rendered board, overflowing hand and movie-entry bottom sheet. Physical touch, keyboard, safe areas, haptics, animation fidelity, victory/rematch and 3P-6P were not tested. No new reproducible failure emerged in these samples. Prior SkyDive issues remain regression candidates.
Running-server revision and production build status remain unverified. Backup copy was not checksum-verified.

## Continuation checkpoint (agent change recheck — 19 Dec 2026 local)

- **Current build rebuilt and verified served:** `client/dist/assets/index-BECLPbJg.js` (318.89 kB), `vendor-2j8mhkbd.js`, `index-cOF5eZPr.css`; server `server/dist/index.js` on `http://localhost:3001` (`/api/health` 200, `/` serves the new asset hashes).
- **Automated checks:** `npm test` 24/24 pass; `npm run typecheck` 0 errors; `npm run build` pass.
- **Changed this handover:** `client/src/components/EventLog.tsx` (larger message/timestamp text, higher contrast, Escape close) and `client/src/styles/table.css` (small slot-label contrast/size). Frozen 200-card deck, rules, assets, animations and haptics untouched.
- **SkyDive findings rechecked on current build (live Chrome):**
  - Rules sticky close/Escape/focus restore: PASS (fresh build, mobile 412x915 and 1024x576).
  - Director's Cut vs Interval icons distinct: PASS (catalogue captured in fresh `cw003a` recheck).
  - Crossover reconnect replay and missed-event replay: PASS, no replay; new post-reconnect effect plays (fresh recheck, `cw003a_recheck_agent2.json`).
  - Turn badge / count / ribbon overlap: NOT REPRODUCED on 7 viewports (320x568, 360x800, 390x844, 412x915, 844x390, 1024x576, 1280x800); all geometry intersections false, no horizontal overflow, no hand clipping.
  - Match History log text: FIXED; measured message 13.5px contrast 13.04:1, timestamp 11.5px contrast 7.93:1; Escape closes.
- **2P live qualification now PASS:** room `697289`, normal shuffled deck, real Socket.IO server + SQLite, 17 turns / 32 s, winner Aarav (0 cards left; Meera 19 left), `Play Again` returned both players to lobby (`rematchAllInLobby: true`), rematch start dealt 5 cards each (`rematchHandsReset: true`), mobile 412x915 victory overlay no overflow and Play Again in viewport, `consoleErrors: []`, `pageErrors: []`. Evidence: `qualification/2p_live_chrome_qualification_agent2.json`.
- **Existing live evidence reconciled:** 3P (`189458`), 4P (`391349`), 6P (`694064`) in `full_victory_qualification.json`; 5P (`657309`, winner Aarav, rematch true, 0 console errors) confirmed in `task-494.log`. Earlier `all_5_matches_summary.json` and failed 2P/5P entries are pre-fix runs.
- **Still incomplete / blocked (unchanged):** physical Android device testing (`NOT TESTED`), portrait commercial licensing/metadata (13 non-open, 21 low-res, 162 missing structured attribution), `tamil_dub_unverified` catalog evidence (1,147 films), and founder sign-off on provisional rule defaults. No database/licensing/rules changes were made.
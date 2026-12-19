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

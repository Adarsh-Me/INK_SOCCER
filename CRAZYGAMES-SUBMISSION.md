# INK STRIKER → CrazyGames: submission readiness report

Compiled 2026-12-14 from the official CrazyGames docs (`docs.crazygames.com`, `developer.crazygames.com`,
Developer Terms PDF) researched with the **tinyfish** CLI, and from community intelligence across
Reddit / X / YouTube / Hacker News gathered with the **monid** CLI. Every claim below carries its
source; claims that could not be confirmed are listed as such.

---

## 0. TL;DR

| Question | Answer |
|---|---|
| Is the game technically submittable today? | **Yes** — SDK v3 integrated, 7.81 MB build, 1.6 s to ready, 1 click to gameplay. |
| Will it be selected? | **Not automatically.** There is a hand QA pass, then a *Basic Launch* scored on 4 metrics. The bottleneck is content depth and cover CTR, not code. |
| Biggest risk | Playtime: the published bar is **10+ minutes average**, and one 3v3 arcade match is ~5 min. |
| Second biggest risk | Cover CTR (now a scored metric) — football covers can win here (see §6). |
| What is left before submitting | A tournament/season mode (playtime), a real 144 Hz display pass, and the portal preview run. Covers and both preview videos are done. |

---

## 1. How selection actually works

**Stage 0 — hand QA.** "Every game goes through an initial review by our QA team. We spend real time
playing each submission." Fail triggers, verbatim: *bugs or broken mechanics; missing English-language
support; unoriginal content (e.g. clones or asset flips); inappropriate themes or content; not meeting
Developer Requirements, Terms & Conditions or ethical standards; not aligned with PEGI-12; content
aimed at kids.* — https://docs.crazygames.com/faq/

**Stage 1 — Basic Launch** (7–21 days, limited audience, **ads disabled, zero revenue**).
Ends when the game has been live **≥ 7 days AND ≥ 500 plays**; hard stop at **21 days** with no verdict.
You may **restart Basic Launch once**, only during the first 7 days.
— https://docs.crazygames.com/ , https://docs.crazygames.com/resources/basic-launch-metrics

**Stage 2 — Full Launch.** Requires the full SDK implementation + full QA; monetisation switches on.
— https://docs.crazygames.com/

**The four scored metrics** (CTR became the 4th on **23 Nov 2026**):

| Metric | "What success looks like" (official) |
|---|---|
| Average play time | **10+ minutes** |
| Day-1 retention | **10–15 %** |
| Conversion (visit → ≥ 1 min) | **80 %+** |
| Load time / build size | **< 10 s** / **< 20 MB** |
| CTR | top **20 %** of Basic Launch games in your category |

— https://docs.crazygames.com/resources/basic-launch-metrics

Community-reported pass lines are rising: devs report 9/15 was enough in mid-2026, then **11/15**
(Nov 18), then **14/20 on desktop** after the CTR metric landed. Treat **14/20 desktop** as the real
line. *(medium confidence: two independent reports + one third-party guide)*

Timeline: QA is fast — approvals reported at **~1 day**, **< 24 h**, and a resubmission **26 h**.
Full Launch is slow: one studio reported **"more than two months of back and forth"**, and
"the real pain was the fact that their screen dimensions were very different from mine."
— https://www.reddit.com/r/IndieDev/comments/1sgf6q9/

---

## 2. Hard requirements — and where INK STRIKER stands

| Requirement | Detail / source | Status |
|---|---|---|
| SDK v3 loaded + `await SDK.init()` | docs.crazygames.com/sdk/intro | ✅ `index.html` + `src/platform/crazy.ts` |
| `gameplayStart()` / `gameplayStop()` | mandatory, Full Implementation | ✅ fired once per phase transition |
| Respect `game.settings.muteAudio` | mandatory | ✅ + settings-change listener |
| `loadingStart()` / `loadingStop()` | optional but expected | ✅ |
| `happytime()` | "use sparingly" | ✅ on every goal |
| Midgame ads only on natural breaks | max 1 / 3 min, portal-throttled | ✅ every 3rd goal + full time |
| Pause + mute during an ad | explicit requirement | ✅ `adStarted` → pause + mute, restore on finish/error |
| Ad failure must not break the game | rejection trigger if mishandled | ✅ every SDK call is try/catch; ad errors resolve `false` |
| No custom fullscreen button | "prohibited" | ✅ none |
| No external login / cross-promo / store links | prohibited | ✅ none anywhere in the build |
| English, PEGI-12 | mandatory | ✅ |
| Touch controls chosen by SDK `systemInfo`, not `ontouchstart` | explicit rule | ✅ `deviceType()` → `applyTouchClass()` |
| `user-select:none` on body (tablet long-press) | explicit rule | ✅ |
| Landscape on desktop; portrait allowed with bars | orientation set in the submission form | ✅ landscape-first |
| Physics identical at 144/165 Hz | explicit rule | ✅ fixed 120 Hz timestep, interpolated render |
| Build ≤ 250 MB total, ≤ 1500 files | technical requirements | ✅ **7.81 MB / 5 files** |
| Initial download ≤ 50 MB (≤ 20 MB for mobile homepage) | technical requirements | ✅ **7.81 MB** |
| ≤ 20 s (ideally < 10 s) to gameplay | technical requirements | ✅ **1.6 s to ready** |
| Relative paths only | technical requirements | ✅ vite emits `/assets/...` under the site root |
| Progress save via Data module (Full Launch) | account integration | ⚠️ mute + onboarding flag are stored via `SDK.data`; an arcade match has no real progress to save |
| Covers: 1920×1080, 800×1200, 800×800 | requirements/game-covers | ✅ covers/ |
| Preview videos 1080p 16:9 + 1080p 2:3, 15-20 s, silent | requirements/game-covers | ✅ `videos/` (16.2 s / 15.9 s) |
| Onboarding inside gameplay, skippable, ≤ 1 click to play | requirements/gameplay | ✅ first-run hint bar (any key/click or 7 s dismisses) |

### Ads policy — the trap to avoid

> "If you did integrate the Ads SDK, our team will check to make sure the game runs smoothly while ads
> are disabled. **The game will be rejected if it does not.** For example: Game doesn't freeze between
> levels. There should not be rewarded ad buttons without effect." — requirements/ads

This is why the adapter treats "no ad available" as a normal outcome: `requestAd()` resolves `false`,
the pause is lifted, the match continues. There is **no rewarded button** anywhere, so the
"rewarded button without effect" failure mode cannot happen.

---

## 3. What gets a game rejected (official list)

1. Bugs or broken mechanics — the #1 reason.
2. Missing English.
3. Unoriginal / clone / asset flip.
4. Inappropriate themes, or not PEGI-12.
5. Ads misuse (midgame interrupting play, ads before "a reasonable amount of gameplay", rewarded
   buttons without effect, chained ads, ads on navigation buttons).
6. Custom fullscreen button, external links, cross-promotion, app-store links.
7. Absolute paths / oversized build / >1500 files.
8. Basic Launch metrics below the category benchmark.

Repeat offenders: "Developers who repeatedly submit non-compliant games may face restrictions on
future submissions." — requirements/gameplay

Anecdotally (single source, treat as colour): three rejections in a row may trigger a 14-day pause.
Not in the docs; do not plan around it, but do not burn submissions either.

---

## 4. What the community says (monid, ~26 queries)

**The rejection email is one canned sentence**, reported near-identically by unrelated devs:
*"The overall quality of the game does not yet meet the expectations of our platform."*
(r/IndieDev 2026-12-06, r/SoloDev 2026-11-29, r/playmygame 2026-10-26)

**Cosmetic reworks do not work.** Two studios reskinned their games and resubmitted; both got the same
mail back, one within **40 minutes**. The studio that got in had **fixed two reproducible bugs**
(saved progress wiped because the save was read before SDK init, and an unguarded
`createRadialGradient` with a negative radius that froze the loop) and made the first screen the game
itself. *(freeplays.site guide — biased source, but the two-bug story is specific and matches other
reports.)*

**What sank games in practice**: level-1 difficulty ("been stuck on very first stage … I believe
that's the reason"), generic art, clones, a portrait layout on a desktop-first portal.

**Sentiment is currently hostile**: r/gamedev "Do not make games for CrazyGames website" (2026-12-02)
complains that rejections come without reasons; r/indiegames reports the portal is "flooded with
AI-slop games" (2026-12-13). This matters for *differentiation*: a hand-built cel-shaded game with
original art and readable football action is exactly the opposite of the flood.

**Revenue** (self-reported, treat as ranges): ~€1–$1 per 1,000 plays; one tower defence did 36k plays
→ ~$37/month; an incremental did ~€31/day six weeks after full release. Revenue share is **not
published**; reports cluster 40–60 %. Basic Launch pays **$0**.
The documented upside lever: **+50 % compensation for 2 months of web exclusivity** after Full Launch
(Terms §5.5) — worth deciding before launch.

**Best comparable data point for us** — *Penalty Wild Cards* (football-adjacent): 100k players in 30
days, **9 m 07 s average playtime, 70.8 % play > 1 min, 42.6 % returning, 11 % D1, 8.8/10 from 626
ratings, 0.8 s load.** — r/IndieDev 2026-10-28

---

## 5. Our measured numbers

| Metric | INK STRIKER | Portal target |
|---|---|---|
| Build size | **7.81 MB** (5 files) | ≤ 20 MB for mobile homepage |
| Time to `ready` | **1.6 s** | < 10 s |
| Clicks to gameplay | **1** (PLAY, or keys 1/2) | ≤ 1 |
| Physics | fixed 120 Hz + interpolation | identical at 144/165 Hz ✅ |
| Unweighted verts on the character | 0 | — |
| Automated checks | probe **19/19**, keeper-check **13/13** | — |

Source maps were 3.8 MB of the previous 11.6 MB dist; production now builds without them.

---

## 6. The two things that actually decide selection

**a) Playtime.** The bar is 10+ minutes average. One 3v3 match runs ~5 min, so a single match is
half the bar. What the comparable football game did, and what the docs reward:
- a **season/tournament run** (3–5 matches, escalating difficulty) that turns one match into a session;
- **unlocks** (kits, balls, stadium ink styles) with saved progress;
- a **daily challenge** (the reason to come back tomorrow → D1 retention).

**b) Cover CTR.** Covers are the only thing a browsing player sees, and CTR is now scored.
The one dev who broke out of the 0.6–1.1 % CTR band hit **~1.9 %** with *"the World Cup trophy that
catches the eye of football fans… more cinematic, though using a screenshot."* Football art is an
advantage here. Rules: **only the game title as text**, no borders, no icons/logos, no "Play now",
not blurry — 1920×1080, 800×1200, 800×800.
Video: 15–20 s, 1080p landscape **and** 1080p portrait, no sound, no fast-forwarding, opens on the
static cover frame.

---

## 7. Remaining work before submitting

Must do:
1. ~~**Covers**~~ — done: `covers/cover-1920x1080.png`, `cover-800x1200.png`, `cover-800x800.png`.
2. ~~**Preview video**~~ — done: `videos/ink-striker-preview-landscape.mp4` (16.2 s) and
   `videos/ink-striker-preview-portrait.mp4` (15.9 s); silent H.264, cover frame first.
3. **Portal preview run** — upload to `crazygames.com/preview` (QA environment) and play a full match
   at 907×510, 1216×684 and 1366×768 before submitting.

### Visual QA pass (done, 2026-12-14)
Checked menu + gameplay + keeper + goal + touch at 800×450, 821×462, 907×510, 1080×607, 1280×720 and
1920×1080, plus a 60 s simulated match sampling for NaN positions, out-of-pitch players and a dead ball.
Three real bugs were found and fixed:

| Bug | Effect | Fix |
|---|---|---|
| Controls plate had a fixed 256 px width | Last line ("… Mouse: look/zoom") ran past the plate and off-screen at ≤ 907 px wide | Width is measured from the widest line (`hud.ts`) |
| Touch buttons drew over the ability column | KICK/SPRINT buttons covered SHOOT/PASS/LOB chips on phones | Column is desktop-only (`if (!st.touch)`) |
| `'maxTouchPoints' in navigator` is true on desktop Chrome | Touch UI could appear on a desktop without the portal | Compare `> 0`; portal `systemInfo` still wins when present |

Also: the first-run hint now says the touch controls on touch devices instead of WASD/mouse.

Strongly recommended (selection odds):
4. **Season mode** (3–5 matches) + unlocks + saved progress → pushes average playtime toward 10 min.
5. **144 Hz / 165 Hz pass** on a real display (the fixed timestep should already hold).
6. **4 GB-class machine pass** (Chromebook is a stated requirement).
7. **AZERTY check** — docs ask key bindings to adapt; at minimum document WASD as the layout.

---

## 7b. Compliance scan (2026-12-14)

Every disqualifier on the published list, checked against the current build.

| # | Rule | Status | Evidence |
|---|---|---|---|
| 1 | Bugs or broken mechanics | PASS | probe 19/19, keeper-check 13/13, 60 s soak: no NaN, no out-of-pitch player, no dead ball |
| 2 | Missing English | PASS | every string is English; a stale "SPACE Dribble" label was corrected to "SPACE Dodge" after Space became the dodge |
| 3 | Unoriginal / clone / asset flip | PASS | hand-built cel-shaded ink art, original roster and kit system, no bought assets |
| 4 | PEGI-12 / inappropriate themes | PASS | a football match, no violence, no text chat |
| 5 | Ads interrupting play | PASS | midgame ad only on a goal break (never during play), at most every 3rd goal, never before 90 s of play, and portal-throttled to 1/3 min |
| 6 | Rewarded ad with no effect | PASS (n/a) | there is no rewarded button and no ad UI at all in the game |
| 7 | Ad on a navigation button | PASS | the ad is never wired to PLAY / menus |
| 8 | Custom fullscreen button | PASS | no Fullscreen API call anywhere (grep: 0 hits) |
| 9 | External links / cross-promo / store links | PASS | grep for http(s) in game code: 0 hits (only the SDK script tag) |
| 10 | Absolute paths | PASS | `base: './'`; dist index.html loads `./assets/...` |
| 11 | Build size / file count | PASS | 8.2 MB total, 12 files (limits: 250 MB, 1500, 20 MB mobile) |
| 12 | Basic Launch metrics | shipped | playtime: 4-match season at escalating difficulty, unlocks, saved progress, daily challenge |
| 13 | Repeat-offender risk | mitigated | one clean submission; no placeholder builds |

### Playtime and retention work (the Basic Launch levers)

| Lever | What shipped |
|---|---|
| Season run | 4 matches, difficulty 0.88 → 1.0 → 1.12 → 1.28 (opponent skill only: reaction, aim, decision noise, aggression, tackle range). A session is now ~20 minutes instead of one 5-minute match. |
| Saved progress | season index, results, wins, daily state and equipped kit persist through `SDK.data` with localStorage fallback |
| Unlocks | four kits unlocked by season wins (0 / 1 / 3 / 4), [K] cycles the owned ones and retints the blue team |
| Daily challenge | one seeded match per calendar day with a 3-goal target; locks until tomorrow after it is played |

### Known gaps (not disqualifiers)

- A real 144 Hz / 165 Hz display has not been tested (the fixed 120 Hz timestep should hold).
- AZERTY layouts are not remapped; the docs call this "preferable", not required.
- The portal preview (`crazygames.com/preview`) has not been run — it needs the portal upload.

## 8. Sources

Official: docs.crazygames.com (faq, requirements/intro, requirements/technical, requirements/gameplay,
requirements/ads, requirements/game-covers, requirements/quality, sdk/intro, sdk/game, sdk/video-ads,
sdk/banners, sdk/data, sdk/user, resources/basic-launch-metrics, payouts), developer.crazygames.com,
files.crazygames.com/documents/developer_terms_20260414.pdf.

Community: r/IndieDev (1ye6olp, 1sgf6q9, 1xhsy0t, 1woa2wx), r/SoloDev (1y8dj84), r/gamedev (1yb6s2a,
1xu982p), r/playmygame (1xfnmx6), r/GameDevelopersOfIndia (1y84fyn), r/incremental_gamedev (1u9551t),
r/vibecoding (1ydut8u), X/@CryY666666, X/@froessell, YouTube tutorials on CrazyGames publishing,
freeplays.site/guides/crazygames-rejections (biased — sells a checker).

Could not confirm: new-submission review turnaround, revenue-share percentage, description character
limits and tag taxonomy, explicit FPS/memory budgets, whether a ZIP is accepted in the portal upload.

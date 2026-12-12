GATE: OPEN 16 (historical marketing-check run; three rounds used up)

## Driving UI revision, 2026-12-12

The previous palette and card arrangement were replaced after the user's
feedback. The current game interface uses a charcoal selection rail, a white
launch action, one red selection mark and a full-height gameplay image. The
floating preview index and repeated row arrows were removed. Loading and the
Han River HUD share this palette. Driving controls move into an F1 sheet;
health, ammunition, speed, road information and the map stay at the screen edges.

The design-taste-frontend skill informed image use, hierarchy, typography,
focus states and responsive behavior. Its promotional-page gate was not rearmed
after its three earlier rounds, and no GATE: PASS is claimed for this revision.
The historical findings/waivers below describe the earlier layout. They are
retained as an audit record rather than asserted against the new DOM.

Current verification: build and 23 unit tests passed, menu layout/keyboard/
storage tests passed at 1440/1024/768/390/320, and the actual game HUD was checked
at 1440/1024/390/320 for bounds and pairwise overlap. F1, Escape, the chase button,
wanted stars, on-foot ammunition and aim display passed. See
`guardrail-hud-check.json`, `map-menu-ui-check.json` and `../GUARDRAILS_UI.md`.

## Earlier marketing checker record

The design-taste-frontend marketing-page checker completed three rounds. Its
remaining findings concern the structure of a promotional landing page. This
deliverable is the user's requested in-game map picker: a preview and eight
interactive destinations share a screen. The checker is not reported as passing.
The separate application checks passed all eight real game starts/returns,
keyboard navigation, blocked storage, preview loading and responsive overflow.
The final UI is recorded in `map-menu-ui-check.json`; game entry checks are in
`map-menu-check.json`. Build and 20 game/route unit tests passed.

## Open checker findings

| # | Check | Target | Assessment for this game UI |
|---|---|---|---|
| 1 | cta | map-picker | The native launch link is present and was clicked successfully for all eight destinations. The checker does not identify its Korean accessible label as its configured marketing CTA. |
| 2 | hero-screen | keyboard skip link | A keyboard skip link is not a full-screen promotional hero. |
| 3 | hero-screen | menu header | The compact game header and map controls intentionally share the first screen. |
| 4 | section-height | footer | Attribution is a 48 px footer, not a separate 900 px marketing section. |
| 5 | section-air | header/layout | Game controls use compact spacing instead of 128–480 px gaps between marketing sections. |
| 6 | one-section | header title | The game name, map preview and map choices must be visible together. |
| 7 | one-heading | picker title | The preview's selected destination and the picker are separate app regions. |
| 8 | one-heading | preview title | Both app regions remain on the same screen. |
| 9 | container-edges | skip link | The off-screen-until-focused accessibility link has no marketing `.wrap`. |
| 10 | container-edges | header | The game header contains its brand and genre rather than a section wrapper. |
| 11 | container-edges | layout/footer | App grid and footer use equal outer margins, without the marketing kit's wrapper markup. |
| 12 | container-edges | picker title | The title aligns to the right app column. |
| 13 | container-edges | preview title | The title is inset inside its image overlay. |
| 14 | container-edges | preview index | The destination index is inset inside the preview. |
| 15 | container-edges | preview frame | The image occupies one side of the app's two-column layout. |
| 16 | container | page | The game launcher uses its own existing-stack layout instead of the marketing kit's `.wrap`. |

## Explicit waivers

- `cta`, skip link: an accessibility jump must not contain a second launch action.
- `copy-fact`, header wordmark: Seoul, the driving genre and the eight real
  destinations are already visible; the wordmark alone is not a separate hero.
- `map-link`, attribution: the actual OSM copyright destination is a data-credit
  link, not a directions search.
- `moment-none`, page: a promotional scroll sequence is outside the requested
  game menu and would obstruct choosing a destination.
- `text-only`, picker: these are the actual interactive map controls, paired with
  the preview and stacked below it on small screens.

## Retained warnings and scope

The checker warns about the existing wordmark's short title/category, marketing
CTA repetition, heading scale, mixed app label sizes, compact preview height,
the absence of a promotional moment, its expected skip-link markup, and header
content density. The actual first Tab stop is the working Korean skip link.
Desktop/tablet/phone layouts were inspected at 1440, 1024, 768, 390 and 320 px;
the application check reports zero horizontal overflow and map targets at least
44 px high. Footer and brand links have 44 px targets and focused map rows keep
their ring inside the scrolling list.

Kind: gaming. Palette: the existing dark blue/green HUD family with a pale green
primary action. Type: local Korean system fonts. Visual: each destination's own
in-game screenshot; no external stock images or invented world assets. Motion:
one entrance and small user-triggered hover feedback, with the entrance disabled
for reduced motion. Voice: short Korean game labels and actual place names.
There are no pricing, booking, sales forms or client-supplied assets to collect.
No production canonical domain was provided. The generic checker also reports
that some existing Three/Rapier source files exceed its source-reading limit;
the application test verifies those game resources are deferred at menu entry.

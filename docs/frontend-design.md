# Frontend design and refinement

Orderblock is an operational market terminal. Refinement follows the existing product; it does not introduce a replacement visual identity.

## Existing principles

- Keep market information prominent: full-universe breadth, ranked stocks, structural zones and session provenance.
- Preserve the compact trading density. The terminal's connected paths, bullish/bearish cards, glow effects and small chart annotations are intentional market visualizations, not generic page decoration.
- Use the current semantic palette: green and red for market direction, purple for workspace actions and focus, amber for attention. Light and dark surfaces use the existing CSS variables.
- Keep Inter Tight for interface text, Barlow Condensed for stock symbols and JetBrains Mono for financial figures. No new font, icon library or runtime dependency is needed.
- Reuse existing buttons, text buttons, form grids, dialogs, source SVG icons and page skeletons. Group settings and reports by task; do not wrap each control in another card.
- Preserve navigation, account roles, keyboard/touch flows, scanner calculations and data ownership. CSS refinement must not pause live charts or replace their controllers.

## December 2026 refinement

| Priority | Verified finding | Targeted correction |
| --- | --- | --- |
| High | Mobile journal filters squeezed date inputs into nearly icon-only controls. | Visible Period/From/To/Side/Search labels and a three-row mobile grid; unchanged field IDs and filter handlers. |
| High | White labels on the existing dark-theme purple action did not provide enough contrast for small text. | Use the existing dark foreground token on dark-theme primary buttons; retain the light-theme white label and existing purple palette. |
| Medium | Settings fields, provider disclosures and secondary actions varied in size and spacing. | Consistent field sizing, label rhythm, bounded narrow-screen layout and larger action targets; shared primitives retain ownership. |
| Medium | An empty feedback list rendered only a heading. | Explain where submitted reports and their status appear; populated reports, requests and role enforcement stay unchanged. |
| Low | Login repeated decorative arrow/tagline elements and pill borders already communicated by the headline and feature text. | Remove redundant decoration, keep the actual feature text and phone illustration, reduce card radius and reuse existing SVG theme icons. |
| Low | Some secondary text and inline controls were unnecessarily small. | Improve helper readability and action hit areas without enlarging stock-chart annotation geometry. |

Primary controls have targeted hover, focus, active and disabled feedback. Hover styling excludes disabled controls. Existing loading skeletons, reduced-motion handling, empty-state actions and chart themes remain in place.

## Verification and limits

Review uses an isolated server and account with genuine retained market candles. Production accounts, broker tokens and personal journals are excluded. Screenshots are inspected in light/dark themes at desktop and phone sizes; responsive controls are checked at 320, 360, 390, 768, 1024 and 1440 CSS pixels, plus short landscape. Tests cover journal filtering/saving, settings persistence, feedback submission, password reveal/error recovery, display-menu dismissal, keyboard focus and landscape tools. Primary-button contrast is measured from computed foreground/background colours.

The Impeccable detector is evidence, not an instruction to remove the incumbent brand. Its font, terminal glow, chart-gradient and skeleton-sheen flags require context: the current fonts are explicitly preserved, data visualization effects carry market meaning, and loading sheens indicate pending content. No claim of full WCAG conformance follows from this targeted pass. Edge emulation does not replace physical-device or screen-reader testing.

## Audit assessment

Scope-limited engineering assessment; scores are review guidance rather than certification. The interaction benchmark below measures a bounded phone workflow; it does not establish full-session market performance.

| Dimension | Before / 4 | After / 4 | Evidence or remaining limit |
| --- | --- | --- | --- |
| Accessibility | 2 | 3 | Primary actions now measure 6.77:1 dark / 5.54:1 light. Labels, keyboard focus, error recovery and target sizes checked. Full screen-reader review remains unverified. |
| Performance | 3 | 3 | Touch geometry is retained from the rendered observations. A bounded before/after input measurement is recorded below; live-feed and physical-device profiling remain outstanding. |
| Theming | 3 | 4 | Shared tokens retained; primary-action contrast corrected. Actual preview pixels checked through light/dark/light switches. |
| Responsive | 2 | 3 | Journal dates remain readable at six widths, with no page overflow; landscape controls verified. Physical Safari/Android testing remains outstanding. |
| Implementation integrity | 3 | 4 | Shared primitives refined in place; redundant login decoration removed; established typography and market visualization retained. |
| **Total** | **13/20** | **17/20** | Targeted refinement; no wholesale redesign. |

No blocking issue was observed in the exercised paths. The two high-priority findings were mobile journal usability and dark-theme primary-label contrast. Medium-priority findings covered form/action consistency and the empty feedback list; remaining changes were visual polish.

## Mobile arrival comparison

Same brand, content and authentication flow. The public arrival now shows the product overview; **Sign in** reveals the existing form. The original capture shows the previous always-visible login.

| Before | Refined |
| --- | --- |
| ![Previous mobile sign-in](screenshots/refinement-login-before.png) | ![Refined mobile sign-in](screenshots/refinement-login-after.png) |

## Workspace composition and touch refinement

The subsequent authorized layout pass preserves the product palette and chart view. Overview pages put scan, saved-view and alert controls under **Workspace tools**; Terminal retains its original control placement. Home uses divided utility sections, journal statistics share one grouped surface, Settings has section navigation and one aligned content column, and Feedback separates submission from report history. The public page opens with the product story and illustration. Header and footer **Sign in** actions reveal the existing form; **Back to overview** hides it and returns keyboard focus. OAuth failures reopen the form because the visitor already initiated authentication.

Classic's touch-action declaration previously allowed the browser to claim horizontal drags. It now reserves horizontal motion for inspection and permits vertical scrolling and pinch zoom. Classic chooses the closest painted thread at the finger's horizontal position, rather than the thread's final rank row; ladder taps still resolve their row. Modern uses the same projected, rounded observations as its price paths, preserving missing-candle gaps and observation endpoints. Pointer capture belongs to the chart surface, so a bubbled capture-loss event from a child cannot terminate the gesture. Touch pointer-out cannot dismiss a preview after release. Cancellation and a second finger clear inspection without opening a chart.

Modern retains projected points per draw and indexes stocks once per board revision. It no longer calls SVG geometry sampling thousands of times on pointer-down or performs a linear stock lookup for every highlighted node. Updating the selected symbol only reapplies emphasis when that symbol changes. Cache lifetime is one rendered flow/board revision; no provider or price result is cached by this change.

### Bounded interaction measurement

Headless Edge on the same machine, 390×844 CSS pixels, genuine retained candles for 218 stocks, three synthetic touch-start/cancel cycles on a warm local page. Both runs perform equivalent touch selection; browser frame gaps cover the short input sequence, not a sustained FPS claim. Geometry calls count only getPointAtLength in the touch handler.

| Measurement | Before | After |
| --- | --- | --- |
| Touch-start handler, three runs | 117.6 / 112.7 / 112.8 ms | 2.3 / 0.5 / 0.8 ms |
| SVG point sampling calls | 32,046 | 0 |
| Longest observed frame gap | 100 ms | 17.5 ms |

CPU time, process-family peak memory, cold network loading and live-market update bursts were not measured in this bounded interaction check. These figures are local observations, not performance guarantees.

Real browser touch input additionally verifies dragging and release-to-preview in both chart views, Modern cancellation, vertical-scroll delegation and cancellation for a second finger. Existing browser regressions check Day/hour/15-minute recovery, emphasis, chart palette pixels and retained controllers. Unit regressions cover price-path hit selection, missing intervals and endpoint boundaries. Physical iOS/Android and screen-reader testing remain unverified.

| Desktop settings | Mobile Classic line inspection |
| --- | --- |
| ![Settings with section navigation](screenshots/refinement-settings-dark.png) | ![Slide to inspect a stock in Classic](screenshots/refinement-classic-touch.png) |

## Expanded chart and login pass (4.4)

The public [reference site](https://order-block.com/) informed the market-to-stock-to-zone progression. Its commercial claims, videos, premium/subscription sections and testimonials were not copied. Orderblock keeps its existing palette, fonts, private-workspace model and overview-first sign-in. Three keyboard-accessible sample controls explain breadth, ranking and structural zones; the phone illustration can be scrubbed and is explicitly illustrative, not a live feed. The form keeps Google and user-ID access, with clearer unavailable/error states and password visibility reset on exit.

Home breadth previously anchored total labels to the curve height, allowing a total/share to collide with whole-percent level counts. The total labels now have a dedicated row. The plot and level positions still represent the same data; the title says **Market breadth**, because these are stock returns, not exchange order-book depth.

The shared inspection layer consumes projected samples from each renderer. It does not infer values from an SVG image. It supports x-based candle/equity inspection, two-dimensional breadth dots and y-based estimated profiles; tooltips use text content, viewport clamping and existing theme tokens. Frames are coalesced, cancelled on gesture termination and released with their pointer ownership. Native link dragging is prevented only during chart inspection. Horizontal touch intent retains native vertical scrolling and pinch zoom; keyboard arrows inspect compact charts. Tap/click still opens stock details after a short interaction; a completed scrub suppresses that navigation.

Covered renderers include Home depth-shaped breadth, Home mini candles and prices, the market-overview dot canvas, watchlist/board/detail sparklines, journal equity/drawdown, Modern flow/pulse/mini candles, Classic flow/mini candles/estimated profiles, awaiting-zone price charts, and the public illustration. Detailed and popup candle charts keep the chart library's pan/zoom and gain immediate touch candle readouts. Classical desktop hit testing now follows projected threads at the pointer's x position; it no longer resolves a historical line using its final rank row. Estimated profiles remain labelled as estimates.

Theme investigation found a timing mismatch: backgrounds could ease for 180 ms while canvas pixels switched palettes immediately. Chart surfaces now change in the same paint, while chrome retains short transitions. The older screenshot's opaque white connector band was not reproduced on the retained session in the current build; repeated dark/light/dark inspection with normal motion found no opaque white pixels in the dark Classic connector canvas. This check supplements, rather than replaces, the existing preview-pixel and retained-controller regression.

Validation includes real browser touch and desktop mouse input on the expanded surfaces, label collision checks at phone/desktop widths, cancellation, native-drag prevention, keyboard sample/inspection controls, and both themes. The market-overview canvas is intentionally hidden by the established phone layout; its inspection is verified when visible on desktop. Physical-device and assistive-technology testing remain outstanding. Run the optional browser checks with the existing Playwright environment:

- node scripts/verify-chart-inspection-browser.mjs
- node scripts/verify-login-browser.mjs
- node scripts/verify-terminal-browser.mjs

![Home breadth totals in a separate readable row](screenshots/refinement-breadth-dark.png)

### Classic full-chart hover (4.4.1)

Compact Classic cards keep their original full candle-chart hover preview. Profile and compact-candle inspection values render within that card rather than replacing it with a floating text-only readout. Native popup candle readouts also stay in their chart card. The chart controller removes its listeners and readout with its own lifecycle; individual stock-detail controls are unchanged.

## Public arrival and Terminal Focus (4.5.0)

This later pass rebuilds the public arrival while inheriting the established palette, typography and terminal identity. The sequence explains the whole eligible universe, directional context, structural inspection and a private trading record. The illustrated phone is fully themed in light and dark; its figures, sample rankings and journal are explicitly illustrative. Google and administrator-issued user-ID access stay behind an explicit **Sign in** action. The initiated OAuth-error recovery remains available.

The product preview uses genuine captured Classic/Modern sessions, with separate phone, short-landscape and desktop sources in both themes. Full image proportions preserve the chart context; activating a preview opens the displayed source at full size. The [public page](../public/login.html), [auth styles](../public/assets/auth.css) and [login controller](../public/assets/login.js) own these behaviors. [PRODUCT.md](../PRODUCT.md) records product truth and [DESIGN.md](../DESIGN.md) records the inherited system.

Terminal Focus removes outer app chrome and keeps one Classic/Modern switch, with Escape and browser Back returning to the workspace. Modern retains **all** of its content: graph, rankings, setups, breadth/sector context and mobile tabs. Individual stock details keep their existing controls. Compact terminal headers measure approximately 102 CSS pixels in portrait and 92 in short landscape in the reviewed layouts; secondary session, workspace, search and activity actions move into **Tools**. The [Focus controller](../public/assets/terminal-focus.js), [Focus styles](../public/assets/focus-layout.css) and [workspace layout](../public/assets/workspace-layout.js) own this behavior. These changes do not alter backend data, ranking or authentication semantics. The Classic full-chart hover restoration in 4.4.1 remains in place.

### Review disposition and verification limits

The visual review disposition is **SHIP for landing, authentication and product previews**. This scope does not certify the rest of the application. A skip-link screenshot artifact was resolved: the link stays hidden in the default state and becomes visible on keyboard focus.

Browser evidence checks small-phone, phone, short-landscape and desktop layouts in light/dark themes for overflow, phone palettes, sign-in intent and complete viewport-specific preview sources. Login checks exercise form reveal, keyboard interaction and authentication states; Focus checks exercise Escape/browser Back and retention of the full Modern content. The source suite contains 177 tests. Final release checks are reported separately; this record does not claim deployment. Physical-device and screen-reader validation remain unverified, and no full WCAG conformance or live-market performance claim follows from this review.

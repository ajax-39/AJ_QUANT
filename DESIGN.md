---
name: Orderblock
description: Full-universe market context with a private trading workspace.
---

# Design System: Orderblock

## Overview

The existing market terminal supplies the visual identity: compact market information, directional green/red, precise financial figures and an adaptable light/dark workspace. The public overview explains the path from market participation to stock structure to a personal trading record. The authenticated workspace prioritizes inspection and control.

This records the incumbent system and the rebuilt public arrival. Owning styles and controllers remain the source of truth for exact values; this guide does not introduce a replacement visual world.

## Colors

Green and red communicate bullish/bearish direction. Purple remains the workspace action/focus accent and amber signals attention. Neutral surfaces and borders establish hierarchy without competing with the charts. The public page uses green for its primary sign-in action.

Use the paired light/dark properties in [style.css](public/assets/style.css) and [auth.css](public/assets/auth.css). The illustrated phone has its own complete theme palette, including its screen, panels, figures, edges and shadows; changing only the surrounding page is insufficient. Retain labels and signs alongside directional color.

## Typography

[fonts.css](public/assets/fonts.css) owns the locally served typefaces: Inter Tight for interface text, JetBrains Mono for financial figures and Barlow Condensed for terminal stock symbols. The landing headline uses a compact, tightly spaced display hierarchy; operational charts retain their smaller, information-dense annotations.

Use existing typography roles from the relevant surface rather than imposing landing-page scale on charts or shrinking form labels to fit a narrow viewport.

## Layout

The public page moves through overview, captured product previews, workflow, illustrative journal and data questions. Desktop pairs the headline and sample explanation with a three-dimensional phone. Phones stack the copy, illustration and sample. Sections use shared alignment and dividers rather than a card for every paragraph. [auth.css](public/assets/auth.css) owns its responsive containers and breakpoints.

Classic/Modern previews use phone, short-landscape or desktop captures in the current theme. Preserve the full source aspect ratio and open the currently displayed image at full size. Images are captured evidence, distinct from the illustrative phone and sample journal.

The operational terminal keeps compact controls: approximately 102 CSS pixels of header in portrait and 92 in short landscape in the reviewed layouts. Secondary session, workspace, search and activity actions remain under **Tools**. [workspace-layout.js](public/assets/workspace-layout.js), [landscape.css](public/assets/landscape.css) and [focus-layout.css](public/assets/focus-layout.css) own that arrangement.

## Elevation & Depth

Borders and tonal surfaces separate operational controls. Restrained shadows lift menus and the Focus switch. The public phone deliberately uses perspective, an offset side and a soft shadow to show a dimensional device; its chart and interaction remain explicitly illustrative. Existing terminal glows and gradients belong to market visualization, not general page decoration.

Keep motion subordinate to reading and inspection. Existing reduced-motion rules in the owning styles remain required.

## Shapes

Buttons and form fields use compact rounded corners, while preview frames and the sign-in panel use slightly larger radii. The phone silhouette is a distinct device shape. Reuse the surface's existing radius and border rules; avoid turning every utility into a pill or adding ornamental wrappers.

## Components

- **Public arrival:** [login.html](public/login.html), [auth.css](public/assets/auth.css) and [login.js](public/assets/login.js) own the page. Sign-in is hidden until an explicit sign-in action; a returning OAuth error reopens the initiated flow. Closing the form returns to the overview and resets password visibility. Keep Google readiness, errors, field labels and focus feedback visible where relevant.
- **Sample and captures:** Keyboard-operable tabs explain the sample and select Classic/Modern captures. Mark invented figures and journal trades as illustrative; mark captured sessions as historical. Keep previews uncropped, responsive and linked to their displayed full-size source.
- **Focus:** [terminal-focus.js](public/assets/terminal-focus.js) owns entry, layout switching and exit. Focus hides outer workspace chrome and provides one Classic/Modern switch. Escape or browser Back exits. Modern retains its graph, rankings, setups, breadth/sector context and mobile tabs. Focus must not become a graph-only view. Individual stock details retain existing controls.
- **Chart inspection:** [chart-inspection.css](public/assets/chart-inspection.css) and the chart renderers own inspection feedback. Classic keeps the full hover candle chart, with supporting profile/candle values inside the card. Preserve touch inspection, vertical scrolling, pinch zoom and existing native chart controls.
- **Controls and states:** Use semantic buttons, labelled fields and visible focus. Respect disabled/loading/error states and keyboard tab order. The skip link stays hidden until focused; screenshots must not mistake automation-induced focus for the default page state.

## Do's and Don'ts

### Do:

- **Do** preserve the established fonts, semantic direction colors and chart identity in both themes.
- **Do** keep session provenance, coverage, estimates and illustrative labels legible.
- **Do** keep terminal content and secondary actions available as controls move between layouts.
- **Do** verify rendered phone, landscape and desktop layouts as well as source behavior.

### Don't:

- **Don't** crop captured charts to fill a decorative frame or replace real captures with invented market evidence.
- **Don't** reveal sign-in by default, reduce Modern Focus to its graph or remove stock-detail controls.
- **Don't** introduce subscription, course, community, depth or profitability claims.
- **Don't** infer full accessibility certification or physical-device support from emulated browser review; see [verification limits](docs/frontend-design.md).

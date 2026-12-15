# Defense Map Visual & Geometry Specification (`docs/ui/map-spec.md`)

The Swiss cheese defense map is hand-built in SVG using **only `d3-scale`** (`scaleBand`, `scaleLinear`) and **`@atlaskit/tokens`** semantic tokens (zero chart libraries, zero hard-coded colours).

## Data-to-Geometry Rules

1. **Horizontal Axis — Defense Slices (left to right):**
   - One vertical column per active layer in `slices` order (`design_review`, `tests`, `ci`, `ai_review`, `human_review`, `qa`, `staging`, `monitoring`), ending at **Users** (`isUsersSlice: true`).
   - Column x-positions computed via `scaleBand<string>()` over `slices.map(s => s.layerId)`.
   - Each slice header displays the layer name and total stops count (`stoppedCount`).

2. **Vertical Axis — Fault Vector Lanes (top to bottom):**
   - One horizontal lane per active fault vector in `lanes` order.
   - Lane y-positions computed via `scaleBand<string>()` over `lanes.map(l => l.faultVectorId)`.
   - Selecting a lane focuses the map on that fault vector and displays its plain count summary (`lane.summaryText`), e.g., *"Retry & idempotency, last 90 days: 4 of 4 passed design review, tests, CI checks, AI review. Only human review stopped them."*

3. **Cells & Measured Holes:**
   - Each `(slice, lane)` intersection is an interactive SVG `<g role="button" tabindex="0">`.
   - Solid defense backdrop uses neutral surface/border tokens (`color.background.neutral`, `color.border`).
   - **When `cell.sized === true` and `cell.holeShare !== null`:**
     - Draw an inner hole rectangle whose height equals `holeHeightScale(cell.holeShare)` where domain is `[0, 1]` and range is `[0, laneHeight - 16]`.
     - `holeShare === 0` draws a solid slice (no hole).
     - `holeShare === 1` opens the full lane height (adjacent `holeShare === 1` cells visually form an open **tunnel**).
   - **When `cell.sized === false` and `cell.reached > 0`:**
     - Fill the cell with an SVG diagonal hatch `<pattern id="cc-hatch">` using `color.border` and show the label `"too few to size"`.
   - **When `cell.reached === 0`:**
     - Subtle neutral empty cell with dash `—`.

4. **Beams (Flow Between Consecutive Slices):**
   - For each `beam` in `beams` with `beam.count > 0`, draw a horizontal connector path between `(fromLayerId, faultVectorId)` and `(toLayerId, faultVectorId)`.
   - Beam stroke width computed via `scaleLinear()` mapping `[1, maxBeamCount]` → `[2, Math.min(18, laneHeight * 0.45)]`.
   - Uses semantic border/accent token (`color.border.bold` or `color.chart.brand` when focused) — never gradients or glows.

5. **Evidence Marks (Drawn Separately from Holes):**
   - Holes represent historical recorded close calls and never shrink on patching/drills.
   - **Patched** (`cell.patchedCount > 0`): crisp diagonal corner patch mark in top-right of the cell using `color.border.accent.blue`.
   - **Demonstrated** (`cell.demonstratedCount > 0`): small circular badge (`D`) beside the patch using `color.background.success.bold` / `color.text.inverse`.
   - **Observed** (`cell.observedCount > 0`): small marker (`O`) beside the patch.

6. **Per-Cell Protection Status Marker:**
   - Top-left semantic status dot on cells with safeguards:
     - `protection_lost`: `color.icon.danger`
     - `needs_recheck`: `color.icon.warning`
     - `inconclusive`: `color.icon.discovery`
     - `protected`: `color.icon.success`
     - `unverified`: `color.icon.subtle`

7. **Interaction, Table View, Narrow Compact List & Keyboard Order:**
   - **Selection & Hover/Focus:** Updates a plain-language selected-cell summary with exact wording (`"4 slipped through (0 caught of 4 reaching Tests)"`, protection status, evidence counts) and a direct **View selected details** jump button. Never requires hover alone or tiny `D`/`O` marks alone to learn a result.
   - **Click / Enter / Space:** Opens the `"Would we catch it today?"` cell drill-down panel via `getCell` (or static isolated sample fixture in example mode, with inert `Example item` references).
   - **Tab Order:** Filter bar (**Filter by risk**, **Trace one close call**) → View toggle (**Map** / **Table view** / **Protection effectiveness**) → Risk filter buttons → Cells in reading order (row by row, left to right across slices) → Selected-cell summary & drill-down. Closing drill-down restores focus to the triggering cell.
   - **Synchronized Views:** **Map** and **Table view** share risk filter, traced close call, and accessible cell labels verbatim.
   - **Narrow Layout (`<= 600 px`):** Defaults to a readable vertical **Compact view by risk** list showing counts per check with zero horizontal overflow, while keeping **Show full diagram** selectable on demand.
   - **Reduced Motion:** All focus/hover transitions <= 120 ms, disabled under `@media (prefers-reduced-motion: reduce)`.

The SVG uses a viewBox to fit the full sequence at desktop width, and narrow layouts lead with the vertical compact list by risk while keeping the full diagram opt-in inside a named scrolling region. Each cell has an accessible description with its counts and evidence. The table offers the same drill-down.

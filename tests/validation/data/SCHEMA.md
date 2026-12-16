# Validation Benchmark Dataset Schema (`benchmarks.json`)

Each entry in `tests/validation/data/benchmarks.json` follows this schema. Rows with `provenance.verified_by_human: false` are automatically reported as `SKIPPED-UNVERIFIED` by `phase6-literature-benchmarks.test.mjs` and `phase7-classifier-metrics.test.mjs` until a human reviewer verifies the cited source location and flips `verified_by_human` to `true`.

## Field Definitions

- `id` (`string`): Stable identifier (e.g., `CA04-MOON-CANONICAL`, `LS12-GRAVITY-MERGER`).
- `category` (`"scaling" | "outcome" | "scenario" | "orbital" | "hydro"`): Benchmark group.
- `source` (`object`):
  - `key`: Citation key from Part A (e.g., `[LS12]`, `[CA04]`, `[CS12]`, `[KG10]`, `[BA99]`).
  - `authors`, `year`, `venue`, `table_figure`, `url`, `retrieved`.
- `target` (`object`):
  - `mass` (`number`, kg), `radius` (`number`, m), `composition` (`"iron"|"rocky"|"icy"|"gas"`), `spin` (`number | null`), `tilt` (`number | null`).
- `impactor` (`object`):
  - `mass` (`number`, kg), `radius` (`number`, m), `composition` (`"iron"|"rocky"|"icy"|"gas"`).
- `impact` (`object`):
  - `velocity_m_s` (`number | null`), `v_over_vesc` (`number | null`), `angle_deg` (`number | null`), `b` (`number | null`).
- `expected` (`object`):
  - `outcome_id` (`string | null`, CollisionLab outcome id or qualitative class set `allowed_outcomes`).
  - `largest_remnant_mass_fraction` (`number | null`, $M_{\text{lr}}/M_{\text{tot}}$).
  - `disk_mass_fraction` (`number | null`, $M_{\text{disk}}/M_{\text{tot}}$).
  - `tolerance` (`object | null`, e.g., `{ remnant_abs: 0.12, disk_abs: 0.03 }`).
  - `tolerance_basis` (`string`).
- `provenance` (`object`):
  - `status_code`: `"CONFIRMED-2SRC" | "CONFIRMED-1SRC-FULLTEXT" | "ABSTRACT-ONLY" | "CONFLICT" | "NOT-FOUND"`.
  - `entered_by` (`string`), `verified_by_human` (`boolean`, default `false`), `date` (`string`).
- `confidence` (`"high" | "medium" | "low"`): Confidence in suitability for CollisionLab's gravity-regime model.
- `notes` (`string`): Scope caveats, exact unit conversions, and `[verify: ...]` tags for any `null` fields.

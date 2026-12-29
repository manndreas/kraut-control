# Active Implementation Plans

Temporary home for active multi-slice implementation plans.

## Conventions

- Create a plan here (`YYYY-MM-DD_<TOPIC>.md`) for complex multi-slice features
  or refactors — **mandatory** before implementing `P0` safety subsystems (such
  as shared master-pump irrigation, active CO₂ dosing, or peristaltic nutrient
  dosing).
- Place temporary supporting assets (mockups, interactive prototypes) in a
  kebab-case subfolder alongside the plan (`<topic>/`).
- Compact single-slice work can be implemented directly from
  [IDEAS.md](../IDEAS.md) or [TECHNICAL_DEBT.md](../TECHNICAL_DEBT.md) without a
  plan file.
- **When a plan is finished:**
  1. Record user-visible changes in [CHANGELOG.md](../../../CHANGELOG.md) and
     update affected user docs under `docs/`.
  2. Capture any lasting architectural decisions in [ADRS.md](../ADRS.md).
  3. Move completed backlog items to [archive/](../archive/README.md) and
     **delete the finished plan file and any companion asset subfolder** (git
     history preserves the full record).

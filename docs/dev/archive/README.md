# Developer Documentation Archive

Completed plans, implemented feature ideas, and past Q&A design sessions are
kept here so active developer documentation under [docs/dev/](../DEVELOPER.md)
stays concise and focused.

## Naming convention

- Completed plans live in `plans/`, Q&A logs in `qa/`.
- Files are named `YYYY-MM-DD_<TOPIC>.md`. The date is the release date (see
  [CHANGELOG.md](../../../CHANGELOG.md)) in which a plan shipped, or the start
  date of a Q&A round, so a directory listing sorts chronologically.
- Q&A action plans are named after their round (`QA_ROUND<n>_ACTION_PLAN`).
- Living, growing files such as [IDEAS_ARCHIVE.md](./IDEAS_ARCHIVE.md) carry no
  date.

## Contents

| Artifact | Scope / Release | Description |
| --- | --- | --- |
| [plans/2026-12-18_DEEP_REVIEW_ACTION_PLAN.md](./plans/2026-12-18_DEEP_REVIEW_ACTION_PLAN.md) | `v0.12.0` | Full code, safety, security, and quality review (`R1`–`R16`, all slices completed; remaining architectural findings continue in [TECHNICAL_DEBT.md](../plans/TECHNICAL_DEBT.md)) |
| [plans/2026-12-18_DASHBOARD_UX_V2_PLAN.md](./plans/2026-12-18_DASHBOARD_UX_V2_PLAN.md) | `v0.12.0` | Dashboard UX & card architecture v2 (Steps 1–8: consistency pass, Cockpit guardrails, Field Guide lazy tabs, 4 new domain cards) |
| [plans/2026-12-18_WISHLIST_ACTION_PLAN.md](./plans/2026-12-18_WISHLIST_ACTION_PLAN.md) | `v0.12.0` (overhaul) | UX Overhaul Wishlist action plan (`P1a`–`P8`) and structural refactoring pass (`R1`–`R5`) |
| [IDEAS_ARCHIVE.md](./IDEAS_ARCHIVE.md) | `v0.8.0`–`v0.10.0` | All `14` implemented feature ideas (`#1`, `#4`, `#6`, `#9–#19`) moved out of [IDEAS.md](../IDEAS.md) |
| [2026-12-14_QA_ROUND3.md](./qa/2026-12-14_QA_ROUND3.md) | `v0.11.0` | Design & architecture Q&A Round 3 (Questions `#1–#38`) |
| [QA_ROUNDS_1_2.md](./qa/2026-12-10_QA_ROUNDS_1_2.md) | `v0.9.0`–`v0.10.0` | Design & architecture Q&A Rounds 1 & 2 (Questions `#1–#26`) |
| [plans/2026-12-15_QA_ROUND3_ACTION_PLAN.md](./plans/2026-12-15_QA_ROUND3_ACTION_PLAN.md) | `v0.11.0` | Action plan from Q&A Round 3 (`AP 1–AP 11` shipped in `v0.11.0`) |
| [plans/2026-12-12_QA_ROUND2_ACTION_PLAN.md](./plans/2026-12-12_QA_ROUND2_ACTION_PLAN.md) | `v0.10.0` | Prioritized action plan from Q&A Round 2 (`12` ideas shipped in `v0.10.0`; remaining `6` consolidated back into [IDEAS.md](../IDEAS.md)) |
| [plans/2026-12-11_QA_ROUND1_ACTION_PLAN.md](./plans/2026-12-11_QA_ROUND1_ACTION_PLAN.md) | `v0.9.0` | Action plan from Q&A Round 1 (Waves 1–3 shipped in `v0.9.0`) |
| [plans/2026-12-10_RUN_LIFECYCLE_AND_EXPORT_PLAN.md](./plans/2026-12-10_RUN_LIFECYCLE_AND_EXPORT_PLAN.md) | `v0.8.0` | Grow run lifecycle, multi-run history, and `JSON`/`Markdown`/`CSV` export plan |
| [plans/2026-12-10_DOGFOOD_UX_REFINEMENT_PLAN.md](./plans/2026-12-10_DOGFOOD_UX_REFINEMENT_PLAN.md) | `v0.6.0` | First-run dogfooding UX, override tracking, Lung-Room standby, and dashboard refinements |

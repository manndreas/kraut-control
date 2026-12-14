# Contributing

Thanks for helping improve **KrautControl**!

## Before You Start

- For larger changes, open an issue first so we can agree on the approach.
- Read [docs/dev/DEVELOPER.md](./docs/dev/DEVELOPER.md) for module boundaries
  and safety invariants, and
  [docs/dev/plans/MASTER_PLAN.md](./docs/dev/plans/MASTER_PLAN.md) for the
  product architecture, UX rules, and roadmap.
- [AGENTS.md](./AGENTS.md) holds the actionable rules for humans and AI agents
  alike — especially the **Invariants** and the
  [Change Checklist](./AGENTS.md#change-checklist) of files that must move
  together with your change.

## Development Setup

KrautControl targets Python `3.14` and Home Assistant `2026.11.0`:

```bash
python3.14 -m venv .venv
source .venv/bin/activate
pip install -r requirements-test.txt
```

Run `make check` (or the individual commands in
[AGENTS.md → Setup & Quick Check](./AGENTS.md#setup--quick-check)) before
opening a pull request. CI runs the same checks plus **Hassfest**,
**Marketplace validation**, and a final **CI Gate** on every pull request and
every push to `main`.

## Pull Request Expectations

- **Never push directly to `main`.** Work on a dedicated topic branch based on
  the latest `main`, open a pull request, wait for `CI Gate` to turn green, and
  squash-merge (deleting the branch afterward).
- **One topic per pull request**, based on the latest `main`.
- **Conventional Commits** for commit messages, for example
  `feat(irrigation): add pulse cooldown` or `fix(engine): clamp leaf offset`.
- **Tests:** Add focused tests for new behavior or fixes. The coverage gate is
  `>= 98%` statement and branch coverage.
- **Snapshots:** If dashboard or flow snapshots change, update them with
  `pytest --snapshot-update` and review the diff line by line.
- **Changelog:** Add a user-facing entry under `## [Unreleased]` in
  [CHANGELOG.md](./CHANGELOG.md) (`Added` / `Changed` / `Fixed`).
- **Docs:** Update the affected user docs in `docs/` and the README.
- **Translations:** Every new native HA UI string goes into `strings.json`,
  `translations/en.json` (identical to `strings.json`), and
  `translations/de.json` (`test_strings.py` enforces exact key and placeholder
  parity). Runtime Activity Log, dashboard, Setup Advisor, and Field Guide
  strings live in `locale/{en,de}.json` and `locale/field_guide/{en,de}.json`
  (`test_i18n.py` / `test_field_guide.py`).
- **Releases** are handled by the maintainer: the version lives only in
  `manifest.json` (single source of truth) and is bumped together with
  `CHANGELOG.md`.

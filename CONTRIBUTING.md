# Contributing

Thanks for helping improve **KrautControl**!

## Before You Start

- For larger changes, open an issue first so we can agree on the approach.
- Read [docs/dev/DEVELOPER.md](./docs/dev/DEVELOPER.md) for module boundaries
  and tooling, and [docs/dev/ADRS.md](./docs/dev/ADRS.md) for the core
  architectural decisions behind KrautControl.
- [AGENTS.md](./AGENTS.md) holds the actionable rules for humans and AI agents
  alike — especially the [Invariants](./AGENTS.md#invariants) and the
  [Change Checklist](./AGENTS.md#change-checklist) of files that must move
  together with your change.

## Development Setup

KrautControl targets Python `>= 3.14.2`, Home Assistant `2026.12.3`
(lockfile-pinned in `uv.lock` via `pyproject.toml` `[dependency-groups]`), and
Node.js `>= 22.18.0` (`package.json` `engines`; CI runs Node.js `26`):

```bash
uv sync --frozen --group dev
npm ci                             # Frontend TypeScript + Lit toolchain & Vitest
source .venv/bin/activate          # Windows: .venv\Scripts\Activate.ps1

# Optional one-time browser binary for `make test-browser` / `make check-full`:
./node_modules/.bin/playwright install --only-shell chromium
```

### Local Workflows

The root [Makefile](./Makefile) wraps the full CI mirror and daily helper
workflows (individual commands are also summarized in
[AGENTS.md → Setup & Quick Check](./AGENTS.md#setup--quick-check)):

- **`make sync`:** Auto-format Python and TypeScript (`format`) first, then
  regenerate all derived artifacts (`ws-types`, `export-schema`, `i18n-sync`,
  `svg-gen`, `frontend-build`) after changing `frontend/src/`,
  `custom_components/kraut_control/frontend/schemas/`,
  `custom_components/kraut_control/runs/export_schema.py`,
  `custom_components/kraut_control/strings.json`,
  `custom_components/kraut_control/locale/*.json`, or
  `custom_components/kraut_control/locale/field_guide/*.json`. (`format` runs
  before codegen and `frontend-build` so Biome import sorting never
  invalidates the built bundle.)
- **`make check` / `make check-ai`:** Run the parallel local CI mirror (`lint`,
  `hygiene`, `mypy`, `export-schema-check`, `i18n-check`, `simulate` in
  parallel with `js-check` and `docs-lint`, followed by `test`). `make check-ai`
  runs with compact, low-noise output (`QUIET=1`).
- **`make check-changed`:** Run only checks affected by branch and working-tree
  changes (`tools/check_changed.py`).
- **`make check-full`:** Run `make check` plus real-Chromium Vitest Browser
  Mode tests (`make test-browser`; requires the one-time Playwright Chromium
  install above).
- **`make pre-push` / `make install-hooks`:** Fast 2–3 s sanity gate (Ruff,
  hygiene, export schema, i18n, `ws-types`, guide SVGs, Biome, and frontend
  bundle check). Run `make install-hooks` once to wire it into
  `.git/hooks/pre-push`.
- **`make ship`:** Validate, push, open a pull request, and arm GitHub
  auto-merge in one step (`tools/ship_pr.py`).

Or run individual targets directly:

```bash
make lint hygiene mypy export-schema-check i18n-check ws-types-check svg-check
make js-check docs-lint simulate test test-browser
```

CI (`.github/workflows/ci.yml`) runs path-filtered jobs covering the same checks
(repository hygiene, Ruff, strict `mypy`, 24h climate simulator smoke check,
`pytest` with the coverage gate, `Frontend JS` & Markdownlint,
`Frontend Browser (Chromium)`, **Hassfest**, and — on public repositories —
**Marketplace Validation**), gathered in **CI Gate** on every pull request and
every push to `main`. **CodeQL** runs in a separate workflow
(`.github/workflows/codeql.yml`) on pull requests, pushes to `main`, and a
weekly schedule.

### Running the Tests on Windows

The Home Assistant test harness assumes a POSIX host. The test suite handles
both Windows incompatibilities automatically without modifying your virtual
environment:

- Home Assistant imports the POSIX-only modules `fcntl` and `resource` during
  startup. `tests/components/kraut_control/_windows_shims.py` (loaded early via
  `pyproject.toml`) registers minimal in-memory shims on `win32` before
  `pytest-homeassistant` imports Home Assistant.
- `pytest-socket` blocks `socket.socketpair()` on Windows because it is
  implemented through a real loopback connection.
  `tests/components/kraut_control/conftest.py` contains a narrow workaround
  that only re-enables `socketpair` and still blocks outbound sockets, so do
  not widen it.

## Deploying to a Home Assistant Instance

To test local changes directly on a Home Assistant instance — or switch back to
the latest official GitHub Release — copy [`.env.example`](./.env.example) to
`.env` (gitignored; restrict permissions with `chmod 600 .env`) and fill in your
SSH and optional Home Assistant REST API credentials (or reuse a shared file via
`--env-file /path/to/.env`):

```bash
make deploy-check                                       # read-only preflight + file diff
make deploy                                             # install/update local tree + HA restart
make deploy DEPLOY_ARGS="--build --blueprints --yes"    # pass extra CLI flags via DEPLOY_ARGS
make deploy-official                                    # restore latest official GitHub Release
python -m tools.deploy_ha --release v0.14.0 --apply --restart
python -m tools.deploy_ha --rollback tmp/ha-backups/<file>.tar.gz --apply --restart
```

- **Dry run by default:** `python -m tools.deploy_ha` never writes without
  `--apply`.
- **Safe transfer:** Uploads a clean `.tar.gz` (excluding
  `__pycache__`/`.DS_Store`), verifies file count and `manifest.json` SHA-256
  in a same-filesystem staging directory outside `custom_components/`, backs up
  existing installs to `tmp/ha-backups/`, and performs an atomic swap. Pass
  `--blueprints` to sync automation blueprints as well.
- **Offline & local fallback:** Pass `--offline` for local packaging and
  validation without contacting SSH or the HA API,
  `--release --release-source git` to extract an official `vX.Y.Z` tag via
  `git archive` without touching your working tree, or
  `--transport local --config-dir /path/to/config` for mounted Samba/Docker
  directories.

## Pull Request Expectations

- **Never push directly to `main`.** Work on a dedicated topic branch based on
  the latest `main` (e.g. `feat/<topic>`, `fix/<topic>`, `docs/<topic>`,
  `chore/<topic>`), open a pull request (or run `make ship`), wait for
  `CI Gate` to turn green, and squash-merge (deleting the branch afterward).
- **One topic per pull request.**
- **Conventional Commits** for commit messages, for example
  `feat(irrigation): add pulse cooldown` or `fix(engine): clamp leaf offset`.
- **Local check:** Run `make sync` if you touched frontend sources, schemas, or
  translations, then run `make check` (or `make check-full` when UI/browser
  layout changed) before opening a pull request.
- **Tests:** Add focused tests for new behavior or fixes. Python requires
  `>= 98%` statement and branch coverage (`pyproject.toml`), and the frontend
  TypeScript suite enforces `>= 98%` aggregate V8 coverage plus per-file floors
  (`vitest.config.ts`).
- **Snapshots:** If entity, diagnostics, dashboard, or export-schema snapshots
  change, update them with `pytest --snapshot-update` and review the diff line
  by line.
- **Changelog:** Add a user-facing entry under `## [Unreleased]` in
  [CHANGELOG.md](./CHANGELOG.md) (`Added` / `Changed` / `Fixed`).
- **Docs:** Update the affected user docs in `docs/` (and `docs/dev/` for
  architectural or tooling changes) and [README.md](./README.md).
- **Translations:** For native HA UI strings, edit
  `custom_components/kraut_control/strings.json` and
  `custom_components/kraut_control/translations/de.json` — do **not** hand-edit
  `translations/en.json` — then run `make i18n-sync` to regenerate
  `translations/en.json` from `strings.json` and validate exact key/placeholder
  parity, Hassfest rules, and terminology (`make i18n-check` and
  `test_strings.py`). Runtime Logbook, Activity Log, dashboard/card, Setup
  Advisor, and Field Guide strings live in
  `custom_components/kraut_control/locale/{en,de}.json` and
  `custom_components/kraut_control/locale/field_guide/{en,de}.json`
  (`test_i18n.py` / `test_field_guide.py`); run `make i18n-sync` (which also
  regenerates `frontend/src/generated/i18n/*.ts`) followed by
  `make frontend-build` — or run `make sync` to do both in one step.
- **Releases** are handled by the maintainer: the version lives only in
  `custom_components/kraut_control/manifest.json` (single source of truth) and
  is bumped together with `CHANGELOG.md`.

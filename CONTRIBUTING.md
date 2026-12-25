# Contributing

Thanks for helping improve **KrautControl**!

## Before You Start

- For larger changes, open an issue first so we can agree on the approach.
- Read [docs/dev/DEVELOPER.md](./docs/dev/DEVELOPER.md) for module boundaries
  and tooling, and [docs/dev/ADRS.md](./docs/dev/ADRS.md) for the core
  architectural decisions behind KrautControl.
- [AGENTS.md](./AGENTS.md) holds the actionable rules for humans and AI agents
  alike — especially the **Invariants** and the
  [Change Checklist](./AGENTS.md#change-checklist) of files that must move
  together with your change.

## Development Setup

KrautControl targets Python `>= 3.14.2` and Home Assistant `2026.12.3`
(lockfile-pinned in `uv.lock` via `pyproject.toml` `[dependency-groups]`):

```bash
uv sync --frozen --group dev
npm ci                             # Frontend TypeScript + Lit toolchain & Vitest
source .venv/bin/activate          # Windows: .venv\Scripts\Activate.ps1
```

### Local Workflows

The root [Makefile](./Makefile) wraps the full CI mirror and daily helper
workflows (individual commands are also summarized in
[AGENTS.md → Setup & Quick Check](./AGENTS.md#setup--quick-check)):

- **`make sync`:** Regenerate all derived artifacts (`ws-types`,
  `export-schema`, `i18n-sync`, `svg-gen`, `frontend-build`) and auto-format
  Python and TypeScript after changing `frontend/src/`,
  `custom_components/kraut_control/frontend/schemas/`,
  `custom_components/kraut_control/runs/export_schema.py`, `strings.json`, or
  `locale/*.json`.
- **`make check` / `make check-ai`:** Run the parallel local CI mirror (`lint`,
  `hygiene`, `mypy`, `export-schema-check`, `i18n-check`, `simulate` in
  parallel with `js-check` and `docs-lint`, followed by `test`). `make check-ai`
  runs with compact, low-noise output (`QUIET=1`).
- **`make check-changed`:** Run only checks affected by branch and working-tree
  changes (`tools/check_changed.py`).
- **`make check-full`:** Run `make check` plus real-Chromium Vitest Browser
  Mode tests (`make test-browser`).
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

CI runs the same checks (Ruff, repository hygiene, strict `mypy`, `pytest` with
the coverage gate, `Frontend JS` & Markdownlint, `Frontend Browser (Chromium)`,
climate simulator smoke check, **Hassfest**, **Marketplace Validation**, and
CodeQL analysis), gathered in **CI Gate** on every pull request and every push
to `main`.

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
`.env` (gitignored) and fill in your SSH and optional Home Assistant REST API
credentials (or reuse a shared file via `--env-file /path/to/.env`):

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
- **Offline & local fallback:** Pass `--release --release-source git` to
  extract an official `vX.Y.Z` tag via `git archive` without touching your
  working tree, or `--transport local --config-dir /path/to/config` for mounted
  Samba/Docker directories.

## Pull Request Expectations

- **Never push directly to `main`.** Work on a dedicated topic branch based on
  the latest `main`, open a pull request (or run `make ship`), wait for
  `CI Gate` to turn green, and squash-merge (deleting the branch afterward).
- **One topic per pull request**, based on the latest `main`.
- **Conventional Commits** for commit messages, for example
  `feat(irrigation): add pulse cooldown` or `fix(engine): clamp leaf offset`.
- **Local check:** Run `make check` (or `make check-full` when UI/browser
  layout changed) before opening a pull request.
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
  `custom_components/kraut_control/manifest.json` (single source of truth) and
  is bumped together with `CHANGELOG.md`.

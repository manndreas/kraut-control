# Releasing KrautControl

End-to-end release checklist for maintainers and AI agents cutting a new
**KrautControl** (`kraut_control`) release. Standard branch, PR, and local
setup conventions live in [AGENTS.md](../../AGENTS.md) and
[CONTRIBUTING.md](../../CONTRIBUTING.md).

## Responsibility split

Manual release steps and GitHub Actions automation have distinct boundaries so
they never disagree:

| Stage | Maintainer / Agent | `.github/workflows/release.yml` + `tools/release_helpers.py` |
| --- | --- | --- |
| Version & changelog | Pick SemVer version, bump `manifest.json`, move `CHANGELOG.md` entries, update compare links, check `hacs.json` | Validates SemVer tag format (`vX.Y.Z` or `vX.Y.Z-<pre>`) and verifies `manifest.json` domain/version and `hacs.json` name parity |
| Quality & assets | Run `make sync`, `make check-full`, `make brand-assets-check` (if artwork changed), `make screenshots` (if UI, dashboard, or Field Guide changed), optional live HA smoke check (`make deploy`), and annual Field Guide source review | Verifies a completed successful `CI` (`ci.yml`) run on `main` for the exact release commit SHA (polls up to 30 min if in progress, with a 30 s grace window for simultaneous pushes) |
| Local rehearsal | Run `python3 -m tools.release_helpers dry-run` to inspect parity, ZIP contents, blueprints, and extracted notes | Re-runs the same archive verification and changelog extractor on the verified commit tree via `git archive` |
| Release PR & tag | Open `chore(release): prepare vX.Y.Z` PR, squash-merge to `main`, confirm `main` CI is green, push tag `vX.Y.Z` (or dispatch `release.yml`) | Guards `workflow_dispatch` refs (`main` or valid `v*` tag) and ensures any existing `refs/tags/vX.Y.Z` (unwrapping annotated tags) resolves to the same commit SHA |
| Publish & verify | Verify GitHub Release page, ZIP asset, and notes; optionally test live with `make deploy-official` | Builds deterministic `kraut-control-vX.Y.Z.zip` (`custom_components/` + `blueprints/` + root docs), sets `--prerelease` for prerelease tags, extracts `CHANGELOG.md` notes, and creates/updates the GitHub Release |

---

## 1. Scope & version policy

- **Semantic Versioning (`X.Y.Z`):**
  - **Patch (`X.Y.Z+1`):** backwards-compatible bug fixes, translation/doc/Field
    Guide fixes, and internal refactors with no breaking entity, service, or
    config changes.
  - **Minor (`X.Y+1.0`):** backwards-compatible new features, entities,
    services, subentries, options, blueprints, or dashboard cards.
  - **Major (`X+1.0.0`):** breaking changes (removed/renamed entities or
    services without migration, breaking minimum Home Assistant bumps, or
    control/config changes requiring user action).
  - **Prerelease (`X.Y.Z-<label>`, e.g. `1.0.0-rc.1`):** any hyphenated
    prerelease suffix automatically sets `--prerelease` in `release.yml`.
- **Single source of truth for the version:**
  [`custom_components/kraut_control/manifest.json`](../../custom_components/kraut_control/manifest.json)
  (`"version"`). [`pyproject.toml`](../../pyproject.toml) reads it dynamically
  via `[tool.hatch.version]`, [`package.json`](../../package.json) carries no
  version, and `tests/components/kraut_control/test_strings.py` enforces this
  invariant (including Hassfest key ordering in `manifest.json`).
- **Minimum Home Assistant version check:** Review
  [`hacs.json`](../../hacs.json) (`"homeassistant"`),
  [`pyproject.toml`](../../pyproject.toml) (`[dependency-groups] dev` pins for
  `homeassistant`, `pytest-homeassistant`, and `habluetooth`), the Home
  Assistant badge in [`README.md`](../../README.md), and the version notes in
  [`CONTRIBUTING.md`](../../CONTRIBUTING.md) and [`DEVELOPER.md`](./DEVELOPER.md)
  whenever Home Assistant API requirements changed. Review scheduled
  [`.github/workflows/ha-compat.yml`](../../.github/workflows/ha-compat.yml)
  beta runs before bumping the Home Assistant pin.

## 2. Pre-release quality, sync & assets

1. Start from an up-to-date `main` and create a release branch:

   ```bash
   git checkout main && git pull --ff-only
   git checkout -b chore/release-vX.Y.Z
   ```

2. Auto-format Python and TypeScript and regenerate all derived artifacts
   (`frontend/src/generated/ws_types.ts`,
   `docs/schemas/grow-report.v1.schema.json`, `translations/en.json`,
   `frontend/src/generated/i18n/*.ts`, handbook & architecture SVGs, and the
   code-split frontend bundle):

   ```bash
   make sync
   ```

3. Run the full local CI mirror, including real-Chromium Vitest Browser Mode
   tests (Ruff, hygiene, strict `mypy`, `export-schema-check`, `i18n-check`,
   24h `simulate`, `js-check`, `docs-lint`, parallel `pytest` with the
   statement & branch coverage gate, and Chromium layout/a11y checks):

   ```bash
   make check-full
   ```

4. **Brand assets (if artwork changed):** When `tools/generate_brand_assets.py`
   or brand assets were touched, verify parity with `make brand-assets-check`
   (or regenerate with `make brand-assets`).
5. **Screenshots (whenever visible UI, dashboard, or Field Guide changed):**
   Regenerate all 38 light/dark documentation screenshots whenever dashboard
   views, custom cards, Field Guide tabs, setup/options flow text, or entity
   presentation changed:

   ```bash
   make screenshots
   ```

   Review every updated WebP under `docs/images/screenshots/` (light and dark
   themes) and check output for `[WARN: >80px blank bottom]` layout warnings.
   When layout or responsive card rules changed, optionally run
   `make screenshots-debug SCREENSHOT_ARGS="--fail-on-overflow"` to audit the
   6 responsive breakpoints (`360`–`1280 px`) and graded equipment fixtures
   under `tmp/screenshots-debug/` without touching tracked docs. *(CI's
   `tools/check_changed.py --github-output` emits a non-blocking hint if UI or
   locale files change without refreshing screenshots.)*
6. **Snapshots:** Confirm any intentional entity, dashboard, diagnostics, or
   export-schema changes already have updated, line-reviewed snapshots under
   `tests/components/kraut_control/snapshots/`.

## 3. Field Guide annual source & quality review

At least once per year — and before any major Field Guide release — run a quick
scientific & content quality pass over the 16-chapter bilingual Field Guide:

1. **External links & DOIs:** Review open issues or recent runs of
   [`.github/workflows/link-check.yml`](../../.github/workflows/link-check.yml)
   (which verifies external links and Field Guide DOIs weekly across root
   `*.md`, `docs/`, and `custom_components/kraut_control/locale/field_guide/`),
   and fix any broken references or dead publisher URLs.
2. **Evidence freshness:** Audit chapter citations in `docs/guide/{en,de}/`
   for superseded recommendations, notable new peer-reviewed studies in
   controlled-environment horticulture or psychrometrics, and accurate evidence
   caveats.
3. **Bilingual & engine parity:** Confirm EN (`docs/guide/en/`) and DE
   (`docs/guide/de/`) stay structurally identical, numbers match
   `custom_components/kraut_control/engine/profiles.py` and
   `frontend/src/cards/field_guide/fallbacks.ts`, diagrams match
   `make svg-check`, and terminology passes `test_field_guide.py` and
   `test_strings.py` (using "kraut" / "active compounds" with masked stems in
   scientific titles and zero German-only ventilation/filter acronyms in
   English catalogs).

## 4. Optional live Home Assistant smoke check

When changes touch coordinator lifecycle, adapters, dashboard cards, config
flows, or blueprints, deploy the release branch to a live Home Assistant test
instance (using local gitignored `.env`; see
[CONTRIBUTING.md](../../CONTRIBUTING.md#deploying-to-a-home-assistant-instance)):

```bash
make deploy-check
make deploy DEPLOY_ARGS="--blueprints"
```

Verify on the running instance:

- Clean startup with zero new `kraut_control` errors or warnings in
  `ha core logs`.
- Core dashboard views (**All Growboxes**, **Cockpit**, **Lung Room**,
  **Regulated Devices**, **Grow Journal**, **Field Guide**, and **Settings
  Hub**) render cleanly in both light and dark themes.
- Config/options flows, subentries, manual hold / actuator pause, and
  blueprints load without schema errors.

## 5. Documentation & changelog preparation

1. Bump `"version"` in
   [`custom_components/kraut_control/manifest.json`](../../custom_components/kraut_control/manifest.json)
   to `X.Y.Z`.
2. Update [`CHANGELOG.md`](../../CHANGELOG.md):
   - Move user-facing entries from `## [Unreleased]` under a new dated heading
     `## [X.Y.Z] - YYYY-MM-DD` (matching Keep a Changelog so
     `tools/release_helpers.py` extracts the exact section; call out breaking
     changes clearly).
   - Update the compare links at the bottom of `CHANGELOG.md`:

     ```markdown
     [Unreleased]: https://github.com/manndreas/kraut-control/compare/vX.Y.Z...HEAD
     [X.Y.Z]: https://github.com/manndreas/kraut-control/compare/v<prev>...vX.Y.Z
     ```

3. Re-check repository documentation against what is shipping:
   - [`README.md`](../../README.md) — Home Assistant version badge, feature
     summary, screenshots, blueprint badges, and installation notes.
   - User guides under `docs/` — [`SETUP.md`](../SETUP.md),
     [`HARDWARE_RECIPES.md`](../HARDWARE_RECIPES.md),
     [`DASHBOARD.md`](../DASHBOARD.md), [`CONTROLS.md`](../CONTROLS.md),
     [`PHASES_AND_VPD.md`](../PHASES_AND_VPD.md),
     [`IRRIGATION.md`](../IRRIGATION.md),
     [`DRYING_AND_CURING.md`](../DRYING_AND_CURING.md),
     [`HA_ECOSYSTEM.md`](../HA_ECOSYSTEM.md),
     [`EXPORT_FORMAT.md`](../EXPORT_FORMAT.md) (including its pinned `$schema`
     release tag example if the export schema changed),
     [`AUTOMATION_EXAMPLES.md`](../AUTOMATION_EXAMPLES.md),
     [`DIAGNOSTICS.md`](../DIAGNOSTICS.md), and
     [`REMOVE_INTEGRATION.md`](../REMOVE_INTEGRATION.md).
   - Living backlogs — remove completed items (never reusing IDs) and refresh
     statuses in [`TECHNICAL_DEBT.md`](./TECHNICAL_DEBT.md),
     [`IDEAS.md`](./IDEAS.md), and [`ADRS.md`](./ADRS.md).

## 6. Local release rehearsal

Before opening or merging the release PR, run the offline dry run:

```bash
python3 -m tools.release_helpers dry-run
```

This rehearses the release-workflow checks locally without publishing to GitHub:

- verifies `manifest.json` domain (`kraut_control`), version parity with the
  tag, and `hacs.json` name parity;
- builds the deterministic release archive (`kraut-control-vX.Y.Z.zip`)
  including `custom_components/kraut_control/`, `blueprints/`, and top-level
  docs, refusing symlinks, non-regular files, and cache/bytecode junk
  (`.pyc`/`.pyo`/`.pyd`/`.pyz`) and verifying ZIP integrity and SHA-256;
- extracts the `## [X.Y.Z]` release notes from `CHANGELOG.md` so you can verify
  formatting and ensure the workflow will not silently fall back to
  `--generate-notes`.

Pass `--output-dir tmp/release-rehearsal` if you want to inspect the generated
ZIP and `release-notes.md` files on disk, and confirm `git status` contains no
stray build artifacts (such as `dist/`) before committing.

## 7. Release PR & `main` CI verification

1. Re-run `make check-full` (or `make check-ai` if only metadata and Markdown
   changed after your full run) so every gate is green on the final release
   diff.
2. Commit on the release branch using Conventional Commits:

   ```bash
   git commit -m "chore(release): prepare vX.Y.Z"
   ```

3. Push, open the pull request, and arm squash auto-merge (or use `make ship` /
   `python -m tools.ship_pr`):

   ```bash
   git push -u origin chore/release-vX.Y.Z
   gh pr create --title "chore(release): prepare vX.Y.Z"
   gh pr merge --auto --squash
   ```

4. After `CI Gate` turns green and GitHub squash-merges the PR, switch back to
   `main` and fast-forward:

   ```bash
   git checkout main && git pull --ff-only
   ```

5. Verify the `CI` workflow run on the merged `main` commit succeeded:

   ```bash
   gh run list --branch main --workflow CI --limit 3
   ```

   Wait until the `CI` run for `main` `HEAD` reports `completed` / `success`
   before tagging.

## 8. Tagging & automated publish

Trigger [`.github/workflows/release.yml`](../../.github/workflows/release.yml)
from the verified `main` commit using either option:

- **Option A — Tag and push from `main` (preferred):**

  ```bash
  git tag -s vX.Y.Z -m "Release vX.Y.Z"   # or: git tag vX.Y.Z (without signing)
  git push origin vX.Y.Z
  ```

- **Option B — Manual workflow dispatch on `main`:**

  ```bash
  gh workflow run release.yml --ref main -f tag_name=vX.Y.Z
  ```

**What `.github/workflows/release.yml` + `tools/release_helpers.py` automates:**

- Rejects manual `workflow_dispatch` runs outside `refs/heads/main` or valid
  `refs/tags/v*` refs.
- Validates the SemVer tag (`vX.Y.Z` or `vX.Y.Z-<prerelease>`), derives
  `kraut-control-vX.Y.Z.zip`, and flags prereleases with `--prerelease`.
- Verifies `custom_components/kraut_control/manifest.json` has
  `domain == "kraut_control"`, `version == X.Y.Z`, and `name` matching
  `hacs.json`.
- Requires a completed `success` run of
  [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) on `main`
  (`push` or `workflow_dispatch`) for the exact release commit SHA (polling up
  to 30 minutes if in progress, with a 30-second grace window for simultaneous
  branch+tag pushes).
- Checks that if `refs/tags/vX.Y.Z` already exists on GitHub, it resolves
  (unwrapping annotated tags) to the same commit SHA.
- Builds `dist/kraut-control-vX.Y.Z.zip` strictly from the verified commit via
  `git archive` (`blueprints/`, `custom_components/`, `CHANGELOG.md`,
  `LICENSE`, `README.md`, `hacs.json`) and validates ZIP integrity, required
  files, blueprint YAML presence, and absence of symlinks or cache/bytecode
  junk.
- Extracts the `## [X.Y.Z]` section from `CHANGELOG.md` into release notes
  (preserving headings inside fenced code blocks, and falling back to
  `--generate-notes` only if the section is missing or empty).
- Creates the GitHub Release targeting the verified commit SHA and uploads
  `kraut-control-vX.Y.Z.zip` (or replaces the ZIP with `--clobber` if the
  release already exists).

## 9. Post-release verification & rollback

1. **Verify the GitHub Release:**

   ```bash
   gh release view vX.Y.Z
   ```

   Confirm the tag points to the intended `main` commit, the prerelease flag is
   correct, `kraut-control-vX.Y.Z.zip` is attached, and the release notes match
   `CHANGELOG.md`.

2. **Optional live Home Assistant install test of the published ZIP:**

   ```bash
   make deploy-official DEPLOY_ARGS="--blueprints"
   ```

   Downloads the latest official GitHub Release ZIP, verifies file count and
   `manifest.json` SHA-256, saves a pre-deploy backup in `tmp/ha-backups/`,
   atomically swaps the install, and restarts Home Assistant Core.

3. **Rollback / recovery on a Home Assistant instance:**
   - Restore a pre-deploy local backup archive from `tmp/ha-backups/`:

     ```bash
     python -m tools.deploy_ha --rollback tmp/ha-backups/<file>.tar.gz --apply --restart
     ```

   - Or restore the previous official release tag directly (pass
     `--release-source git` for an offline `git archive` fallback):

     ```bash
     python -m tools.deploy_ha --release v<prev> --apply --restart
     ```

4. **Public regression policy:** Never delete or force-move a published
   `vX.Y.Z` tag. Ship a forward patch release (`vX.Y.Z+1`) via the normal PR →
   `main` CI → tag sequence, and optionally add a brief warning note to the
   affected GitHub Release pointing users to the patch release.

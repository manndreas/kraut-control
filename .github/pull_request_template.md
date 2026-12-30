<!-- markdownlint-disable-file MD041 -->
## Summary

<!-- What does this change and why? Link related issues (e.g. "Fixes #123"). -->

## Checklist

- [ ] Focused tests added or updated; local check passes (`make check`, or `make check-full` for UI/browser changes — see `AGENTS.md` → Setup & Quick Check)
- [ ] Python coverage stays `>= 99.5%` (statement + branch); changed snapshots were reviewed line by line
- [ ] UI strings updated under `custom_components/kraut_control/` (`strings.json` + `translations/de.json`; `locale/{en,de}.json` & `locale/field_guide/{en,de}.json` for runtime UI); `make i18n-sync` run for `translations/en.json` & card i18n (or `make sync` to also rebuild the bundle)
- [ ] Files from the `AGENTS.md` Change Checklist updated (docs, Field Guide, TS fallback data, migrations, derived artifacts via `make sync`, …)
- [ ] User-facing entry added under `## [Unreleased]` in `CHANGELOG.md`
- [ ] No `P0`–`P4` safety interlock weakened and flowering dark periods stay protected

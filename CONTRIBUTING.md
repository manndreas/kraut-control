# Contributing

Thanks for helping improve **KrautControl**.

## Before you start

- Read [docs/dev/plans/MASTER_PLAN.md](./docs/dev/plans/MASTER_PLAN.md) for the
  product architecture, UX rules, and roadmap.
- Read [docs/dev/DEVELOPER.md](./docs/dev/DEVELOPER.md) for module boundaries
  and safety invariants.

## Development setup

KrautControl targets Python `>= 3.14` and Home Assistant `2026.11.0`:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements-test.txt
```

Run tests, formatting, lint, and type checks with:

```bash
pytest -n auto --dist worksteal --cov --cov-report=term
ruff format --check custom_components tests tools
ruff check custom_components tests tools
mypy
```

Keep `custom_components/kraut_control/manifest.json`, `pyproject.toml`, and
`CHANGELOG.md` in sync when updating release versions.

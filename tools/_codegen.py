"""Shared stdlib helpers for AST-driven schema code generators under ``tools/``."""

from __future__ import annotations

import argparse
import ast
from collections.abc import Callable
from pathlib import Path


def is_not_required(node: ast.expr) -> bool:
    """Return True if an annotation AST node is ``NotRequired[...]``."""
    return (
        isinstance(node, ast.Subscript)
        and isinstance(node.value, ast.Name)
        and node.value.id == "NotRequired"
    )


def run_codegen_cli(
    *,
    argv: list[str] | None,
    description: str,
    check_help: str,
    output_path: Path,
    repo_root: Path,
    source_label: str,
    sync_command: str,
    render: Callable[[], str],
) -> int:
    """Shared ``--check`` / write CLI entrypoint for deterministic generated files."""
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("--check", action="store_true", help=check_help)
    args = parser.parse_args(argv)

    rendered = render()
    rel_out = output_path.relative_to(repo_root)
    if args.check:
        current = output_path.read_text(encoding="utf-8") if output_path.exists() else ""
        if current != rendered:
            print(f"ERROR: {rel_out} is out of sync with {source_label} — run `{sync_command}`.")
            return 1
        print(f"OK: {rel_out} is in sync ({len(rendered.splitlines())} lines).")
        return 0
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(rendered, encoding="utf-8")
    print(f"Generated {rel_out} ({len(rendered.splitlines())} lines)")
    return 0

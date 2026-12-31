#!/usr/bin/env python3
"""Thin wrapper delegating queries to the local LilyPond 2.26.0 SQLite FTS5 index."""
import os
import subprocess
import sys
from pathlib import Path

DEFAULT_CANDIDATES = [
    Path.home() / "01_Dev" / "Tools" / "lilypond" / ".lilypond-docs-index" / "scripts" / "query_docs.py",
    Path.home() / "Downloads" / "lilypond" / ".lilypond-docs-index" / "scripts" / "query_docs.py",
]


def resolve_query_script() -> Path | None:
    override = os.environ.get("LILYPOND_DOCS_QUERY_SCRIPT")
    candidates = [Path(override), *DEFAULT_CANDIDATES] if override else DEFAULT_CANDIDATES
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return None


def main() -> int:
    script = resolve_query_script()
    if script is None:
        searched = ", ".join(str(p) for p in DEFAULT_CANDIDATES)
        print(
            f"ERROR: LilyPond FTS5 query script not found. Set LILYPOND_DOCS_QUERY_SCRIPT or check: {searched}",
            file=sys.stderr,
        )
        return 1
    proc = subprocess.run([sys.executable, str(script), *sys.argv[1:]], check=False)
    return proc.returncode


if __name__ == "__main__":
    raise SystemExit(main())

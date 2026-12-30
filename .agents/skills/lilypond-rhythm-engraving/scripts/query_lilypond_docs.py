#!/usr/bin/env python3
"""Thin wrapper delegating queries to the local LilyPond 2.26.0 SQLite FTS5 index."""
import os
import subprocess
import sys
from pathlib import Path

DEFAULT_QUERY_SCRIPT = Path(
    r"C:\Users\Nico Chiang\Downloads\lilypond\.lilypond-docs-index\scripts\query_docs.py"
)


def main() -> int:
    override = os.environ.get("LILYPOND_DOCS_QUERY_SCRIPT")
    script = Path(override) if override else DEFAULT_QUERY_SCRIPT
    if not script.is_file():
        print(f"ERROR: LilyPond FTS5 query script not found: {script}", file=sys.stderr)
        return 1
    proc = subprocess.run([sys.executable, str(script), *sys.argv[1:]], check=False)
    return proc.returncode


if __name__ == "__main__":
    raise SystemExit(main())

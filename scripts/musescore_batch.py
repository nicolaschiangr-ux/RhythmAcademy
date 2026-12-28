#!/usr/bin/env python3
"""Batch CLI converter from MuseScore (.mscz) to MusicXML (.musicxml / .mxl)."""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Optional

WINGET_INSTALL_HINT = "winget install MuseScore.MuseScore"


def find_musescore_bin(explicit_path: Optional[str] = None) -> Optional[Path]:
    """Locate MuseScore 4 / 3 CLI binary on Windows or PATH."""
    if explicit_path:
        candidate = Path(explicit_path)
        return candidate if candidate.is_file() else None

    candidates: list[Path] = [
        Path(r"C:\Program Files\MuseScore 4\bin\MuseScore4.exe"),
    ]

    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        lad = Path(local_app_data)
        candidates.extend(
            [
                lad / "Programs" / "MuseScore 4" / "bin" / "MuseScore4.exe",
                lad / "Programs" / "MuseScore" / "bin" / "MuseScore4.exe",
                lad / "Programs" / "MuseScore 3" / "bin" / "MuseScore3.exe",
            ]
        )

    candidates.extend(
        [
            Path(r"C:\Program Files\MuseScore 3\bin\MuseScore3.exe"),
            Path(r"C:\Program Files (x86)\MuseScore 3\bin\MuseScore3.exe"),
        ]
    )

    for candidate in candidates:
        if candidate.is_file():
            return candidate

    for name in (
        "MuseScore4.exe",
        "MuseScore4",
        "mscore4",
        "mscore",
        "MuseScore3.exe",
        "MuseScore3",
    ):
        found = shutil.which(name)
        if found:
            return Path(found)

    return None


def collect_inputs(input_path: Path) -> list[Path]:
    if input_path.is_file():
        return [input_path] if input_path.suffix.lower() == ".mscz" else []
    if input_path.is_dir():
        return sorted(p for p in input_path.rglob("*.mscz") if p.is_file())
    return []


def convert_file(ms_bin: Path, src: Path, dst: Path) -> tuple[bool, str]:
    dst.parent.mkdir(parents=True, exist_ok=True)
    proc = subprocess.run(
        [str(ms_bin), "-o", str(dst), str(src)],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0 or not dst.is_file():
        detail = (proc.stderr or proc.stdout or f"exit code {proc.returncode}").strip()
        return False, detail
    return True, ""


def parse_args(argv: Optional[list[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Convierte lotes de archivos MuseScore (.mscz) a .musicxml o .mxl."
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verifica si MuseScore está instalado e imprime su ruta.",
    )
    parser.add_argument(
        "--musescore-bin",
        type=str,
        default=None,
        help="Ruta explícita al ejecutable de MuseScore.",
    )
    parser.add_argument(
        "--input",
        "-i",
        type=str,
        default=None,
        help="Archivo .mscz o carpeta con archivos .mscz.",
    )
    parser.add_argument(
        "--output",
        "-o",
        type=str,
        default=None,
        help="Carpeta de salida (por defecto junto al archivo fuente).",
    )
    parser.add_argument(
        "--format",
        "-f",
        choices=("musicxml", "mxl"),
        default="musicxml",
        help="Formato de exportación MusicXML (default: musicxml).",
    )
    return parser.parse_args(argv)


def main(argv: Optional[list[str]] = None) -> int:
    args = parse_args(argv)
    ms_bin = find_musescore_bin(args.musescore_bin)

    if args.check:
        if ms_bin:
            print(str(ms_bin))
            return 0
        print(
            "MuseScore no está instalado o no se encontró el ejecutable.\n"
            f"Instálalo con: {WINGET_INSTALL_HINT}",
            file=sys.stderr,
        )
        return 1

    if not args.input:
        print("Error: se requiere --input (o usa --check).", file=sys.stderr)
        return 2

    if not ms_bin:
        print(
            "Error: no se encontró MuseScore.\n"
            f"Instálalo con: {WINGET_INSTALL_HINT} o especifica --musescore-bin.",
            file=sys.stderr,
        )
        return 1

    input_path = Path(args.input).resolve()
    files = collect_inputs(input_path)
    if not files:
        print(f"No se encontraron archivos .mscz en: {input_path}", file=sys.stderr)
        return 1

    output_root = Path(args.output).resolve() if args.output else None
    ext = f".{args.format}"
    failures = 0

    for src in files:
        if output_root is not None:
            rel = src.relative_to(input_path) if input_path.is_dir() else Path(src.name)
            dst = (output_root / rel).with_suffix(ext)
        else:
            dst = src.with_suffix(ext)

        ok, detail = convert_file(ms_bin, src, dst)
        if ok:
            print(f"[OK] {src} -> {dst}")
        else:
            failures += 1
            print(f"[FAIL] {src}: {detail}", file=sys.stderr)

    succeeded = len(files) - failures
    print(f"Resumen: {succeeded}/{len(files)} convertidos correctamente.")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())

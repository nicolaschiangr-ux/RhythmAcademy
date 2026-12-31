#!/usr/bin/env python3
"""Institutional US Letter PDF generator for RhythmAcademy LilyPond 2.26.0 scores.

Compiles any or all of the 15 canonical sources in `assets/lilypond/sources/*.ly`
into clean US Letter printable PDFs inside `dist-print/` (gitignored) using the
shared `ra_print_sheet.ily` template — with ZERO duplication of musical sources
and ZERO bundled GPLv3/AGPLv3 binaries in the repository.

Backend findings (verified on GNU LilyPond 2.26.0 / Windows mingw-x86_64):
  - `-dbackend=cairo --pdf` (default): ~35-45% smaller PDFs, faster, bypasses
    PostScript/Ghostscript step, embeds Emmentaler/Feta fonts directly, exit 0.
  - `--pdf` (PS + Ghostscript): slightly larger files, slower, exit 0.

Usage:
  python scripts/build_lilypond_pdfs.py                       # all 15 scores -> dist-print/
  python scripts/build_lilypond_pdfs.py --sample --compare    # benchmark cairo vs ps on 3 scores
  python scripts/build_lilypond_pdfs.py --score <id>
  python scripts/build_lilypond_pdfs.py --self-test           # pure stdlib CI check (no LilyPond)
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

REPO_ROOT = Path(__file__).resolve().parent.parent
LILYPOND_DIR = REPO_ROOT / "assets" / "lilypond"
INCLUDES_DIR = LILYPOND_DIR / "includes"
SOURCES_DIR = LILYPOND_DIR / "sources"
SCORES_META_PATH = LILYPOND_DIR / "scores_meta.json"
PRINT_TEMPLATE_PATH = INCLUDES_DIR / "ra_print_sheet.ily"
DEFAULT_OUTPUT_DIR = REPO_ROOT / "dist-print"

SAMPLE_SCORE_IDS = [
    "01_7b_t1_lectura_1a",
    "06_1m_2m_chart_funcional_stop",
    "13_L4_01_polirritmia_dos_manos",
]

DEFAULT_INSTITUTION = "RhythmAcademy · Guía Pedagógica Institucional 2027"
DEFAULT_SUBJECT = "Educación Musical · Escala 2,0–7,0 (60% exigencia)"
DEFAULT_MOTTO = "RhythmAcademy · Material imprimible Carta · Emmentaler/Feta (GNU LilyPond 2.26.0)"


def resolve_lilypond_binary() -> Path | None:
    env_bin = os.environ.get("LILYPOND_BIN")
    candidates: list[Path] = []
    if env_bin:
        candidates.append(Path(env_bin))
    home = Path.home()
    candidates.extend([
        home / "01_Dev" / "Tools" / "lilypond-2.26.0-mingw-x86_64" / "lilypond-2.26.0" / "bin" / "lilypond.exe",
        home / "01_Dev" / "Tools" / "lilypond-2.26.0-mingw-x86_64" / "bin" / "lilypond.exe",
        home / "Downloads" / "lilypond-2.26.0-mingw-x86_64" / "lilypond-2.26.0" / "bin" / "lilypond.exe",
        home / "Downloads" / "lilypond-2.26.0-mingw-x86_64" / "bin" / "lilypond.exe",
    ])
    which_bin = shutil.which("lilypond")
    if which_bin:
        candidates.append(Path(which_bin))
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return None


def escape_lilypond_string(value: str) -> str:
    """Safely escapes a Python string for inclusion inside a LilyPond double-quoted literal."""
    cleaned = re.sub(r"[\r\n\t]+", " ", str(value)).strip()
    return cleaned.replace("\\", "\\\\").replace('"', '\\"')


def build_backend_flags(backend: str) -> list[str]:
    if backend == "cairo":
        return ["-dbackend=cairo", "--pdf", "-dno-point-and-click", "-dwarning-as-error"]
    if backend == "ps":
        return ["--pdf", "-dno-point-and-click", "-dwarning-as-error"]
    raise ValueError(f"Unsupported backend: {backend!r}")


def build_print_wrapper_ly(
    meta_entry: dict,
    institution: str,
    subject: str,
    motto: str,
) -> str:
    source_file = meta_entry["source_file"]
    level_tag = meta_entry.get("level_tag") or meta_entry.get("grade") or ""
    focus = meta_entry.get("pedagogy", {}).get("focus") or meta_entry.get("subtitle") or ""
    objective = f"Objetivo: {focus}" if focus else ""

    lines = [
        '\\version "2.26.0"',
        f'\\include "{escape_lilypond_string(source_file)}"',
        '\\include "ra_print_sheet.ily"',
        "",
        "\\header {",
        f'  institution = "{escape_lilypond_string(institution)}"',
        f'  subject = "{escape_lilypond_string(subject)}"',
        f'  levelTag = "{escape_lilypond_string(level_tag)}"',
        f'  objective = "{escape_lilypond_string(objective)}"',
        f'  footerMotto = "{escape_lilypond_string(motto)}"',
        "}",
        "",
    ]
    return "\n".join(lines)


def inspect_pdf_bytes(data: bytes) -> dict:
    """Pure stdlib validator for LilyPond-generated US Letter PDF bytes."""
    if not data.startswith(b"%PDF-"):
        raise ValueError("Invalid PDF header (expected %PDF-)")

    mediabox_match = re.search(
        rb"/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]",
        data,
    )
    mediabox: list[float] | None = None
    is_us_letter = False
    if mediabox_match:
        mediabox = [float(mediabox_match.group(i)) for i in range(1, 5)]
        width_pt = mediabox[2] - mediabox[0]
        height_pt = mediabox[3] - mediabox[1]
        is_us_letter = (608.0 <= width_pt <= 616.0) and (788.0 <= height_pt <= 796.0)

    fonts = sorted(set(f.decode("latin1") for f in re.findall(rb"/BaseFont\s*/([A-Za-z0-9_+.-]+)", data)))
    has_emmentaler = any("Emmentaler" in f for f in fonts)
    page_count = len(re.findall(rb"/Type\s*/Page\b(?!s)", data))

    return {
        "bytes": len(data),
        "header": data[:8].decode("ascii", errors="replace"),
        "mediabox": mediabox,
        "is_us_letter": is_us_letter,
        "page_count": max(1, page_count),
        "has_emmentaler": has_emmentaler,
        "fonts": fonts,
    }


def compile_score_pdf(
    lp_bin: Path,
    meta_entry: dict,
    out_pdf_path: Path,
    backend: str,
    institution: str,
    subject: str,
    motto: str,
) -> dict:
    score_id = meta_entry["id"]
    flags = build_backend_flags(backend)
    wrapper_ly = build_print_wrapper_ly(meta_entry, institution, subject, motto)

    with tempfile.TemporaryDirectory(prefix="ra_pdf_") as tmp_str:
        tmp_dir = Path(tmp_str)
        wrapper_path = tmp_dir / f"{score_id}_print.ly"
        wrapper_path.write_bytes(wrapper_ly.encode("utf-8"))
        out_base = tmp_dir / score_id

        cmd = [
            str(lp_bin),
            *flags,
            "-I",
            str(tmp_dir),
            "-I",
            str(INCLUDES_DIR),
            "-I",
            str(SOURCES_DIR),
            "-o",
            str(out_base),
            str(wrapper_path),
        ]
        t0 = time.perf_counter()
        proc = subprocess.run(cmd, capture_output=True, text=True)
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

        if proc.returncode != 0:
            raise RuntimeError(
                f"LilyPond PDF ({backend}) failed for {score_id} (exit {proc.returncode}):\n"
                f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
            )

        pdf_candidates = sorted(tmp_dir.glob(f"{score_id}*.pdf"))
        if not pdf_candidates:
            raise RuntimeError(f"LilyPond ({backend}) produced no PDF for {score_id}")

        pdf_bytes = pdf_candidates[0].read_bytes()
        info = inspect_pdf_bytes(pdf_bytes)
        if not info["is_us_letter"]:
            raise ValueError(f"{score_id} ({backend}): MediaBox {info['mediabox']} is not US Letter")
        if not info["has_emmentaler"]:
            raise ValueError(f"{score_id} ({backend}): Emmentaler font missing in PDF fonts {info['fonts']}")

        out_pdf_path.parent.mkdir(parents=True, exist_ok=True)
        out_pdf_path.write_bytes(pdf_bytes)

        return {
            "id": score_id,
            "backend": backend,
            "output_file": str(out_pdf_path),
            "elapsed_ms": elapsed_ms,
            **info,
        }


def run_self_test() -> int:
    """100% stdlib self-test runnable in CI without lilypond.exe installed."""
    assert PRINT_TEMPLATE_PATH.is_file(), f"Missing {PRINT_TEMPLATE_PATH}"
    tpl_bytes = PRINT_TEMPLATE_PATH.read_bytes()
    assert b"\r\n" not in tpl_bytes, "ra_print_sheet.ily must use pure LF endings"
    tpl_text = tpl_bytes.decode("utf-8")
    for token in ('set-paper-size "letter"', "bookTitleMarkup", "oddFooterMarkup", "2,0", "7,0"):
        assert token in tpl_text, f"ra_print_sheet.ily missing expected token: {token}"

    escaped = escape_lilypond_string('Colegio "San\\Juan"\nMúsica\t2027')
    assert '"' not in escaped.replace('\\"', ""), f"Unescaped quote in {escaped!r}"
    assert "\n" not in escaped and "\t" not in escaped

    all_meta = json.loads(SCORES_META_PATH.read_text(encoding="utf-8"))
    assert len(all_meta) >= 15, f"Expected >= 15 scores in scores_meta.json, got {len(all_meta)}"
    for sample_id in SAMPLE_SCORE_IDS:
        entry = next((m for m in all_meta if m["id"] == sample_id), None)
        assert entry is not None, f"Missing sample score {sample_id}"
        ly = build_print_wrapper_ly(entry, DEFAULT_INSTITUTION, DEFAULT_SUBJECT, DEFAULT_MOTTO)
        assert '\\include "ra_print_sheet.ily"' in ly
        assert f'\\include "{entry["source_file"]}"' in ly

    assert build_backend_flags("cairo")[0] == "-dbackend=cairo"
    assert "--pdf" in build_backend_flags("cairo")
    assert "--pdf" in build_backend_flags("ps")

    fake_pdf = (
        b"%PDF-1.4\n"
        b"1 0 obj << /Type /Page /MediaBox [0 0 612 792] >> endobj\n"
        b"2 0 obj << /BaseFont /ABCDEF+Emmentaler-20 >> endobj\n"
        b"%%EOF\n"
    )
    info = inspect_pdf_bytes(fake_pdf)
    assert info["is_us_letter"] is True
    assert info["has_emmentaler"] is True
    assert info["page_count"] == 1

    print(f"SELF-TEST OK: ra_print_sheet.ily, escaping, wrappers & PDF inspector ({len(all_meta)} scores ready).")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Compile RhythmAcademy LilyPond scores to institutional US Letter PDFs")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR, help="Output directory (default: dist-print)")
    parser.add_argument("--score", type=str, default=None, help="Compile a single score id")
    parser.add_argument("--sample", action="store_true", help="Smoke test 3 representative scores (mono, chart, 2-voice)")
    parser.add_argument("--backend", choices=("cairo", "ps"), default="cairo", help="PDF backend (default: cairo)")
    parser.add_argument("--compare", action="store_true", help="Benchmark cairo vs ps and write pdf_backend_benchmark.json")
    parser.add_argument("--institution", type=str, default=DEFAULT_INSTITUTION)
    parser.add_argument("--subject", type=str, default=DEFAULT_SUBJECT)
    parser.add_argument("--motto", type=str, default=DEFAULT_MOTTO)
    parser.add_argument("--self-test", action="store_true", help="Run stdlib-only self-test without invoking LilyPond")
    args = parser.parse_args()

    if args.self_test:
        return run_self_test()

    lp_bin = resolve_lilypond_binary()
    if lp_bin is None:
        print("ERROR: GNU LilyPond 2.26.0 binary not found. Set LILYPOND_BIN or install locally.", file=sys.stderr)
        return 1

    all_meta = json.loads(SCORES_META_PATH.read_text(encoding="utf-8"))
    if args.score:
        selected = [m for m in all_meta if m["id"] == args.score]
        if not selected:
            print(f"ERROR: unknown score id {args.score!r}", file=sys.stderr)
            return 1
    elif args.sample:
        selected = [m for m in all_meta if m["id"] in SAMPLE_SCORE_IDS]
    else:
        selected = all_meta

    out_dir: Path = args.output_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    print(f"Using LilyPond at: {lp_bin}")
    if args.compare:
        results: list[dict] = []
        for meta in selected:
            cairo_res = compile_score_pdf(
                lp_bin,
                meta,
                out_dir / f"{meta['id']}.pdf",
                "cairo",
                args.institution,
                args.subject,
                args.motto,
            )
            ps_res = compile_score_pdf(
                lp_bin,
                meta,
                out_dir / f"{meta['id']}.ps.pdf",
                "ps",
                args.institution,
                args.subject,
                args.motto,
            )
            saving_pct = round((1.0 - cairo_res["bytes"] / max(1, ps_res["bytes"])) * 100, 1)
            print(
                f"COMPARE {meta['id']}: cairo={cairo_res['bytes']} B ({cairo_res['elapsed_ms']} ms) "
                f"vs ps={ps_res['bytes']} B ({ps_res['elapsed_ms']} ms) · saving={saving_pct}% · Letter OK"
            )
            results.append({"id": meta["id"], "cairo": cairo_res, "ps": ps_res, "cairo_size_saving_pct": saving_pct})
            # Clean comparison sidecar PDF after recording metrics
            (out_dir / f"{meta['id']}.ps.pdf").unlink(missing_ok=True)

        bench_path = out_dir / "pdf_backend_benchmark.json"
        bench_path.write_bytes(
            (json.dumps({"backend_default": "cairo", "comparisons": results}, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
        )
        print(f"BENCHMARK SAVED: {bench_path}")
        return 0

    compiled = 0
    for meta in selected:
        info = compile_score_pdf(
            lp_bin,
            meta,
            out_dir / f"{meta['id']}.pdf",
            args.backend,
            args.institution,
            args.subject,
            args.motto,
        )
        compiled += 1
        print(
            f"PDF [{args.backend}] {meta['id']}: {info['bytes']} B · {info['page_count']} pág · "
            f"Letter OK · Emmentaler OK · {info['elapsed_ms']} ms"
        )
    print(f"DONE: {compiled}/{len(selected)} institutional US Letter PDF(s) generated in {out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

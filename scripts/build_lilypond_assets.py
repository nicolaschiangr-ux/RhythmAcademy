#!/usr/bin/env python3
"""Reproducible AOT build & verification pipeline for GNU LilyPond 2.26.0 assets.

Compiles .ly sources with `ra-id-engraver` into:
  - clean SVG (`-dbackend=svg --svg -dno-point-and-click -dwarning-as-error`, 0 textedit://)
  - unfolded MIDI (`.midi`)
  - sidecar manifest (`.ra-manifest.json`) with exact rational + millisecond timings,
    pedagogical metadata, MIDI alignment verification, and SHA-256 cache hash.

Usage:
  python scripts/build_lilypond_assets.py            # incremental build (SHA-256 cache)
  python scripts/build_lilypond_assets.py --force    # recompile all scores
  python scripts/build_lilypond_assets.py --check    # CI/integrity check without LilyPond
  python scripts/build_lilypond_assets.py --score <id>
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from fractions import Fraction
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

REPO_ROOT = Path(__file__).resolve().parent.parent
LILYPOND_DIR = REPO_ROOT / "assets" / "lilypond"
INCLUDES_DIR = LILYPOND_DIR / "includes"
SOURCES_DIR = LILYPOND_DIR / "sources"
COMPILED_DIR = LILYPOND_DIR / "compiled"
SCORES_META_PATH = LILYPOND_DIR / "scores_meta.json"
CATALOG_PATH = COMPILED_DIR / "catalog.json"

MANIFEST_SCHEMA_VERSION = "ra-manifest-1.0"
MANDATORY_FLAGS = [
    "-dbackend=svg",
    "--svg",
    "-dno-point-and-click",
    "-dwarning-as-error",
]
RATIONAL_RE = re.compile(r"^-?\d+/[1-9]\d*$")
PITCH_NAMES_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
STEP_ALTER_MAP = [
    ("C", 0),
    ("C", 1),
    ("D", 0),
    ("D", 1),
    ("E", 0),
    ("F", 0),
    ("F", 1),
    ("G", 0),
    ("G", 1),
    ("A", 0),
    ("A", 1),
    ("B", 0),
]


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


def get_lilypond_version(lp_bin: Path) -> str:
    proc = subprocess.run([str(lp_bin), "--version"], capture_output=True, text=True, check=True)
    first_line = (proc.stdout or proc.stderr).splitlines()[0].strip()
    m = re.search(r"(\d+\.\d+\.\d+)", first_line)
    return m.group(1) if m else first_line


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def normalize_lf_bytes(data: bytes) -> bytes:
    return data.replace(b"\r\n", b"\n").replace(b"\r", b"\n")


def sha256_text_file(path: Path) -> str:
    return sha256_bytes(normalize_lf_bytes(path.read_bytes()))


def write_text_lf(path: Path, text: str) -> None:
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    path.write_bytes(normalized.encode("utf-8"))


SVG_MIDI_INCLUDES = ("ra_base.ily", "ra_sync_engraver.ily")


def compute_source_hash(meta_entry: dict, source_path: Path, lp_version: str) -> str:
    hasher = hashlib.sha256()
    canonical_ly = source_path.read_text(encoding="utf-8").replace("\r\n", "\n").encode("utf-8")
    hasher.update(b"SOURCE:\n")
    hasher.update(canonical_ly)
    hasher.update(b"\nINCLUDES:\n")
    for inc_name in SVG_MIDI_INCLUDES:
        inc = INCLUDES_DIR / inc_name
        if not inc.is_file():
            continue
        hasher.update(inc.name.encode("utf-8"))
        hasher.update(b":")
        hasher.update(inc.read_text(encoding="utf-8").replace("\r\n", "\n").encode("utf-8"))
        hasher.update(b"\n")
    hasher.update(b"META:\n")
    hasher.update(json.dumps(meta_entry, sort_keys=True, ensure_ascii=False).encode("utf-8"))
    hasher.update(b"\nFLAGS:\n")
    hasher.update(" ".join(MANDATORY_FLAGS).encode("utf-8"))
    hasher.update(f"\nVERSION:{lp_version}\nSCHEMA:{MANIFEST_SCHEMA_VERSION}\n".encode("utf-8"))
    return hasher.hexdigest()


def parse_fraction(raw: str) -> Fraction:
    text = raw.strip()
    if not RATIONAL_RE.match(text):
        raise ValueError(f"Invalid rational string: {raw!r}")
    num_s, den_s = text.split("/", 1)
    return Fraction(int(num_s), int(den_s))


def fraction_pair(frac: Fraction) -> list[int]:
    return [int(frac.numerator), int(frac.denominator)]


def default_grouping_and_accents(num: int, den: int) -> tuple[list[int], list[str]]:
    if den == 8 and num % 3 == 0 and num >= 6:
        groups = [3] * (num // 3)
    elif num == 5 and den == 8:
        groups = [3, 2]
    elif num == 7 and den == 8:
        groups = [2, 2, 3]
    elif num == 4 and den == 4:
        groups = [1, 1, 1, 1]
    else:
        groups = [1] * max(1, num)

    accents: list[str] = []
    for i in range(len(groups)):
        if i == 0:
            accents.append("strong")
        elif len(groups) == 4 and i == 2:
            accents.append("medium")
        else:
            accents.append("weak")
    return groups, accents


def parse_midi_timeline(midi_path: Path) -> dict:
    try:
        import mido
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError(f"'mido' is required when compiling LilyPond assets ({exc})") from exc

    mid = mido.MidiFile(str(midi_path))
    tpb = mid.ticks_per_beat

    # Gather meta events and note_on events across all tracks at absolute tick positions
    meta_events: list[tuple[int, mido.MetaMessage]] = []
    note_ons: list[tuple[int, int, int, int]] = []  # (abs_tick, track_idx, note, velocity)

    for track_idx, track in enumerate(mid.tracks):
        abs_tick = 0
        for msg in track:
            abs_tick += msg.time
            if msg.is_meta:
                if msg.type in ("set_tempo", "time_signature"):
                    meta_events.append((abs_tick, msg))
            elif msg.type == "note_on" and msg.velocity > 0:
                note_ons.append((abs_tick, track_idx, int(msg.note), int(msg.velocity)))

    meta_events.sort(key=lambda item: (item[0], 0 if item[1].type == "set_tempo" else 1))
    note_ons.sort(key=lambda item: (item[0], item[2]))

    # Build tempo segments in quarter-note Fractions
    tempo_changes: list[tuple[Fraction, Fraction]] = []  # (q_pos, bpm)
    for tick, msg in meta_events:
        if msg.type == "set_tempo":
            q_pos = Fraction(tick, tpb)
            bpm = Fraction(60_000_000, msg.tempo)
            if tempo_changes and tempo_changes[-1][0] == q_pos:
                tempo_changes[-1] = (q_pos, bpm)
            else:
                tempo_changes.append((q_pos, bpm))
    if not tempo_changes:
        tempo_changes.append((Fraction(0), Fraction(120)))
    elif tempo_changes[0][0] > 0:
        tempo_changes.insert(0, (Fraction(0), Fraction(120)))

    # Build meter changes in quarter-note Fractions
    raw_meters: list[tuple[Fraction, int, int]] = []
    for tick, msg in meta_events:
        if msg.type == "time_signature":
            q_pos = Fraction(tick, tpb)
            entry = (q_pos, int(msg.numerator), int(msg.denominator))
            if raw_meters and raw_meters[-1][0] == q_pos:
                raw_meters[-1] = entry
            else:
                raw_meters.append(entry)
    if not raw_meters:
        raw_meters.append((Fraction(0), 4, 4))
    elif raw_meters[0][0] > 0:
        raw_meters.insert(0, (Fraction(0), 4, 4))

    meter_map: list[dict] = []
    current_measure = 1
    for idx, (q_start, num, den) in enumerate(raw_meters):
        if idx > 0:
            prev_q, prev_num, prev_den = raw_meters[idx - 1]
            prev_bar_q = Fraction(prev_num * 4, prev_den)
            elapsed_q = q_start - prev_q
            if elapsed_q > 0 and prev_bar_q > 0:
                current_measure += int(round(float(elapsed_q / prev_bar_q)))
        grouping, accent_pattern = default_grouping_and_accents(num, den)
        meter_map.append({
            "measure": current_measure,
            "q_start": fraction_pair(q_start),
            "numerator": num,
            "denominator": den,
            "grouping": grouping,
            "accent_pattern": accent_pattern,
        })

    # Convert note_on ticks to exact seconds using tempo_changes
    def q_to_sec(q_target: Fraction) -> Fraction:
        acc = Fraction(0)
        for i, (q_seg, bpm) in enumerate(tempo_changes):
            if q_target <= q_seg:
                break
            q_next = tempo_changes[i + 1][0] if i + 1 < len(tempo_changes) else q_target
            span_end = min(q_target, q_next)
            if span_end > q_seg:
                acc += (span_end - q_seg) * Fraction(60, 1) / bpm
        return acc

    midi_notes = [
        {
            "q_pos": Fraction(tick, tpb),
            "onset_sec": float(q_to_sec(Fraction(tick, tpb))),
            "onset_ms": float(q_to_sec(Fraction(tick, tpb)) * 1000),
            "midi": note,
            "velocity": vel,
            "track_idx": track_idx,
        }
        for tick, track_idx, note, vel in note_ons
    ]

    return {
        "ticks_per_beat": tpb,
        "duration_sec": float(mid.length),
        "tempo_changes": tempo_changes,
        "meter_map": meter_map,
        "midi_notes": midi_notes,
        "q_to_sec": q_to_sec,
    }


def build_tempo_map_entries(tempo_changes: list[tuple[Fraction, Fraction]], total_q: Fraction) -> list[dict]:
    segments: list[dict] = []
    for i, (q_start, bpm) in enumerate(tempo_changes):
        q_end = tempo_changes[i + 1][0] if i + 1 < len(tempo_changes) else max(total_q, q_start + Fraction(1))
        if q_end <= q_start:
            continue
        bpm_val = round(float(bpm), 4)
        segments.append({
            "q_start": fraction_pair(q_start),
            "q_end": fraction_pair(q_end),
            "bpm_start": bpm_val,
            "bpm_end": bpm_val,
            "curve": "step",
        })
    if not segments:
        segments.append({
            "q_start": [0, 1],
            "q_end": fraction_pair(max(total_q, Fraction(4))),
            "bpm_start": 100.0,
            "bpm_end": 100.0,
            "curve": "step",
        })
    return segments


def midi_to_pitch_info(midi_num: int) -> dict:
    step, alter = STEP_ALTER_MAP[midi_num % 12]
    octave = (midi_num // 12) - 1
    return {
        "step": step,
        "alter": alter,
        "octave": octave,
        "midi": midi_num,
        "label": f"{PITCH_NAMES_SHARP[midi_num % 12]}{octave}",
    }


def meter_for_quarter(meter_map: list[dict], q_pos: Fraction) -> dict:
    chosen = meter_map[0]
    for entry in meter_map:
        entry_q = Fraction(entry["q_start"][0], entry["q_start"][1])
        if entry_q <= q_pos:
            chosen = entry
        else:
            break
    return chosen


def parse_svg_ra_elements(svg_path: Path) -> tuple[list[dict], int, dict[str, str]]:
    raw_text = svg_path.read_text(encoding="utf-8")
    textedit_count = len(re.findall(r"textedit://", raw_text, flags=re.IGNORECASE))
    if textedit_count > 0:
        raise ValueError(f"{svg_path.name}: found {textedit_count} forbidden textedit:// link(s)")

    root = ET.fromstring(raw_text)
    svg_meta = {
        "width": root.attrib.get("width", ""),
        "height": root.attrib.get("height", ""),
        "viewBox": root.attrib.get("viewBox", ""),
    }

    seen_ids: set[str] = set()
    elements: list[dict] = []
    for elem in root.iter():
        ra_id = elem.attrib.get("data-ra-id")
        if ra_id is None:
            continue
        if not ra_id.strip():
            raise ValueError(f"{svg_path.name}: empty data-ra-id attribute")
        if ra_id in seen_ids:
            raise ValueError(f"{svg_path.name}: duplicate data-ra-id collision {ra_id!r}")
        seen_ids.add(ra_id)

        # Verify no href/xlink:href leaks textedit
        for k, v in elem.attrib.items():
            if "textedit://" in str(v).lower():
                raise ValueError(f"{svg_path.name}: textedit:// found in {k}={v!r}")

        kind = elem.attrib.get("data-ra-kind", "rest" if ra_id.startswith("ra_rest_") else "note")
        measure_raw = elem.attrib.get("data-ra-measure", "1")
        measure = int(measure_raw)
        if measure < 1:
            raise ValueError(f"{svg_path.name}: invalid data-ra-measure={measure_raw!r} on {ra_id}")

        onset_str = elem.attrib.get("data-ra-onset", "0/1")
        meas_pos_str = elem.attrib.get("data-ra-measure-pos", "0/1")
        dur_str = elem.attrib.get("data-ra-duration", "1/4")
        onset_w = parse_fraction(onset_str)
        meas_pos_w = parse_fraction(meas_pos_str)
        dur_w = parse_fraction(dur_str)
        grace_num = int(elem.attrib.get("data-ra-grace", "0"))
        voice = elem.attrib.get("data-ra-voice", "1") or "1"
        midi_raw = elem.attrib.get("data-ra-midi", "").strip()
        midi_num = int(midi_raw) if midi_raw != "" else None
        is_tie_stop = elem.attrib.get("data-ra-tie-stop", "").strip().lower() == "true"

        elements.append({
            "data_ra_id": ra_id,
            "kind": kind,
            "measure": measure,
            "onset_whole": onset_w,
            "onset_rational": onset_str,
            "measure_pos_whole": meas_pos_w,
            "duration_whole": dur_w,
            "duration_rational": dur_str,
            "voice": voice,
            "midi": midi_num,
            "grace": grace_num,
            "is_tie_stop": is_tie_stop,
        })

    return elements, textedit_count, svg_meta


def build_manifest(meta_entry: dict, svg_path: Path, midi_path: Path, lp_version: str, source_hash: str) -> dict:
    svg_elements, textedit_count, svg_meta = parse_svg_ra_elements(svg_path)
    midi_info = parse_midi_timeline(midi_path)
    q_to_sec = midi_info["q_to_sec"]
    meter_map = midi_info["meter_map"]

    events: list[dict] = []
    total_q = Fraction(0)
    voices_set: set[str] = set()

    for item in svg_elements:
        onset_q = item["onset_whole"] * 4
        dur_q = item["duration_whole"] * 4
        release_q = onset_q + dur_q
        if release_q > total_q:
            total_q = release_q

        onset_sec_f = q_to_sec(onset_q)
        release_sec_f = q_to_sec(release_q)
        dur_sec_f = max(Fraction(0), release_sec_f - onset_sec_f)

        active_meter = meter_for_quarter(meter_map, onset_q)
        beat_unit_w = Fraction(1, active_meter["denominator"])
        beat_num = float(item["measure_pos_whole"] / beat_unit_w) + 1.0

        voices_set.add(item["voice"])
        pitch_info = midi_to_pitch_info(item["midi"]) if item["midi"] is not None else None

        event_entry: dict = {
            "data_ra_id": item["data_ra_id"],
            "kind": item["kind"],
            "measure": item["measure"],
            "beat": round(beat_num, 4),
            "voice": item["voice"],
            "is_rest": item["kind"] == "rest",
            "is_grace": item["grace"] != 0,
            "onset_rational_whole": item["onset_rational"],
            "duration_rational_whole": item["duration_rational"],
            "onset_quarter_rational": fraction_pair(onset_q),
            "duration_quarter_rational": fraction_pair(dur_q),
            "onset_sec": round(float(onset_sec_f), 6),
            "duration_sec": round(float(dur_sec_f), 6),
            "onset_ms": round(float(onset_sec_f * 1000), 3),
            "release_ms": round(float(release_sec_f * 1000), 3),
            "pitch": pitch_info,
        }
        if item["is_tie_stop"]:
            event_entry["is_tie_stop"] = True
        events.append(event_entry)

    events.sort(key=lambda e: (e["onset_ms"], e["voice"], e["measure"], e["data_ra_id"]))

    # Verify MIDI alignment against SVG note attacks (excluding tie continuations, supporting unroll_measures)
    svg_notes = [e for e in events if not e["is_rest"] and not e["is_grace"]]
    unroll_measures: list[int] | None = meta_entry.get("unroll_measures")
    svg_meas_pos_by_id = {item["data_ra_id"]: item["measure_pos_whole"] for item in svg_elements}

    expected_midi_attacks: list[dict] = []
    if unroll_measures:
        # Compute quarter-note length of each source measure from meter_map
        def measure_length_q(measure_num: int) -> Fraction:
            chosen = meter_map[0]
            for m_entry in meter_map:
                if m_entry["measure"] <= measure_num:
                    chosen = m_entry
                else:
                    break
            return Fraction(chosen["numerator"] * 4, chosen["denominator"])

        events_by_measure: dict[int, list[dict]] = {}
        for ev in svg_notes:
            if ev.get("is_tie_stop"):
                continue
            events_by_measure.setdefault(ev["measure"], []).append(ev)

        q_offset = Fraction(0)
        for src_m in unroll_measures:
            for ev in events_by_measure.get(src_m, []):
                m_pos_w = svg_meas_pos_by_id.get(ev["data_ra_id"], Fraction(0))
                attack_q = q_offset + m_pos_w * 4
                expected_midi_attacks.append({
                    "onset_ms": float(q_to_sec(attack_q) * 1000),
                    "midi": ev["pitch"]["midi"] if ev["pitch"] else None,
                })
            q_offset += measure_length_q(src_m)
    else:
        for ev in svg_notes:
            if ev.get("is_tie_stop"):
                continue
            expected_midi_attacks.append({
                "onset_ms": ev["onset_ms"],
                "midi": ev["pitch"]["midi"] if ev["pitch"] else None,
            })

    midi_notes = midi_info["midi_notes"]
    max_onset_diff_ms = 0.0
    matched_midi_count = 0
    unmatched_midi_notes = 0

    remaining_expected = list(range(len(expected_midi_attacks)))
    for mn in midi_notes:
        best_pos = None
        best_diff = float("inf")
        for pos, idx in enumerate(remaining_expected):
            sn = expected_midi_attacks[idx]
            sn_midi = sn["midi"]
            if sn_midi is not None and sn_midi != mn["midi"]:
                continue
            diff = abs(sn["onset_ms"] - mn["onset_ms"])
            if diff < best_diff:
                best_diff = diff
                best_pos = pos
        if best_pos is not None and best_diff <= 2.0:
            matched_midi_count += 1
            max_onset_diff_ms = max(max_onset_diff_ms, best_diff)
            remaining_expected.pop(best_pos)
        else:
            unmatched_midi_notes += 1

    if unmatched_midi_notes > 0:
        raise ValueError(
            f"{meta_entry['id']}: MIDI alignment failed ({unmatched_midi_notes} unmatched MIDI note(s) > 2.0 ms tolerance)"
        )
    if len(midi_notes) != len(expected_midi_attacks):
        raise ValueError(
            f"{meta_entry['id']}: MIDI attack count mismatch (midi={len(midi_notes)}, expected={len(expected_midi_attacks)})"
        )

    total_duration_sec = max(
        float(q_to_sec(total_q)),
        max((e["onset_sec"] + e["duration_sec"] for e in events), default=0.0),
    )
    tempo_map = build_tempo_map_entries(midi_info["tempo_changes"], total_q)
    initial_bpm = tempo_map[0]["bpm_start"]
    svg_bytes = normalize_lf_bytes(svg_path.read_bytes())
    midi_bytes = midi_path.read_bytes()

    manifest: dict = {
        "schema_version": MANIFEST_SCHEMA_VERSION,
        "id": meta_entry["id"],
        "order": meta_entry["order"],
        "title": meta_entry["title"],
        "subtitle": meta_entry["subtitle"],
        "composer": meta_entry["composer"],
        "grade": meta_entry["grade"],
        "trimester": meta_entry["trimester"],
        "curriculum_stage": meta_entry["curriculum_stage"],
        "level_tag": meta_entry["level_tag"],
        "short_label": meta_entry.get("short_label", meta_entry["level_tag"]),
        "lilypond_version": lp_version,
        "cli_flags": MANDATORY_FLAGS,
        "source_file": f"assets/lilypond/sources/{meta_entry['source_file']}",
        "source_hash_sha256": source_hash,
        "generated_at_iso": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "assets": {
            "svg_file": f"assets/lilypond/compiled/{meta_entry['id']}.svg",
            "svg_bytes": len(svg_bytes),
            "svg_sha256": sha256_bytes(svg_bytes),
            "midi_file": f"assets/lilypond/compiled/{meta_entry['id']}.midi",
            "midi_bytes": len(midi_bytes),
            "midi_sha256": sha256_bytes(midi_bytes),
            "textedit_links": textedit_count,
            "svg_dimensions": svg_meta,
        },
        "pedagogy": meta_entry["pedagogy"],
        "score_meta": {
            "initial_bpm": initial_bpm,
            "initial_meter": {
                "numerator": meter_map[0]["numerator"],
                "denominator": meter_map[0]["denominator"],
            },
            "total_measures": max((e["measure"] for e in events), default=1),
            "total_beats_rational": fraction_pair(total_q),
            "total_duration_sec": round(total_duration_sec, 6),
            "total_duration_ms": round(total_duration_sec * 1000, 3),
            "voices": sorted(voices_set),
            "has_melodic_pitch": bool(meta_entry["pedagogy"].get("has_melodic_pitch", True)),
            "note_event_count": len(svg_notes),
            "rest_event_count": sum(1 for e in events if e["is_rest"]),
            "total_event_count": len(events),
        },
        "midi_verification": {
            "ticks_per_beat": midi_info["ticks_per_beat"],
            "midi_note_count": len(midi_notes),
            "svg_note_count": len(svg_notes),
            "matched_midi_notes": matched_midi_count,
            "unmatched_midi_notes": unmatched_midi_notes,
            "max_onset_diff_ms": round(max_onset_diff_ms, 4),
            "midi_duration_sec": round(midi_info["duration_sec"], 6),
        },
        "tempo_map": tempo_map,
        "meter_map": meter_map,
        "events": events,
    }
    if unroll_measures:
        manifest["unroll_measures"] = list(unroll_measures)
    if meta_entry.get("navigation_map"):
        manifest["navigation_map"] = list(meta_entry["navigation_map"])
    return manifest


def compile_single_score(lp_bin: Path, meta_entry: dict, source_path: Path, out_svg: Path, out_midi: Path) -> None:
    tmp_parent = LILYPOND_DIR / ".tmp_build"
    tmp_parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=str(tmp_parent)) as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        tmp_base = tmp_dir / meta_entry["id"]
        cmd = [
            str(lp_bin),
            *MANDATORY_FLAGS,
            "-I",
            str(INCLUDES_DIR),
            "-o",
            str(tmp_base),
            str(source_path),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode != 0:
            raise RuntimeError(
                f"LilyPond failed for {meta_entry['id']} (exit {proc.returncode}):\n"
                f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
            )

        svg_candidates = sorted(tmp_dir.glob(f"{meta_entry['id']}*.svg"))
        if not svg_candidates:
            raise RuntimeError(f"LilyPond produced no SVG for {meta_entry['id']}")
        if len(svg_candidates) > 1:
            raise RuntimeError(
                f"LilyPond produced {len(svg_candidates)} SVG pages for {meta_entry['id']} "
                f"({[p.name for p in svg_candidates]}); expected single-page SVG."
            )

        midi_candidates = sorted(list(tmp_dir.glob(f"{meta_entry['id']}*.mid")) + list(tmp_dir.glob(f"{meta_entry['id']}*.midi")))
        if not midi_candidates:
            raise RuntimeError(f"LilyPond produced no MIDI for {meta_entry['id']}")

        out_svg.write_bytes(normalize_lf_bytes(svg_candidates[0].read_bytes()))
        shutil.copyfile(midi_candidates[0], out_midi)


def verify_existing_score(meta_entry: dict) -> dict:
    score_id = meta_entry["id"]
    svg_path = COMPILED_DIR / f"{score_id}.svg"
    midi_path = COMPILED_DIR / f"{score_id}.midi"
    manifest_path = COMPILED_DIR / f"{score_id}.ra-manifest.json"
    source_path = SOURCES_DIR / meta_entry["source_file"]

    for p in (svg_path, midi_path, manifest_path, source_path):
        if not p.is_file():
            raise FileNotFoundError(f"Missing required artifact for {score_id}: {p}")

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    expected_hash = compute_source_hash(meta_entry, source_path, manifest["lilypond_version"])
    if manifest["source_hash_sha256"] != expected_hash:
        raise ValueError(f"{score_id}: SHA-256 source hash mismatch (stale compiled artifact; run npm run score:build)")

    svg_elements, textedit_count, _ = parse_svg_ra_elements(svg_path)
    if textedit_count != 0:
        raise ValueError(f"{score_id}: SVG contains {textedit_count} textedit:// links")

    svg_ids = {el["data_ra_id"] for el in svg_elements}
    manifest_ids = {ev["data_ra_id"] for ev in manifest["events"]}
    if svg_ids != manifest_ids:
        only_svg = sorted(svg_ids - manifest_ids)[:5]
        only_man = sorted(manifest_ids - svg_ids)[:5]
        raise ValueError(
            f"{score_id}: 1:1 data-ra-id mismatch (only_svg={only_svg}, only_manifest={only_man})"
        )

    if sha256_text_file(svg_path) != manifest["assets"]["svg_sha256"]:
        raise ValueError(f"{score_id}: SVG SHA-256 mismatch")
    if sha256_bytes(midi_path.read_bytes()) != manifest["assets"]["midi_sha256"]:
        raise ValueError(f"{score_id}: MIDI SHA-256 mismatch")
    if manifest["midi_verification"]["unmatched_midi_notes"] != 0:
        raise ValueError(f"{score_id}: unmatched MIDI notes present")
    if manifest["midi_verification"]["max_onset_diff_ms"] > 2.0:
        raise ValueError(f"{score_id}: MIDI onset drift > 2.0 ms")

    return manifest


def write_catalog(manifests: list[dict], lp_version: str) -> None:
    ordered = sorted(manifests, key=lambda m: m["order"])
    catalog = {
        "schema_version": MANIFEST_SCHEMA_VERSION,
        "lilypond_version": lp_version,
        "cli_flags": MANDATORY_FLAGS,
        "score_count": len(ordered),
        "scores": [
            {
                "id": m["id"],
                "order": m["order"],
                "title": m["title"],
                "subtitle": m["subtitle"],
                "grade": m["grade"],
                "trimester": m["trimester"],
                "level_tag": m["level_tag"],
                "short_label": m["short_label"],
                "svg_file": m["assets"]["svg_file"],
                "midi_file": m["assets"]["midi_file"],
                "manifest_file": f"assets/lilypond/compiled/{m['id']}.ra-manifest.json",
                "source_hash_sha256": m["source_hash_sha256"],
                "svg_bytes": m["assets"]["svg_bytes"],
                "midi_bytes": m["assets"]["midi_bytes"],
                "total_event_count": m["score_meta"]["total_event_count"],
                "note_event_count": m["score_meta"]["note_event_count"],
                "total_duration_sec": m["score_meta"]["total_duration_sec"],
                "voices": m["score_meta"]["voices"],
                "max_onset_diff_ms": m["midi_verification"]["max_onset_diff_ms"],
                "textedit_links": m["assets"]["textedit_links"],
            }
            for m in ordered
        ],
    }
    write_text_lf(CATALOG_PATH, json.dumps(catalog, indent=2, ensure_ascii=False) + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(description="Build or verify RhythmAcademy LilyPond 2.26.0 AOT assets")
    parser.add_argument("--check", action="store_true", help="Verify existing artifacts without invoking LilyPond")
    parser.add_argument("--force", action="store_true", help="Force recompilation ignoring SHA-256 cache")
    parser.add_argument("--score", type=str, default=None, help="Compile or check a single score ID")
    args = parser.parse_args()

    if not SCORES_META_PATH.is_file():
        print(f"ERROR: missing {SCORES_META_PATH}", file=sys.stderr)
        return 1

    all_meta = json.loads(SCORES_META_PATH.read_text(encoding="utf-8"))
    if args.score:
        selected = [m for m in all_meta if m["id"] == args.score]
        if not selected:
            print(f"ERROR: unknown score id {args.score!r}", file=sys.stderr)
            return 1
    else:
        selected = all_meta

    if args.check:
        verified: list[dict] = []
        for meta in selected:
            m = verify_existing_score(meta)
            verified.append(m)
            print(
                f"OK [check] {meta['id']}: {m['score_meta']['total_event_count']} eventos "
                f"({m['score_meta']['note_event_count']} notas, {m['score_meta']['rest_event_count']} silencios) · "
                f"0 textedit:// · max_midi_diff={m['midi_verification']['max_onset_diff_ms']:.3f} ms"
            )
        print(f"VERIFIED: {len(verified)}/{len(selected)} LilyPond AOT score(s) passed integrity checks.")
        return 0

    lp_bin = resolve_lilypond_binary()
    if lp_bin is None:
        print(
            "ERROR: GNU LilyPond 2.26.0 binary not found. Set LILYPOND_BIN or install locally.",
            file=sys.stderr,
        )
        return 1
    lp_version = get_lilypond_version(lp_bin)
    print(f"Using LilyPond {lp_version} at: {lp_bin}")

    COMPILED_DIR.mkdir(parents=True, exist_ok=True)
    built_count = 0
    cached_count = 0
    manifests: list[dict] = []

    for meta in all_meta:
        score_id = meta["id"]
        source_path = SOURCES_DIR / meta["source_file"]
        out_svg = COMPILED_DIR / f"{score_id}.svg"
        out_midi = COMPILED_DIR / f"{score_id}.midi"
        out_manifest = COMPILED_DIR / f"{score_id}.ra-manifest.json"

        should_process = args.score is None or args.score == score_id
        source_hash = compute_source_hash(meta, source_path, lp_version)

        if should_process:
            cache_hit = False
            if not args.force and out_svg.is_file() and out_midi.is_file() and out_manifest.is_file():
                try:
                    existing = json.loads(out_manifest.read_text(encoding="utf-8"))
                    svg_raw_bytes = out_svg.read_bytes()
                    if (
                        b"\r\n" not in svg_raw_bytes
                        and existing.get("source_hash_sha256") == source_hash
                        and existing.get("assets", {}).get("svg_sha256") == sha256_text_file(out_svg)
                        and existing.get("assets", {}).get("midi_sha256") == sha256_bytes(out_midi.read_bytes())
                    ):
                        cache_hit = True
                        manifests.append(existing)
                        cached_count += 1
                        print(f"CACHE [hit] {score_id} ({source_hash[:12]})")
                except (json.JSONDecodeError, KeyError, OSError):
                    cache_hit = False

            if not cache_hit:
                compile_single_score(lp_bin, meta, source_path, out_svg, out_midi)
                manifest = build_manifest(meta, out_svg, out_midi, lp_version, source_hash)
                write_text_lf(out_manifest, json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
                manifests.append(manifest)
                built_count += 1
                print(
                    f"BUILT [aot] {score_id}: SVG {manifest['assets']['svg_bytes']} B · "
                    f"MIDI {manifest['assets']['midi_bytes']} B · "
                    f"{manifest['score_meta']['total_event_count']} eventos · "
                    f"diff={manifest['midi_verification']['max_onset_diff_ms']:.3f} ms · "
                    f"sha={source_hash[:12]}"
                )
        elif out_manifest.is_file():
            manifests.append(json.loads(out_manifest.read_text(encoding="utf-8")))

    # Clean temp build dir if present
    tmp_parent = LILYPOND_DIR / ".tmp_build"
    if tmp_parent.is_dir():
        shutil.rmtree(tmp_parent, ignore_errors=True)

    write_catalog(manifests, lp_version)
    print(f"DONE: {built_count} compiled, {cached_count} cached, {len(manifests)} total in catalog.json.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

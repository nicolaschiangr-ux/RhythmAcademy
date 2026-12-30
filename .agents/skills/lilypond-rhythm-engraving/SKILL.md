---
name: lilypond-rhythm-engraving
description: >-
  Compiles, inspects, and validates GNU LilyPond 2.26.0 scores, Scheme engravers,
  SVG output-attributes metadata, and dual layout/MIDI artifacts for
  RhythmAcademy using the local SQLite FTS5 docs index without loading raw PDFs.
  Use when authoring or debugging .ly/.ily files, musicxml2ly conversions,
  convert-ly migrations, or Scheme translators.
---

# LilyPond 2.26.0 Rhythm Engraving Workflow

## Local Resources (zero PDF bloat)
- **FTS5 Docs Index (3,380 pp.):** `C:\Users\Nico Chiang\Downloads\lilypond\.lilypond-docs-index\lilypond_docs.sqlite`
- **Query wrapper:** [query_lilypond_docs.py](./scripts/query_lilypond_docs.py)
- **CLI reference:** [cli_2_26_0.md](./references/cli_2_26_0.md)
- **Scheme SVG metadata recipe:** [svg_metadata_scheme.md](./references/svg_metadata_scheme.md)
- **Local binary (no global PATH changes):** resolve `LILYPOND_BIN` or `C:\Users\Nico Chiang\Downloads\lilypond-2.26.0-mingw-x86_64\lilypond-2.26.0\bin\lilypond.exe`.

## Procedure
1. **Verify syntax / grob / Scheme APIs** via FTS5 before editing `.ly` or `.ily`:
   ```powershell
   C:\Python315\python.exe .agents/skills/lilypond-rhythm-engraving/scripts/query_lilypond_docs.py --search "output-attributes" --limit 5
   ```
2. **Author `.ly` deterministically**: start with `\version "2.26.0"`, use `\fixed c'`, prefix custom includes with `ra_`, keep `\layout` folded and `\unfoldRepeats` inside `\midi`, and inject `output-attributes` (`data-ra-id`, `data-ra-measure`, `data-ra-onset`, `data-ra-grace`).
3. **Compile SVG + MIDI strictly**:
   ```powershell
   $lp = if ($env:LILYPOND_BIN) { $env:LILYPOND_BIN } else { "C:\Users\Nico Chiang\Downloads\lilypond-2.26.0-mingw-x86_64\lilypond-2.26.0\bin\lilypond.exe" }
   & $lp -dbackend=svg --svg -dno-point-and-click -dwarning-as-error -o out_score score.ly
   ```
   - Never pass `-dsafe` (removed in `2.23.12`).
   - Never use `-dbackend=cairo --svg` for interactive SVGs (drops `output-attributes`).
   - For `musicxml2ly.py`, always use the bundle's `bin\python.exe` (`3.14.3`), never system Python `3.15.0`.
4. **Validate outputs**: parse SVG with XML DOM (confirm unique `data-ra-id`, valid `num/den` `data-ra-onset`, zero `textedit://`) and verify `.mid` event count/length with `mido`.

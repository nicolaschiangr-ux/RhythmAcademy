#!/usr/bin/env python3
"""Generate crisp, minimalist editorial multi-resolution desktop icons for RhythmAcademy.

Outputs into src-tauri/icons/:
  - 32x32.png       (32x32 RGBA)
  - 128x128.png     (128x128 RGBA)
  - 128x128@2x.png  (256x256 RGBA)
  - icon.png        (512x512 RGBA)
  - icon.ico        (multi-size Windows ICO: 16, 24, 32, 48, 64, 128, 256)
  - icon.icns       (Apple ICNS packing PNG chunks: icp4, icp5, icp6, ic07, ic08, ic09)
"""

from __future__ import annotations

import io
from pathlib import Path
import struct

from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = REPO_ROOT / "src-tauri" / "icons"

INK = (17, 17, 17, 255)          # #111111
WHITE = (255, 255, 255, 255)     # #FFFFFF
ACCENT = (14, 96, 39, 255)       # #0E6027 WCAG AAA pulse accent
SUBTLE_LINE = (255, 255, 255, 58)


def render_master_icon(size: int = 1024) -> Image.Image:
    """Render a high-contrast geometric RhythmAcademy emblem at 1024x1024."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Outer rounded square background (#111111)
    pad = int(size * 0.04)
    radius = int(size * 0.20)
    draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=radius,
        fill=INK,
    )

    # Inner editorial hairline frame
    inner_pad = int(size * 0.11)
    inner_radius = int(size * 0.14)
    draw.rounded_rectangle(
        [inner_pad, inner_pad, size - inner_pad, size - inner_pad],
        radius=inner_radius,
        outline=WHITE,
        width=max(8, int(size * 0.014)),
    )

    # Three subtle horizontal staff lines in the center-lower area
    line_left = int(size * 0.21)
    line_right = int(size * 0.79)
    line_w = max(4, int(size * 0.008))
    for y_frac in (0.44, 0.56, 0.68):
        y = int(size * y_frac)
        draw.line([(line_left, y), (line_right, y)], fill=SUBTLE_LINE, width=line_w)

    # Precision geometric beamed eighth-notes + metronome apex
    stem_w = max(12, int(size * 0.048))
    left_stem_x = int(size * 0.385)
    right_stem_x = int(size * 0.665)
    left_top_y = int(size * 0.305)
    right_top_y = int(size * 0.255)
    left_bot_y = int(size * 0.66)
    right_bot_y = int(size * 0.61)

    # Beam connecting the two stems (slight upward editorial slope)
    beam_h = int(size * 0.088)
    beam_poly = [
        (left_stem_x - stem_w // 2, left_top_y),
        (right_stem_x + stem_w // 2, right_top_y),
        (right_stem_x + stem_w // 2, right_top_y + beam_h),
        (left_stem_x - stem_w // 2, left_top_y + beam_h),
    ]
    draw.polygon(beam_poly, fill=WHITE)

    # Left & right vertical stems
    draw.rectangle(
        [left_stem_x - stem_w // 2, left_top_y + int(beam_h * 0.4), left_stem_x + stem_w // 2, left_bot_y],
        fill=WHITE,
    )
    draw.rectangle(
        [right_stem_x - stem_w // 2, right_top_y + int(beam_h * 0.4), right_stem_x + stem_w // 2, right_bot_y],
        fill=WHITE,
    )

    # Crisp elliptical noteheads (tilted slightly using a local rotated layer)
    def draw_notehead(cx: int, cy: int) -> None:
        nw = int(size * 0.205)
        nh = int(size * 0.145)
        layer_sz = int(size * 0.32)
        layer = Image.new("RGBA", (layer_sz, layer_sz), (0, 0, 0, 0))
        ld = ImageDraw.Draw(layer)
        lx0 = (layer_sz - nw) // 2
        ly0 = (layer_sz - nh) // 2
        ld.ellipse([lx0, ly0, lx0 + nw, ly0 + nh], fill=WHITE)
        rotated = layer.rotate(18, resample=Image.Resampling.BICUBIC)
        img.alpha_composite(rotated, (cx - layer_sz // 2, cy - layer_sz // 2))

    draw_notehead(left_stem_x - int(size * 0.068), left_bot_y)
    draw_notehead(right_stem_x - int(size * 0.068), right_bot_y)

    # Subtle WCAG AAA green pulse indicator dot (top-right inside frame)
    dot_r = int(size * 0.056)
    dot_cx = int(size * 0.775)
    dot_cy = int(size * 0.765)
    # White halo for crisp legibility at 16x16 and 32x32
    halo_r = dot_r + max(4, int(size * 0.018))
    draw.ellipse([dot_cx - halo_r, dot_cy - halo_r, dot_cx + halo_r, dot_cy + halo_r], fill=WHITE)
    draw.ellipse([dot_cx - dot_r, dot_cy - dot_r, dot_cx + dot_r, dot_cy + dot_r], fill=ACCENT)

    return img


def encode_png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def write_icns(master: Image.Image, out_path: Path) -> None:
    """Build a valid Apple ICNS container embedding PNG chunks."""
    chunks = [
        (b"icp4", 16),
        (b"icp5", 32),
        (b"icp6", 64),
        (b"ic07", 128),
        (b"ic08", 256),
        (b"ic09", 512),
    ]
    body = bytearray()
    for ostype, dim in chunks:
        resized = master.resize((dim, dim), Image.Resampling.LANCZOS)
        png_bytes = encode_png_bytes(resized)
        body.extend(struct.pack(">4sI", ostype, 8 + len(png_bytes)))
        body.extend(png_bytes)

    total_len = 8 + len(body)
    header = struct.pack(">4sI", b"icns", total_len)
    out_path.write_bytes(header + bytes(body))


def main() -> int:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    master = render_master_icon(1024)

    png_targets = [
        ("32x32.png", 32),
        ("128x128.png", 128),
        ("128x128@2x.png", 256),
        ("icon.png", 512),
    ]
    for filename, dim in png_targets:
        resized = master.resize((dim, dim), Image.Resampling.LANCZOS)
        out_path = ICONS_DIR / filename
        out_path.write_bytes(encode_png_bytes(resized))
        print(f"WROTE {out_path.name}: {dim}x{dim} ({out_path.stat().st_size} B)")

    ico_path = ICONS_DIR / "icon.ico"
    ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    master.save(ico_path, format="ICO", sizes=ico_sizes)
    print(f"WROTE {ico_path.name}: {len(ico_sizes)} sizes ({ico_path.stat().st_size} B)")

    icns_path = ICONS_DIR / "icon.icns"
    write_icns(master, icns_path)
    print(f"WROTE {icns_path.name}: 6 PNG chunks ({icns_path.stat().st_size} B)")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

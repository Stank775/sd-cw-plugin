"""Generates the PNG icons used by the CharacterWorks Grid Stream Deck plugin.

Usage (from the repository root):
    python scripts/make_icons.py

Requires Pillow. The generated icons are checked into the plugin folder, so this
script is only needed when the artwork changes.
"""

from __future__ import annotations

import os
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent.parent
PLUGIN = ROOT / "com.sdcwplugs.cwgrid.sdPlugin" / "imgs"
SUPERSAMPLE = 4

PALETTE = {
    "magenta": "#FF4DDB",
    "yellow": "#FFE24D",
    "cyan": "#4DE3FF",
    "red": "#FF4D5E",
    "green": "#4DF0B0",
    "violet": "#8C7DFF",
}

TILE_COLORS = [
    ["magenta", "yellow", "cyan"],
    ["red", "green", "violet"],
    ["cyan", "magenta", "yellow"],
]


def rgba(hex_color: str, alpha: int = 255) -> tuple[int, int, int, int]:
    value = hex_color.lstrip("#")
    return (int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16), alpha)


def vertical_gradient(size: int, top: str, bottom: str) -> Image.Image:
    """Creates a full-resolution vertical gradient."""
    pixel_size = size * SUPERSAMPLE
    top_rgb = rgba(top)[:3]
    bottom_rgb = rgba(bottom)[:3]
    gradient = Image.new("RGB", (pixel_size, pixel_size), top_rgb)
    draw = ImageDraw.Draw(gradient)
    for y in range(pixel_size):
        ratio = y / max(1, pixel_size - 1)
        color = tuple(round(top_rgb[i] + (bottom_rgb[i] - top_rgb[i]) * ratio) for i in range(3))
        draw.line((0, y, pixel_size, y), fill=color)
    return gradient.convert("RGBA")


def rounded_mask(size: int, radius: float) -> Image.Image:
    pixel_size = size * SUPERSAMPLE
    mask = Image.new("L", (pixel_size, pixel_size), 0)
    draw = ImageDraw.Draw(mask)
    inset = round(pixel_size * 0.025)
    draw.rounded_rectangle(
        (inset, inset, pixel_size - inset, pixel_size - inset),
        radius=round(pixel_size * radius),
        fill=255,
    )
    return mask


def draw_grid_mark(
    draw: ImageDraw.ImageDraw,
    pixel_size: int,
    left: float,
    top: float,
    span: float,
    gap_ratio: float = 0.065,
    radius_ratio: float = 0.18,
    colors: list[list[str]] | None = None,
    include_play: bool = True,
) -> None:
    colors = colors or TILE_COLORS
    rows = len(colors)
    cols = len(colors[0])
    left_px = left * pixel_size
    top_px = top * pixel_size
    span_px = span * pixel_size
    gap = span_px * gap_ratio
    tile_w = (span_px - gap * (cols - 1)) / cols
    tile_h = (span_px - gap * (rows - 1)) / rows
    radius = min(tile_w, tile_h) * radius_ratio

    for row in range(rows):
        for col in range(cols):
            x0 = left_px + col * (tile_w + gap)
            y0 = top_px + row * (tile_h + gap)
            draw.rounded_rectangle(
                (x0, y0, x0 + tile_w, y0 + tile_h),
                radius=radius,
                fill=rgba(PALETTE[colors[row][col]]),
            )

    if include_play:
        center_x = left_px + span_px / 2
        center_y = top_px + span_px / 2
        triangle_w = tile_w * 0.34
        triangle_h = tile_h * 0.42
        points = [
            (center_x - triangle_w * 0.42, center_y - triangle_h * 0.5),
            (center_x - triangle_w * 0.42, center_y + triangle_h * 0.5),
            (center_x + triangle_w * 0.58, center_y),
        ]
        draw.polygon(points, fill=(13, 16, 22, 255))


def save_icon(image: Image.Image, path: Path, size: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    resized = image.resize((size, size), Image.Resampling.LANCZOS)
    resized.save(path, format="PNG", optimize=True)


def make_plugin_icon(size: int) -> Image.Image:
    pixel_size = size * SUPERSAMPLE
    base = vertical_gradient(size, "#252B37", "#0C0F15")
    mask = rounded_mask(size, radius=0.22)
    base.putalpha(mask)
    draw = ImageDraw.Draw(base)
    inset = round(pixel_size * 0.025)
    draw.rounded_rectangle(
        (inset, inset, pixel_size - inset, pixel_size - inset),
        radius=round(pixel_size * 0.22),
        outline=(255, 255, 255, 34),
        width=max(1, round(pixel_size * 0.006)),
    )

    # A soft top highlight gives the dark tile some depth.
    highlight = Image.new("RGBA", (pixel_size, pixel_size), (0, 0, 0, 0))
    highlight_draw = ImageDraw.Draw(highlight)
    highlight_draw.ellipse(
        (
            round(pixel_size * 0.10),
            round(-pixel_size * 0.42),
            round(pixel_size * 0.90),
            round(pixel_size * 0.39),
        ),
        fill=(255, 255, 255, 22),
    )
    base = Image.alpha_composite(base, highlight)
    base.putalpha(mask)
    draw = ImageDraw.Draw(base)

    draw_grid_mark(draw, pixel_size, left=0.215, top=0.235, span=0.57)
    return base


def make_action_icon(size: int) -> Image.Image:
    pixel_size = size * SUPERSAMPLE
    base = Image.new("RGBA", (pixel_size, pixel_size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(base)
    draw.rounded_rectangle(
        (0, 0, pixel_size - 1, pixel_size - 1),
        radius=round(pixel_size * 0.23),
        fill=rgba("#141820"),
    )
    draw.rounded_rectangle(
        (
            round(pixel_size * 0.035),
            round(pixel_size * 0.035),
            round(pixel_size * 0.965),
            round(pixel_size * 0.965),
        ),
        radius=round(pixel_size * 0.20),
        outline=(255, 255, 255, 30),
        width=max(1, round(pixel_size * 0.018)),
    )
    # A 2x2 mark stays legible at the 20 px action-list size.
    draw_grid_mark(
        draw,
        pixel_size,
        left=0.16,
        top=0.16,
        span=0.68,
        gap_ratio=0.09,
        radius_ratio=0.24,
        colors=[["magenta", "cyan"], ["yellow", "green"]],
        include_play=False,
    )
    return base


def make_category_icon(size: int) -> Image.Image:
    pixel_size = size * SUPERSAMPLE
    base = Image.new("RGBA", (pixel_size, pixel_size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(base)
    draw.rounded_rectangle(
        (0, 0, pixel_size - 1, pixel_size - 1),
        radius=round(pixel_size * 0.22),
        fill=rgba("#151922"),
    )
    draw_grid_mark(
        draw,
        pixel_size,
        left=0.14,
        top=0.14,
        span=0.72,
        gap_ratio=0.08,
        radius_ratio=0.25,
        include_play=False,
    )
    return base


def find_font(size_px: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        os.environ.get("CWGRID_ICON_FONT", ""),
        r"C:\Windows\Fonts\msyhbd.ttc",
        r"C:\Windows\Fonts\msyh.ttc",
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    ]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            try:
                return ImageFont.truetype(candidate, size_px)
            except OSError:
                continue
    return ImageFont.load_default()


def make_default_key(size: int) -> Image.Image:
    pixel_size = size * SUPERSAMPLE
    base = vertical_gradient(size, "#33363F", "#1B1D23")
    draw = ImageDraw.Draw(base)

    # A faint gloss across the upper portion.
    gloss = Image.new("RGBA", (pixel_size, pixel_size), (0, 0, 0, 0))
    gloss_draw = ImageDraw.Draw(gloss)
    gloss_draw.polygon(
        [(0, 0), (pixel_size, 0), (pixel_size, pixel_size * 0.28), (0, pixel_size * 0.44)],
        fill=(255, 255, 255, 18),
    )
    base = Image.alpha_composite(base, gloss)
    draw = ImageDraw.Draw(base)

    strip_height = round(pixel_size * 14 / 144)
    segments = [("magenta", 0.0, 0.38), ("cyan", 0.38, 0.77), ("yellow", 0.77, 1.0)]
    for color_name, start, end in segments:
        draw.rectangle(
            (round(pixel_size * start), 0, round(pixel_size * end), strip_height),
            fill=rgba(PALETTE[color_name]),
        )
    border = max(1, round(pixel_size * 2 / 144))
    draw.rectangle(
        (border // 2, border // 2, pixel_size - 1 - border // 2, pixel_size - 1 - border // 2),
        outline=(255, 255, 255, 26),
        width=border,
    )

    font_size = max(10, round(pixel_size * 25 / 144))
    font = find_font(font_size)
    lines = ["选择", "按钮"]
    line_height = round(font_size * 1.28)
    available_top = strip_height
    total_height = line_height * len(lines)
    start_y = available_top + (pixel_size - available_top - total_height) / 2
    for index, line in enumerate(lines):
        box = draw.textbbox((0, 0), line, font=font)
        text_w = box[2] - box[0]
        text_h = box[3] - box[1]
        x = (pixel_size - text_w) / 2 - box[0]
        line_top = start_y + index * line_height
        y = line_top + (line_height - text_h) / 2 - box[1]
        draw.text((x, y), line, font=font, fill=(245, 247, 250, 255))
    return base


def main() -> None:
    save_icon(make_plugin_icon(288), PLUGIN / "plugin" / "marketplace.png", 288)
    save_icon(make_plugin_icon(512), PLUGIN / "plugin" / "marketplace@2x.png", 512)
    save_icon(make_category_icon(28), PLUGIN / "plugin" / "category-icon.png", 28)
    save_icon(make_category_icon(56), PLUGIN / "plugin" / "category-icon@2x.png", 56)
    save_icon(make_action_icon(20), PLUGIN / "actions" / "trigger" / "icon.png", 20)
    save_icon(make_action_icon(40), PLUGIN / "actions" / "trigger" / "icon@2x.png", 40)
    save_icon(make_default_key(72), PLUGIN / "actions" / "trigger" / "key.png", 72)
    save_icon(make_default_key(144), PLUGIN / "actions" / "trigger" / "key@2x.png", 144)
    print(f"Icons written to {PLUGIN}")


if __name__ == "__main__":
    main()

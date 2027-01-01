#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["Pillow>=11"]
# ///
"""
Share cards for mrkaran.dev.

Letters each published post's title over one of the prints in scripts/og, unless the post sets its own
og_preview_img. Drafts wait, because a card in static is public whether or not its post is. The prints come off the same blocks as the site: the country follows the post's tags,
as it does on the page, and the hour is picked by the post's name. Also makes the one card that every
other page shares.
"""

import hashlib
import json
import re
import tomllib
from concurrent.futures import ProcessPoolExecutor
from itertools import combinations
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
PRINTS = ROOT / "scripts" / "og"
OUT = ROOT / "static" / "images" / "og"
CACHE = ROOT / ".og_cache.json"
CACHE_VERSION = 4

NAME, SITE = "Karan Sharma", "mrkaran.dev"
CREAM = "#fff3d9"
# The side of the letters, in the darkest ink of each hour.
HOURS = {"afternoon": "#16305f", "dusk": "#2b1b4f", "night": "#060922"}

# Keep in step with templates/components/region.html.
REGIONS = [
    ("ladakh", r"(^|,)(travel|roadtrip|life|personal|music|thoughts|rant)(,|$)"),
    ("desert", r"nomad|kubernetes|docker"),
    ("ghats", r"networking|dns|wireguard|tailscale|vector"),
    ("hills", r"golang|programming|python|shell|oss|clickhouse|postgres"),
]


def font(name: str, size: int, weight: int | None = None) -> ImageFont.FreeTypeFont:
    f = ImageFont.truetype(ROOT / "static" / "fonts" / f"{name}-latin.woff2", size)
    if weight:
        f.set_variation_by_axes([weight, 100])
    return f


def region_of(page: dict) -> str:
    tags = ",".join(page.get("taxonomies", {}).get("tags", [])).lower()
    chosen = page.get("extra", {}).get("region")
    return chosen or next((r for r, words in REGIONS if re.search(words, tags)), "city")


def set_lines(text: str, wide: int, tall: int) -> tuple[ImageFont.FreeTypeFont, list[str]]:
    """The largest lettering that fits, broken into the most even lines."""
    words = re.sub(r" ([-–|]) ", "\u00a0\\1 ", text).split(" ")  # a dash stays with the word before it
    for size in range(128, 40, -4):
        f = font("shrikhand", size)
        for n in range(1, min(4, len(words)) + 1):
            if n * size * 1.04 > tall:
                break
            splits = ([0, *cut, len(words)] for cut in combinations(range(1, len(words)), n - 1))
            sets = [[" ".join(words[a:b]).replace("\u00a0", " ") for a, b in zip(s, s[1:])] for s in splits]
            best = min(sets, key=lambda lines: max(f.getlength(line) for line in lines))
            if max(f.getlength(line) for line in best) <= wide:
                return f, best
    return f, best


def draw_title(card: Image.Image, title: str, side: str) -> None:
    """Sign writing: a cream face, an outline and a solid side, on a slight climb."""
    k = 2  # drawn at twice the size, so the slant stays smooth
    f, lines = set_lines(title, 1060, 316)
    size, big = f.size, font("shrikhand", f.size * k)
    deep, step = max(4, round(size * 0.062)) * k, round(size * 1.02) * k
    layer = Image.new("RGBA", (card.width * k, (step * len(lines)) + size * k), side + "00")
    pen = ImageDraw.Draw(layer)
    for i, line in enumerate(lines):
        x, y = 40 * k, round(size * 0.12) * k + i * step
        for d in range(deep, -1, -1):
            pen.text((x + d, y + d), line, font=big, fill=side, stroke_width=2 * k, stroke_fill=side)
        pen.text((x, y), line, font=big, fill=CREAM)
    layer = layer.rotate(2, Image.Resampling.BICUBIC, center=(0, layer.height))
    layer = layer.resize((card.width, layer.height // k), Image.Resampling.LANCZOS)
    card.paste(layer, (24, 96), layer)


def make_card(title: str, region: str, hour: str, path: Path) -> None:
    with Image.open(PRINTS / f"{region}-{hour}.webp") as print_:
        card = print_.convert("RGB")
    pen = ImageDraw.Draw(card)
    if title != NAME:
        pen.text((62, 84), NAME, font=font("shrikhand", 34), fill=CREAM, anchor="ls")
    pen.text((card.width - 62, 82), SITE, font=font("anek", 30, 700), fill="#ffffff", anchor="rs")
    draw_title(card, title, HOURS[hour])
    # A print has few inks, so it survives a palette and stays small. The seal is counted many times over
    # when choosing the palette, or its red would lose out to all that grass.
    sample = Image.new("RGB", (card.width, card.height + 340))
    sample.paste(card, (0, 0))
    sample.paste(card.crop((card.width - 112, card.height - 90, card.width - 36, card.height - 14)).resize((card.width, 340)), (0, card.height))
    palette = sample.quantize(200, dither=Image.Dither.NONE)
    card.quantize(palette=palette, dither=Image.Dither.NONE).save(path, "PNG", optimize=True)


def main() -> None:
    print("Generating OG images...")
    OUT.mkdir(parents=True, exist_ok=True)
    cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}
    cards = [("site", NAME, "city", "dusk")]
    custom = kept = 0
    marks, todo = {}, []

    for post in sorted((ROOT / "content" / "posts").glob("*.md")):
        front = re.match(r"^\+\+\+\s*\n(.*?)\n\+\+\+", post.read_text(), re.DOTALL)
        page = tomllib.loads(front.group(1)) if front else {}
        if post.name == "_index.md" or not page.get("title") or page.get("draft"):
            continue
        if page.get("extra", {}).get("og_preview_img"):
            custom += 1
            continue
        pick = int(hashlib.sha256(post.stem.encode()).hexdigest(), 16) % len(HOURS)
        cards.append((page.get("slug", post.stem), page["title"], region_of(page), list(HOURS)[pick]))

    for slug, title, region, hour in cards:
        path = OUT / f"{slug}.png"
        key = str(path.relative_to(ROOT))
        marks[key] = hashlib.sha256(f"{CACHE_VERSION}:{title}:{region}:{hour}".encode()).hexdigest()[:16]
        if path.exists() and cache.get(key) == marks[key]:
            kept += 1
            continue
        print(f"  Generating: {path.name}")
        todo.append((title, region, hour, path))

    if todo:
        with ProcessPoolExecutor() as pool:
            list(pool.map(make_card, *zip(*todo)))

    CACHE.write_text(json.dumps(marks, indent=2))
    print(f"Done: {len(todo)} generated, {custom} have custom images, {kept} cached")


if __name__ == "__main__":
    main()

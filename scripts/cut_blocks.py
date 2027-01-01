#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy>=2", "scipy>=1.14", "numba>=0.61", "Pillow>=11.3"]
# ///
"""
Cut the blocks the site prints its landscapes from, and the paper it prints them on.

    uv run scripts/cut_blocks.py                          everything
    uv run scripts/cut_blocks.py ladakh-mid washi         just these
    uv run scripts/cut_blocks.py --out /tmp/blocks        somewhere else

Only needed after changing scripts/blocks: the results are kept in static/print. Each block is
one greyscale AVIF with its six plates stacked top to bottom, and a half-size copy for small screens.
"""

import argparse
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

from blocks.landscapes import BLOCKS, PLATES
from blocks.paper import washi

PRINTS = Path(__file__).resolve().parent.parent / "static" / "print"
FOREST = {"ghats-far", "ghats-mid", "hills-mid"}           # so busy that a lower quality doesn't show


def stack(plates):
    w, h = plates[0].size
    sheet = Image.new("L", (w, h * len(plates)))
    for i, plate in enumerate(plates):
        sheet.paste(plate, (0, i * h))
    return sheet


def cut(name, out):
    path = out / f"{name}.avif"
    if name == "washi":
        washi().save(path, quality=44)
        return path
    block = BLOCKS[name]()
    plates = [Image.fromarray((np.clip(block[k], 0, 1) * 255 + 0.5).astype(np.uint8)) for k in PLATES]
    w, h = plates[0].size
    quality = 40 if name in FOREST else 48
    stack(plates).save(path, quality=quality, speed=7, max_threads=2)
    half = [p.resize((w // 2, h // 2), Image.LANCZOS) for p in plates]
    stack(half).save(out / "half" / path.name, quality=quality - 4, speed=7, max_threads=2)
    return path


def main():
    names = [*BLOCKS, "washi"]
    parser = argparse.ArgumentParser(description="Cut the blocks the site prints from.")
    parser.add_argument("names", nargs="*", metavar="NAME", help=f"any of: {', '.join(names)}")
    parser.add_argument("--out", type=Path, default=PRINTS)
    args = parser.parse_args()
    if unknown := set(args.names) - set(names):
        parser.error(f"no such block: {', '.join(sorted(unknown))}")
    (args.out / "half").mkdir(parents=True, exist_ok=True)
    chosen = args.names or names
    with ProcessPoolExecutor(min(8, len(chosen))) as pool:
        for path in pool.map(cut, chosen, [args.out] * len(chosen)):
            print(f"{path.stat().st_size // 1024:5} KB  {path}", flush=True)


if __name__ == "__main__":
    main()

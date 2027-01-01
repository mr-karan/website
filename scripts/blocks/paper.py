"""Handmade paper: long kozo fibres and a little unevenness, as a tile that darkens and lightens."""

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter

N, SCALE = 512, 2


def fibres(rng, count, shortest, longest, width, level):
    im = Image.new("L", (N * SCALE, N * SCALE), 0)
    draw = ImageDraw.Draw(im)
    for _ in range(count):
        x, y, a = rng.uniform(0, N), rng.uniform(0, N), rng.uniform(0, 2 * np.pi)
        steps = int(rng.uniform(shortest, longest) / 5)
        bend = rng.normal(0, 0.05)
        points = [(x, y)]
        for _ in range(steps):
            a += bend + rng.normal(0, 0.09)
            x += 5 * np.cos(a)
            y += 5 * np.sin(a)
            points.append((x, y))
        ink = int(level * rng.uniform(0.35, 1))
        for ox in (-N, 0, N):                              # again past each edge, so the tile repeats
            for oy in (-N, 0, N):
                draw.line([((px + ox) * SCALE, (py + oy) * SCALE) for px, py in points], fill=ink, width=width)
    return np.asarray(im.resize((N, N), Image.LANCZOS), float) / 255


def washi():
    rng = np.random.default_rng(31)
    dark = fibres(rng, 64, 18, 90, 2, 60) + fibres(rng, 10, 70, 170, 2, 44)
    pale = fibres(rng, 70, 30, 130, 3, 110)
    mottle = gaussian_filter(rng.normal(size=(N, N)), 26, mode="wrap")
    tooth = gaussian_filter(rng.normal(size=(N, N)), 0.7, mode="wrap")
    # Below zero darkens the page, above it lightens.
    v = -dark * 0.20 + pale * 0.26 + mottle / mottle.std() * 0.004 + tooth / tooth.std() * 0.013
    ink = np.where(v[..., None] > 0, (255, 255, 250), (70, 46, 60)).astype(np.uint8)
    alpha = np.clip(np.abs(v), 0, 0.34) * 255
    return Image.fromarray(np.dstack([ink, alpha.astype(np.uint8)]))

"""The sixteen blocks: far, middle and near ground for five countries, and the clouds.

Each function returns its plates as arrays from 0 to 1:

    cov   where the block prints at all
    L, R  the light on each face from a low sun on the left, and on the right
    key   the outline
    mat   the second ink: snow, whitewash, scrub
    glow  the third ink: trees, stones, lit windows

There is no colour here. static/js/press.js mixes the inks for the hour and thresholds the
plates, and its STRIP table repeats the heights below.
"""

from typing import NamedTuple

import numpy as np
from numba import njit
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

from .terrain import blur, erode, fbm, gnoise, grid, norm, project, sample, swiss

W = 3072                                                   # every strip is this wide, and loops
PLATES = ("cov", "L", "R", "key", "mat", "glow")
DEODAR, CANOPY, PALM = 0, 1, 2


class View(NamedTuple):
    """How a piece of land sits on its strip."""

    height: int                                            # of the strip
    tilt: float                                            # each row further back sits this much higher
    rise: float                                            # and each unit of altitude this much
    foot: float = 0                                        # where the front row starts

    def y(self, h, z):
        return self.height - (self.foot + h * self.rise + z * self.tilt)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def blank(height):
    return {k: np.zeros((height, W), np.float32) for k in PLATES}


# ------------------------------------------------------------------ carving
def cut(H, view, smooth=2.4, front=0.62, crease=1.0, contour=(5, 22)):
    """Look across a heightfield and carve its plates."""
    nz = H.shape[0]
    hit = project(H, view.tilt, W, view.height, view.rise, view.foot)
    cov = hit >= 0

    soft = blur(H, smooth)
    n = np.stack([(np.roll(soft, 1, 1) - np.roll(soft, -1, 1)) / 2, np.full_like(H, front), np.gradient(soft, axis=0)])
    n /= np.linalg.norm(n, axis=0)

    def light(azimuth, elevation=0.42):
        x, y, z = np.sin(azimuth) * np.cos(elevation), np.sin(elevation), np.cos(azimuth) * np.cos(elevation)
        return np.where(cov, sample(np.clip(n[0] * x + n[1] * y - n[2] * z, 0, 1), hit, W), 0)

    # Outline wherever the land behind is much further off, and along sharp creases.
    depth = np.where(cov, hit, nz + 40)
    gap = np.maximum(np.abs(depth - np.roll(depth, 1, 0)), np.abs(depth - np.roll(depth, 1, 1)) * 0.7)
    curve = sample(blur(H, 1.6) - blur(H, 5.0), hit, W)
    key = np.clip((gap - contour[0]) / contour[1], 0, 1)
    key = np.maximum(key, np.clip((-curve - 1.0) / 1.5, 0, 1) * 0.85 * crease)
    key[~cov] = 0

    b = blank(view.height)
    b.update(cov=cov.astype(np.float32), L=light(-1.15), R=light(1.15), key=key,
             hit=hit, h=np.where(cov, sample(H, hit, W), 0), curve=curve)
    return b


def peaks(X, Z, period, span, spots):
    """Summits as leaning cones, so the skyline has faces rather than a plateau."""
    out = np.zeros_like(X)
    for (px, pz, height, radius, squash) in spots:
        dx = np.abs(X / period - px)
        dx = np.minimum(dx, 1 - dx) * period
        dz = (Z / span - pz) * span
        d = np.sqrt((dx * squash) ** 2 + dz ** 2) / radius
        out = np.maximum(out, height * np.clip(1 - d, 0, 1) ** 1.12)
    return out


def snow(b, H, line, seed, grain, lit, rag, crest):
    """Snow above a ragged line that drops lower on the lit faces and the crests."""
    h = b["h"] / H.max()
    noise = np.random.default_rng(seed).normal(size=h.shape)
    noise = blur(noise, grain) * 5
    face = 0.5 * (b["L"] + b["R"])
    b["mat"] = smoothstep(0, 0.10, h - line + lit * (face - 0.45) + rag * noise + crest * b["curve"]) * b["cov"]


# ------------------------------------------------------------------ trees
@njit(cache=True)
def stamp(cov, L, R, key, mat, px, py, size, kind, tone, seed):
    """Print small trees into the plates, back to front."""
    np.random.seed(seed)
    rows, cols = cov.shape
    for i in range(len(px)):
        s, x, y, t = size[i], px[i], py[i], tone[i]
        lean = (np.random.random() - 0.5) * 0.12
        if kind == DEODAR:
            tall = int(s)
            for a in range(tall + 1):
                f = a / s                                  # 0 at the tip, 1 at the foot
                tier = (f * 5.0) % 1.0
                half = s * (0.05 + 0.23 * f) * (0.62 + 0.55 * tier)
                r = int(y - tall + a)
                if r < 0 or r >= rows:
                    continue
                for dx in range(-int(half) - 1, int(half) + 2):
                    if abs(dx) > half:
                        continue
                    c = int(x + dx + lean * (tall - a)) % cols
                    u = dx / (half + 0.5)
                    edge = 0.55 if abs(u) > 0.80 else 0.0
                    if tier < 0.16 and f > 0.15:
                        edge = max(edge, 0.35)
                    cov[r, c] = 1
                    L[r, c] = t * (0.62 - 0.55 * u) * (1.05 - 0.35 * tier)
                    R[r, c] = t * (0.62 + 0.55 * u) * (1.05 - 0.35 * tier)
                    key[r, c] = edge
                    mat[r, c] = 0
        elif kind == CANOPY:
            wide = s * 1.25
            for dy in range(-int(s) - 1, int(s * 0.75) + 2):
                r = int(y - s * 0.7 + dy)
                if r < 0 or r >= rows:
                    continue
                for dx in range(-int(wide) - 1, int(wide) + 2):
                    u, v = dx / wide, dy / s
                    q = u ** 2 + v ** 2
                    if q > 1 + 0.12 * np.sin(dx * 1.7 + i) * np.cos(dy * 1.9 + i * 2):
                        continue
                    c = int(x + dx) % cols
                    cov[r, c] = 1
                    L[r, c] = t * (0.56 - 0.42 * u - 0.42 * v)
                    R[r, c] = t * (0.56 + 0.42 * u - 0.42 * v)
                    key[r, c] = 0.75 if q > 0.80 and dy < s * 0.2 else 0.0
                    mat[r, c] = 0
        else:
            tall = int(s)
            bend = (np.random.random() - 0.5) * 0.35
            crown = x + bend * s                           # the trunk leans further the higher it gets
            girth = 0 if s < 26 else 1
            for a in range(tall + 1):
                f = 1 - a / s
                r = int(y - tall + a)
                if r < 0 or r >= rows:
                    continue
                for dx in range(-girth, girth + 1):
                    c = int(x + bend * s * f * f + dx) % cols
                    cov[r, c], L[r, c], R[r, c], key[r, c], mat[r, c] = 1, 0.25, 0.25, 0.6, 0
            frond = s * 0.42
            for k in range(9):
                angle = -2.9 + k * (2.66 / 8.0) + (np.random.random() - 0.5) * 0.25
                ca, sa = np.cos(angle), np.sin(angle)
                n = int(frond * 1.6)
                for q in range(n):
                    f = q / n
                    c = int(crown + ca * frond * f) % cols
                    top = y - tall + sa * frond * f * 0.75 + 0.62 * frond * f * f
                    thick = int(max(0.6, frond * 0.11 * (1 - f) + 0.5) * 1.5)
                    for dy in range(thick + 1):
                        r = int(top + dy)
                        if 0 <= r < rows:
                            cov[r, c] = 1
                            L[r, c] = t * (0.75 if ca < 0 else 0.35)
                            R[r, c] = t * (0.75 if ca > 0 else 0.35)
                            key[r, c] = 0.5 if dy == thick else 0.0
                            mat[r, c] = 0


def forest(b, H, view, n, size, kind, seed, front=0.0, density=None, vary=0.35):
    """Scatter trees over the land, leaving out those that stand behind a fold in it."""
    rng = np.random.default_rng(seed)
    nz, nx = H.shape
    x = rng.random(n) * nx
    z = (front + (1.0 - front) * rng.random(n)) * (nz - 1)
    if density is not None:
        keep = density[z.astype(int), x.astype(int)] > rng.random(n)
        x, z = x[keep], z[keep]
    order = np.argsort(-z)
    x, z = x[order], z[order]
    px = x * W / nx
    py = view.y(H[z.astype(int), x.astype(int) % nx], z)
    row, col = np.clip(py.astype(int) + 1, 0, view.height - 1), px.astype(int) % W
    seen = (py > 2) & (py < view.height + 40) & (np.abs(b["hit"][row, col] - z) < 9)
    seen |= py >= view.height - 1
    z, px, py = z[seen], px[seen], py[seen]
    s = size[0] + (size[1] - size[0]) * (1 - z / nz)
    s = s * (1 + vary * (rng.random(len(s)) - 0.5) * 2)
    tone = 0.45 * b["L"][np.clip(py.astype(int), 0, view.height - 1), px.astype(int) % W] + 0.72
    stamp(b["cov"], b["L"], b["R"], b["key"], b["mat"], px, py, s, kind, np.clip(tone, 0.55, 1.1), seed)


def plant(b, px, py, size, kind, tone, seed, third):
    """Stamp plants or stones over the plates in the third ink, or else in the second."""
    cov, key, mat = (np.zeros_like(b["cov"]) for _ in range(3))
    L, R = b["L"].copy(), b["R"].copy()
    stamp(cov, L, R, key, mat, px, py, size, kind, tone, seed)
    on = cov > 0
    for k, v in (("cov", cov), ("L", L), ("R", R), ("key", key)):
        b[k] = np.where(on, v, b[k])
    b["mat"][on] = 0 if third else 1
    b["glow"][on] = 1 if third else 0


# ------------------------------------------------------------------ buildings
class Drawing:
    """Plates drawn by hand, larger than they print, for what noise can't grow."""

    def __init__(self, height, scale):
        self.height, self.scale = height, scale
        self.sheets = {k: Image.new("L", (W * scale, height * scale), 0) for k in PLATES}
        self.on = {k: ImageDraw.Draw(v) for k, v in self.sheets.items()}

    def rect(self, x0, y0, x1, y1, **levels):
        """Fill a box, giving each named plate its own grey, 0 to 255."""
        box = [v * self.scale for v in (x0, y0, x1, y1)]
        for plate, level in levels.items():
            self.on[plate].rectangle(box, fill=level)

    def poly(self, points, **levels):
        points = [(x * self.scale, y * self.scale) for x, y in points]
        for plate, level in levels.items():
            self.on[plate].polygon(points, fill=level)

    def line(self, points, width, **levels):
        points = [(x * self.scale, y * self.scale) for x, y in points]
        for plate, level in levels.items():
            self.on[plate].line(points, fill=level, width=width)

    def plate(self, k):
        return np.asarray(self.sheets[k].resize((W, self.height), Image.LANCZOS), np.float32) / 255

    def plates(self):
        return {k: self.plate(k) for k in PLATES}


def lay(b, drawn, where):
    """Set drawn plates over the carved ones."""
    for k in ("L", "R", "key", "mat", "glow"):
        b[k] = np.where(where, drawn[k], b[k])
    b["cov"] = np.maximum(b["cov"], drawn["cov"])


def grey(v):
    return int(v * 255)


# ------------------------------------------------------------------ Ladakh
def ladakh_far():
    period = 8
    X, Z, span = grid(1800, 480, period)
    back = np.linspace(0, 1, 480)[:, None]
    ridges = norm(swiss(X, Z, period, 11, 6), 1, 99.7)
    summits = peaks(X, Z, period, span, [
        (.08, .72, .80, 1.25, .9), (.21, .86, 1.0, 1.5, .8), (.34, .62, .62, 1.1, .8), (.47, .84, .84, 1.3, 1.),
        (.60, .70, .70, 1.2, .8), (.73, .90, .96, 1.55, .85), (.86, .66, .66, 1.15, .8), (.95, .86, .74, 1.2, 1.)])
    H = (summits * (0.52 + 0.62 * ridges) + 0.20 * ridges * np.clip(back * 2.0, 0, 1)) * 170 * np.clip(back * 3, 0, 1) ** .8
    H = blur(erode(H.astype(np.float64), 330000, 3), .8)
    b = cut(H, View(470, .10, 1.92, -10))
    snow(b, H, line=.66, seed=2, grain=(14, 5), lit=.20, rag=.055, crest=.02)
    return b


def ladakh_mid():
    period = 7
    X, Z, span = grid(1800, 420, period)
    back = np.linspace(0, 1, 420)[:, None]
    ridges = norm(swiss(X, Z, period, 71, 5, warp=.1), 1, 99.7)
    summits = peaks(X, Z, period, span, [
        (.05, .8, .55, 1.1, .7), (.24, .7, .95, 1.35, .6), (.45, .85, .5, 1.0, .6), (.66, .72, .80, 1.3, .6),
        (.88, .8, .62, 1.1, .7)])
    H = (summits * (0.70 + 0.36 * ridges) + .06 * ridges) * 118 * np.clip(back * 2.4, 0, 1)
    H = blur(erode(H.astype(np.float64), 240000, 9), 1.4)
    b = cut(H, View(340, .12, 2.0, -10), smooth=3.2, crease=.8)
    gompa(b, 1130)
    hairpins(b, 2330)
    return b


def gompa(b, cx):
    """A monastery stacked down a crag: whitewash, red parapet bands, black window frames."""
    height = b["cov"].shape[0]
    d, rng = Drawing(height, 3), np.random.default_rng(17)
    ground = int(np.argmax(b["cov"][:, cx] > 0))
    top = ground - 26

    def facet(points, left, right, white=0, edge=170, width=2):
        d.poly(points, cov=255, L=grey(left), R=grey(right), mat=grey(white), key=0)
        d.line([*points, points[0]], width, key=edge)

    crag = [(cx - 150, ground + 46), (cx - 122, ground + 16), (cx - 104, ground + 10), (cx - 84, ground - 8),
            (cx - 58, ground - 14), (cx - 40, top + 4), (cx + 30, top), (cx + 52, ground - 16), (cx + 78, ground - 6),
            (cx + 98, ground + 14), (cx + 130, ground + 24), (cx + 170, ground + 60), (cx - 160, ground + 60)]
    facet(crag, .52, .52, edge=190, width=3)
    for i in range(12):
        x = cx - 120 + i * 20
        y = np.interp(x, [p[0] for p in crag], [p[1] for p in crag])
        light = (.25, .78) if i % 2 else (.78, .25)
        facet([(x, y), (x + rng.uniform(5, 12), y + rng.uniform(4, 9)), (x + rng.uniform(-4, 6), y + rng.uniform(26, 48)),
               (x - 7, y + 24)], *light, edge=90, width=1)

    def house(x, y, w, h):
        batter, side = w * .05, w * .26                    # walls lean in, and one side turns away
        facet([(x + batter, y - h), (x + w - batter, y - h), (x + w, y), (x, y)], .86, .60, 1, 190)
        facet([(x + w - side, y - h), (x + w - batter, y - h), (x + w, y), (x + w - side, y)], .34, .92, 1, 60, 1)
        d.rect(x + batter - 1, y - h - 3.4, x + w - batter + 1, y - h + 2.4, cov=255, mat=0, L=40, R=40, key=150)
        n = max(2, int(w / 7))
        for row in range(max(1, int(h / 11))):
            for i in range(n):
                wx, wy = x + 3 + i * (w - 6) / n, y - h + 6 + row * 10
                d.rect(wx, wy, wx + 2.7, wy + 4.4, key=250, mat=0)
                if rng.random() < .5:
                    d.rect(wx, wy, wx + 2.7, wy + 4.4, glow=255)

    for (x, y, w, h) in ((-34, 2, 62, 34), (-62, 12, 34, 26), (24, 8, 36, 28), (-86, 24, 34, 20), (-50, 24, 44, 22),
                         (0, 22, 40, 22), (44, 24, 34, 20), (-108, 40, 30, 16), (-74, 42, 38, 18), (-30, 42, 44, 20),
                         (20, 42, 38, 18), (64, 40, 30, 16), (92, 52, 26, 13), (-128, 54, 24, 12), (-50, 60, 34, 14),
                         (4, 60, 36, 14), (48, 58, 30, 13)):
        house(cx + x, top + y, w, h)

    drawn = d.plates()
    before = {k: b[k].copy() for k in ("L", "R", "key")}
    lay(b, drawn, drawn["cov"] > .5)
    fade = smoothstep(ground + 2, ground + 44, np.arange(height))[:, None] * (drawn["mat"] < .2)
    for k, v in before.items():                            # the crag's foot runs into the mountain
        b[k] = b[k] * (1 - fade) + v * fade


def hairpins(b, cx):
    """One road zigzagging up a face to its crest, as at Gata Loops."""
    height, scale = b["cov"].shape[0], 4
    rng = np.random.default_rng(4)
    skyline = np.argmax(b["cov"] > 0, 0).astype(float)
    crest, foot, turns = skyline[cx], height - 26., 8

    points = [(cx + 330., height - 3.), (cx + 235., height - 13.)]
    for i in range(turns + 1):
        t, side = i / turns, 1 if i % 2 == 0 else -1
        y = foot + (crest + 3 - foot) * (1 - (1 - t) ** 1.55)        # the traverses pack closer with height
        half = (112 * (1 - t) ** 1.15 + 9) * rng.uniform(.82, 1.12)
        x = cx + side * half + 34 * (1 - t) - 10 * np.sin(t * 5)
        px, py = points[-1]
        points += [(px + (x - px) * s, py + (y - py) * s - 1.6 * np.sin(np.pi * s)) for s in np.linspace(.1, 1, 12)]
        points += [(x + side * 1.6, y - 1.1), (x + side * .2, y - 2.2)]

    size = (W * scale, height * scale)
    road, wall = Image.new("L", size, 0), Image.new("L", size, 0)
    on_road, on_wall = ImageDraw.Draw(road), ImageDraw.Draw(wall)
    columns = np.arange(W)
    for i, ((x0, y0), (x1, y1)) in enumerate(zip(points, points[1:])):
        if y0 < np.interp(x0, columns, skyline) + 1 or y1 < np.interp(x1, columns, skyline) + 1:
            continue
        w = 2.3 * (1 - i / len(points)) + .85
        on_road.line([x0 * scale, y0 * scale, x1 * scale, y1 * scale], fill=255, width=int(w * scale))
        on_wall.line([x0 * scale, (y0 + w * .95) * scale, x1 * scale, (y1 + w * .95) * scale], fill=225, width=int(w * .9 * scale))

    road, wall = (np.asarray(im.resize((W, height), Image.LANCZOS), np.float32) / 255 * (b["cov"] > 0) for im in (road, wall))
    b["key"] = np.where(road > .3, 0, np.maximum(b["key"], wall * .75))
    b["mat"] = np.where(road > .3, 0, b["mat"])
    for k in ("L", "R"):
        b[k] = np.where(road > .3, .97, b[k])


# ------------------------------------------------------------------ Himachal
def hills_far():
    period = 9
    X, Z, span = grid(1800, 440, period)
    back = np.linspace(0, 1, 440)[:, None]
    ridges = norm(swiss(X, Z, period, 23, 7, gain=.56), 1, 99.7)
    summits = peaks(X, Z, period, span, [
        (i / 11 + .02 * np.sin(i * 7.1), .74 + .14 * np.sin(i * 2.3), .70 + .28 * (np.sin(i * 1.9 + .6) * .5 + .5), 1.15, 1.0)
        for i in range(11)])
    H = (summits * (0.48 + 0.72 * ridges) + .18 * ridges * np.clip(back * 2, 0, 1)) * 180 * np.clip(back * 3, 0, 1) ** .8
    H = blur(erode(H.astype(np.float64), 330000, 5), .7)
    b = cut(H, View(470, .10, 1.92, -10), smooth=1.9)
    snow(b, H, line=.42, seed=4, grain=(16, 4), lit=.22, rag=.07, crest=.025)
    return b


def hills_mid():
    """Deodar slopes, with clearings."""
    period = 6
    X, Z, _ = grid(1600, 420, period)
    back = np.linspace(0, 1, 420)[:, None]
    ridges = norm(swiss(X, Z, period, 90, 4, gain=.42, warp=.06), 1, 99.5)
    H = blur(((ridges * (0.25 + .85 * back)) * 92 * np.clip(back * 3, .15, 1)).astype(np.float64), 3.0)
    view = View(360, .24, 1.75)
    b = cut(H, view, smooth=4, crease=0, contour=(9, 30))
    clearings = norm(fbm(X, Z, period, 8, 4), 5, 95) > .62
    forest(b, H, view, 15000, (9, 34), DEODAR, 7, front=.02, density=np.where(clearings, .06, 1.0))
    return b


# ------------------------------------------------------------------ Western Ghats
def ghats_far():
    """Rounded hills under rainforest, and two waterfalls."""
    period = 6
    X, Z, _ = grid(1600, 460, period)
    back = np.linspace(0, 1, 460)[:, None]
    ridges = norm(swiss(X, Z, period, 41, 4, gain=.38, warp=.05), 1, 99.6)
    swell = norm(fbm(X, Z * .6, period, 77, 2), 2, 98)
    H = (ridges * .62 + swell * .55) * (0.18 + .95 * back ** 1.15) * 112 * np.clip(back * 4, .1, 1)
    H = blur(H.astype(np.float64), 3.6)
    view = View(420, .20, 1.9)
    b = cut(H, view, smooth=4.5, crease=.25, contour=(8, 26))
    forest(b, H, view, 17000, (2.6, 9.5), CANOPY, 12, vary=.45)

    rng = np.random.default_rng(4)
    y, x = np.arange(view.height) / view.height, np.arange(W)
    for (cx, top, bottom, threads) in ((745, .36, .60, 5), (2290, .44, .62, 3)):
        for k in range(threads):                           # a few broken threads each, never a tube
            start, end = top + rng.uniform(0, .05), bottom - rng.uniform(0, .07)
            centre = cx + (k - threads / 2) * 2.6 + 5 * np.sin(y * 11 + k) + 2.4 * np.sin(y * 31 + k * 2)
            width = .55 + .8 * np.clip((y - start) / (end - start), 0, 1)
            runs = (y > start) & (y < end) & (np.sin(y * 90 + k * 1.7) > -.75)
            water = np.clip(1.25 - np.abs(x[None, :] - centre[:, None]) / width[:, None], 0, 1) * runs[:, None] * (b["cov"] > 0)
            b["mat"] = np.maximum(b["mat"], water)
            b["key"] = np.where(water > .3, 0, b["key"])
            for q in ("L", "R"):
                b[q] = np.where(water > .3, .9, b[q])
    return b


def ghats_mid():
    """Backwater, cut as long level strokes, and palm islands standing in it."""
    height, shore, period = 300, 118, 12
    yy, xx = np.mgrid[0:height, 0:W].astype(np.float32)
    b = blank(height)
    b["cov"] = cov = (yy > shore).astype(np.float32)
    u = xx / W * period
    v = np.log1p(np.clip((yy - shore) / (height - shore), 0, 1) * 16) * 11            # strokes crowd together far out
    n = (gnoise((u * 2).astype(np.float32), v.astype(np.float32), period * 2, 5)[0]
         + .5 * gnoise((u * 6).astype(np.float32), (v * 1.7).astype(np.float32), period * 6, 6)[0])
    b["L"], b["R"] = np.clip(.55 + n * .55, 0, 1) * cov, np.clip(.55 - n * .35, 0, 1) * cov
    b["mat"] = smoothstep(.50, .60, n) * cov * .9
    b["key"] = smoothstep(.52, .64, -n) * cov * .5

    rng, x = np.random.default_rng(3), np.arange(W)
    for (cx, half, rise, base) in ((150, 520, 26, 150), (760, 300, 18, 134), (1240, 700, 34, 176), (1950, 420, 24, 146),
                                   (2500, 620, 36, 188), (2960, 260, 18, 132)):
        d = np.abs((x - cx + W / 2) % W - W / 2) / half
        back = rise * np.clip(1 - d ** 2.2, 0, 1) * (.82 + .18 * np.sin(x * .03) * np.cos(x * .013))
        land = (yy > base - back) & (yy < base + 5 * np.clip(1 - d, 0, 1) + 1) & (d < 1)[None, :]
        light = np.clip(.42 + .4 * np.clip((base - yy) / (rise + 1), 0, 1) + .12 * np.sin(xx * .17 + yy * .6), 0, 1)
        b["cov"][land], b["mat"][land], b["key"][land], b["glow"][land] = 1, 0, 0, 1
        b["L"][land] = b["R"][land] = light[land]
        b["key"][land & ~np.roll(land, 1, 0)] = .7

        palms, scrub = int(half / 9), int(half / 5)
        px = cx + (rng.random(palms) * 2 - 1) * half * .9
        py = base - np.interp(px % W, x, back) * .55 + 3
        order = np.argsort(py)
        tall = rng.uniform(34, 66, palms) * (.75 + (base - 120) / 90)
        sx = cx + (rng.random(scrub) * 2 - 1) * half * .94
        sy = base - np.interp(sx % W, x, back) * .7 + 2
        low = np.argsort(sy)
        plant(b, sx[low], sy[low], rng.uniform(5, 11, scrub), CANOPY, np.full(scrub, .8), 5, third=True)
        plant(b, px[order], py[order], tall[order], PALM, np.full(palms, .95), 5, third=True)
    return b


# ------------------------------------------------------------------ Rajasthan
def dunes(X, Z, period, seed, slant):
    """Long windward slopes and short lee ones, on a wandering line."""
    phase = X + Z * 1.9 * slant + fbm(X, Z, period, seed, 3) * 1.6
    f, crest = phase - np.floor(phase), .72
    wave = np.where(f < crest, f / crest, (1 - f) / (1 - crest))
    return wave ** 1.35 * (.45 + .75 * norm(fbm(X, Z, period, seed + 9, 2), 5, 95))


def desert_far():
    period = 7
    X, Z, _ = grid(1600, 300, period)
    back = np.linspace(0, 1, 300)[:, None]
    H = dunes(X, Z * .8, period, 57, .8) * 34 * (.3 + .8 * back) + 16 * norm(fbm(X, Z, period, 3, 2), 2, 98)
    H = blur(H.astype(np.float64), 2.4)
    b = cut(H, View(260, .16, 1.35, -14), smooth=1.8, front=.5, crease=0, contour=(9, 24))
    fort = jaisalmer(260)
    lapped = (np.arange(260) > 244)[:, None] & (b["cov"] > 0)         # sand covers the foot of the hill
    lay(b, fort, (fort["cov"] > .5) & ~lapped)
    return b


def desert_mid():
    period = 5
    X, Z, _ = grid(1600, 420, period)
    back = np.linspace(0, 1, 420)[:, None]
    H = blur((dunes(X, Z, period, 31, 1.0) * 58 * (.35 + .8 * back)).astype(np.float64), 2.0)
    b = cut(H, View(300, .30, 1.6, -26), smooth=1.4, front=.5, crease=0, contour=(10, 26))
    yy, xx = np.mgrid[0:300, 0:W].astype(np.float32)
    ripples = np.sin((yy * 1.05 + 6 * np.sin(xx * .011) + b["h"] * 1.2) * .9) * .5 + .5
    b["key"] = np.maximum(b["key"], smoothstep(.80, 1.0, ripples) * .32 * smoothstep(.45, .65, b["L"]))
    return b


def jaisalmer(height):
    """The sandstone fort on its hill."""
    d, rng = Drawing(height, 3), np.random.default_rng(8)
    S, on = d.scale, d.on
    cx, k = 980, .98                                       # where it stands, and its size

    def solid(x0, y0, x1, y1, lo=.35, hi=.86, edge=150):
        x0, y0, x1, y1 = (int(v * S) for v in (x0, y0, x1, y1))
        for plate, level in (("cov", 255), ("L", int(255 * (hi * .86))), ("R", int(255 * (lo * 1.35)))):
            on[plate].rectangle([x0, y0, x1, y1], fill=level)
        for side in ([x0, y0, x0, y1], [x1, y0, x1, y1], [x0, y0, x1, y0]):
            on["key"].line(side, fill=edge, width=2)

    def merlons(x0, x1, y, w, h):
        while x0 < x1 - w * .5:
            solid(x0, y - h, x0 + w * .62, y + 1, .4, .8, 90)
            x0 += w

    def bastion(x, w, y0, y1, flare=1.22):
        """A drum that widens downward, shaded round."""
        for i in range(int(-w * S), int(w * S) + 1):
            u = i / (w * S)
            side = [x * S + i, y0 * S, x * S + i * flare, y1 * S]
            swell = .10 * np.sqrt(max(0., 1 - u * u))
            on["cov"].line(side, fill=255, width=2)
            on["L"].line(side, fill=int(255 * np.clip(.52 - .46 * u + swell, 0, 1)), width=2)
            on["R"].line(side, fill=int(255 * np.clip(.52 + .46 * u + swell, 0, 1)), width=2)
        for i in (-w * S, w * S):
            on["key"].line([x * S + i, y0 * S, x * S + i * flare, y1 * S], fill=170, width=2)
        for q in (y0, y0 + (y1 - y0) * .30):
            d.line([(x - w, q), (x + w, q)], 2, key=130)

    # The hill turns away from the light on one side.
    base, reach = height + 2, np.arange(-420, 421)
    hill = 104 * np.clip(1 - (np.abs(reach) / 420.) ** 2.0, 0, 1) ** .9
    brow = [(cx + a * k, base - h * k) for a, h in zip(reach, hill)]
    d.poly([*brow, (cx + 420 * k, height + 4), (cx - 420 * k, height + 4)], cov=255)
    for a, (x, y) in zip(reach[:-1], brow):
        u = a / 420.
        d.rect(x, y, cx + (a + 1.6) * k, height + 4, L=int(255 * (.50 - .30 * u)), R=int(255 * (.50 + .30 * u)))
    d.line(brow, 3, key=140)
    for _ in range(170):
        a = rng.uniform(-390, 390)
        h = np.interp(a, reach, hill) * rng.uniform(.25, .92)
        fall = rng.uniform(5, 15)
        x, y = cx + a * k, base - h * k
        d.line([(x, y), (x + a * .05, y + fall * k)], 2, key=120)

    def top(a):
        return base - np.interp(a, reach, hill) * k

    # Havelis, the taller ones with a chhatri.
    floor = base - 98 * k
    for (a, w, h) in ((-150, 52, 40), (-104, 46, 56), (-62, 54, 70), (-12, 44, 60), (30, 58, 74), (84, 40, 52), (122, 44, 38)):
        roof = floor - h * k
        solid(cx + a * k, roof, cx + (a + w) * k, floor + 6)
        merlons(cx + a * k, cx + (a + w) * k, roof, 4.6 * k, 3.6 * k)
        for row in range(1, int(h / 11)):
            for i in range(int(w / 9)):
                x, y = cx + (a + 4 + i * 9) * k, floor - (h - row * 10) * k
                d.rect(x, y, x + 2.8 * k, y + 5 * k, key=235)
                if rng.random() < .45:
                    d.rect(x, y, x + 2.8 * k, y + 5 * k, glow=255)
        if h > 55:
            x = cx + (a + w * .5) * k
            dome = [(x - 7 * k) * S, (roof - 15 * k) * S, (x + 7 * k) * S, (roof - 1 * k) * S]
            for plate, level in (("cov", 255), ("L", 170), ("R", 170)):
                on[plate].pieslice(dome, 180, 360, fill=level)
            on["key"].arc(dome, 180, 360, fill=200, width=2)
            for post in (-5, 0, 5):
                solid(x + post * k - .8, roof - 8 * k, x + post * k + .8, roof)

    # Temple spires.
    for (a, w, h) in ((-188, 22, 58), (-172, 14, 40), (176, 20, 50)):
        def flank(t, side):
            return cx + (a + side * w / 2 * (1 - t ** 2.0)) * k, floor - h * t * k

        left = [flank(t, -1) for t in np.linspace(0, 1, 16)]
        spire = left + [flank(t, 1) for t in np.linspace(1, 0, 16)]
        d.poly(spire, cov=255, L=grey(.40), R=grey(.84))
        d.poly([*left, (cx + a * k, floor - h * k), (cx + a * k, floor)], L=grey(.84), R=grey(.40))
        d.line([*spire, spire[0]], 2, key=170)
        for t in np.linspace(.15, .85, 6):
            d.line([flank(t, -1), flank(t, 1)], 1, key=120)

    # The curtain wall follows the brow, with a drum every so often.
    for a in np.arange(-232, 232, 4.0):
        wall = top(a) - 26 * k
        solid(cx + a * k, wall, cx + (a + 4.2) * k, top(a) + 8 * k, .4, .72, 0)
        solid(cx + a * k, wall - 3.2 * k, cx + (a + 2.3) * k, wall + 1, .4, .72, 100)
    for i, a in enumerate(np.linspace(-232, 232, 17)):
        w = 10.5 if i % 2 else 13.5
        bastion(cx + a * k, w * k, top(a) - 32 * k, top(a) + 20 * k)
        merlons(cx + (a - w) * k, cx + (a + w) * k, top(a) - 32 * k, 4.2 * k, 3.8 * k)

    # And the old town climbs its foot.
    for _ in range(120):
        a, w, h = rng.uniform(-400, 400), rng.uniform(12, 26), rng.uniform(9, 22)
        street = min(top(a) + rng.uniform(20, 60) * k * (1 - abs(a) / 520), height + 8)
        solid(cx + a * k, street - h * k, cx + (a + w) * k, street, .34, .84, 130)
        for i in range(int(w / 7)):
            box = (cx + (a + 3 + i * 7) * k, street - h * .7 * k, cx + (a + 5.4 + i * 7) * k, street - h * .35 * k)
            d.rect(*box, key=215)
            if rng.random() < .4:
                d.rect(*box, glow=235)
    return d.plates()


# ------------------------------------------------------------------ Bengaluru
def city_far():
    """Granite domes, the Deccan kind: smooth monoliths streaked by water."""
    period = 7
    X, Z, span = grid(1600, 360, period)
    domes = np.zeros_like(X)
    for (px, pz, height, radius, squash) in (
            (.10, .70, .8, .95, .8), (.17, .82, .55, .8, .9), (.38, .78, .42, 1.0, .6), (.55, .72, 1.0, 1.15, .8),
            (.63, .84, .7, .9, .9), (.83, .76, .55, 1.1, .6), (.93, .8, .34, .8, .7)):
        dx = np.abs(X / period - px)
        dx = np.minimum(dx, 1 - dx) * period
        dz = (Z / span - pz) * span
        d2 = ((dx * squash) ** 2 + dz ** 2) / (radius * radius)
        domes = np.maximum(domes, height * np.sqrt(np.clip(1 - d2, 0, 1)) ** 1.25)
    rough = norm(fbm(X, Z, period, 21, 5), 1, 99)
    streaks = norm(fbm(X * 6, Z * .7, period * 6, 33, 3), 1, 99)
    H = (domes * (.86 + .16 * rough) + .10 * rough) * 74 - 1.4 * streaks * (domes > .05)
    return cut(blur(H.astype(np.float64), 1.8), View(260, .14, 1.9, -8), smooth=3.0, crease=.5, contour=(7, 24))


def city_mid():
    """Apartment blocks and their water tanks, one gopuram, one crane."""
    height = 300
    d, rng = Drawing(height, 2), np.random.default_rng(21)
    S, on = d.scale, d.on

    def block(x0, y0, x1, y1, left, right, edge=150, white=0):
        if x1 <= x0 or y1 <= y0:
            return
        d.rect(x0, y0, x1, y1, cov=255, L=grey(left), R=grey(right), mat=grey(white), key=0)
        on["key"].rectangle([x0 * S, y0 * S, x1 * S, y1 * S], outline=edge, width=2)

    def tank(x, y, w=9):
        block(x, y - 9, x + w, y, .22, .22, 200)
        d.line([(x, y - 5), (x + w, y - 5)], 1, key=120)

    def building(x, w, h, floors, style):
        y, front, storey = height - h, w - w * .24, h / floors
        white = .85 if style == 1 else 0
        block(x, y, x + front, height, .80, .46, 170, white)
        block(x + front, y, x + w, height, .34, .84, 170, white)
        n = max(2, int(front / 10))
        pitch = (front - 4) / n
        for f in range(floors):
            level = y + f * storey
            d.line([(x, level), (x + w, level)], 2, key=110)
            for i in range(n):
                wx, wy = x + 3 + i * pitch, level + storey * .26
                box = (wx, wy, wx + pitch * .58, wy + storey * .48)
                d.rect(*box, L=50, R=40, key=120, mat=0)
                if rng.random() < .42:
                    d.rect(*box, glow=int(255 * rng.uniform(.6, 1)))
            if style == 2:                                 # balconies
                box = (x - 3, level + storey * .72, x + front, level + storey)
                d.rect(*box, cov=255, L=215, R=130)
                on["key"].rectangle([v * S for v in box], outline=130, width=1)
        block(x + w * .12, y - 11, x + w * .12 + 14, y, .7, .4, 150, white)
        for _ in range(rng.integers(1, 4)):
            tank(x + rng.uniform(.3, .8) * w, y)
        if rng.random() < .4:
            mast = x + rng.uniform(.2, .8) * w
            d.line([(mast, y), (mast, y - 24)], 2, key=220, cov=255)

    x = -20.0
    while x < W - 30:
        w = rng.uniform(40, 86)
        downtown = .5 + .5 * np.sin(x / W * 2 * np.pi * 3 + 1)
        h = rng.uniform(44, 90) + 88 * downtown * rng.random() ** 1.4
        w = min(w, W - x)
        building(x, w, h, max(3, int(h / 14)), int(rng.integers(0, 3)))
        x += w * rng.uniform(.74, 1.12)

    gx, foot, wide, tall = 1690, height - 24, 96, 150
    for tier in range(9):
        a = tier / 9
        w, y0, y1 = wide * (1 - a * .62), foot - tall * (a + 1 / 9) + 1, foot - tall * a
        block(gx - w / 2, y0, gx + w / 2, y1, .86, .52, 190)
        for i in range(int(w / 8)):
            q = gx - w / 2 + 4 + i * 8
            on["key"].ellipse([(q - 2) * S, (y0 + 3) * S, (q + 2) * S, (y1 - 2) * S], fill=170)
    roof = foot - tall - 11
    block(gx - 20, roof, gx + 20, foot - tall, .8, .5, 190)
    for i in range(5):
        d.line([(gx - 16 + i * 8, roof), (gx - 16 + i * 8, roof - 9)], 3, key=255, cov=255)

    cx, top = 2520, 40                                     # there is always one
    jib = top + 14
    ink = dict(cov=255, key=235)
    d.line([(cx, height), (cx, top)], 5, **ink)
    d.line([(cx - 40, jib), (cx + 130, jib)], 4, **ink)
    d.line([(cx, top), (cx + 120, jib)], 2, **ink)
    d.line([(cx, top), (cx - 38, jib)], 2, **ink)
    d.line([(cx + 96, jib), (cx + 96, top + 60)], 2, **ink)
    d.rect(cx - 40, jib, cx - 24, top + 28, **ink)
    return d.plates()


# ------------------------------------------------------------------ near ground
def ground(seed, relief, *, stones=0, shrubs=0, size=(3, 7), kind=CANOPY, tufts=0, paddy=False):
    height, nx, nz, period = 200, 1536, 300, 9
    X, Z, _ = grid(nx, nz, period)
    H = norm(fbm(X, Z, period, seed, 4), 1, 99) * relief * (.25 + .9 * np.linspace(0, 1, nz)[:, None])
    H = blur(H.astype(np.float64), 2.6)
    view = View(height, .46, 1.1, -30)
    b = cut(H, view, smooth=2.2, front=.42, crease=0, contour=(12, 30))
    xx = np.arange(W, dtype=np.float32)
    rng = np.random.default_rng(seed)
    b["L"], b["R"] = b["L"] * .8 + .12, b["R"] * .8 + .12
    if paddy:
        far = np.where(b["hit"] >= 0, b["hit"], 0)
        rows = np.sin(np.log1p(nz - far) * 30 + 1.2 * np.sin(xx * .02))
        b["key"] = np.maximum(b["key"], smoothstep(.35, .9, rows) * .5 * b["cov"])
        b["L"] += .16 * rows
        b["R"] += .16 * rows

    def scatter(n, size, kind, tone, third):
        x, z = rng.random(n) * nx, rng.random(n) ** 1.25 * (nz - 2)
        order = np.argsort(-z)
        x, z = x[order], z[order]
        py = view.y(H[z.astype(int), x.astype(int)], z)
        s = (size[0] + (size[1] - size[0]) * (1 - z / nz)) * rng.uniform(.6, 1.35, n)
        on = py < height + 30
        plant(b, (x * W / nx)[on], py[on], s[on], kind, np.full(on.sum(), tone), seed, third)

    if stones:
        scatter(stones, (1.2, 5.0), CANOPY, .9, True)
    if shrubs:
        scatter(shrubs, size, kind, .95, False)
    if tufts:
        im = Image.new("L", (W * 2, height * 2), 0)
        draw = ImageDraw.Draw(im)
        for _ in range(tufts):
            x, y = rng.random() * W, height * (.30 + .72 * rng.random())
            blade = 3 + 11 * (y / height - .25)
            for i in range(5):
                a = -1.57 + (i - 2) * .30 + rng.normal() * .1
                draw.line([(x * 2, y * 2), ((x + np.cos(a) * blade) * 2, (y + np.sin(a) * blade) * 2)], fill=255, width=2)
        grass = np.asarray(im.resize((W, height), Image.LANCZOS), np.float32) / 255 * b["cov"]
        b["mat"] = np.maximum(b["mat"], grass)
        for k in ("L", "R"):
            b[k] = b[k] * (1 - grass) + .8 * grass
    return b


def city_near():
    """Red earth under rain trees."""
    height = 200
    b = ground(301, 14, shrubs=70, size=(5, 11), tufts=500)
    rng = np.random.default_rng(5)
    trees = [(rng.random() * W, 96 + rng.uniform(-6, 26), rng.uniform(44, 92)) for _ in range(50)]
    for (cx, base, w) in sorted(trees, key=lambda t: t[1]):
        tall = w * rng.uniform(.62, .80)
        im = Image.new("L", (W, height), 0)
        draw = ImageDraw.Draw(im)
        for i in range(-2, 3):
            draw.line([(cx, base), (cx + i * w * .045, base - tall * .38), (cx + i * w * .17, base - tall * .80)],
                      fill=255, width=max(1, int(w * .045)))
        limbs = np.asarray(im) > 0
        for k, v in (("cov", 1), ("mat", 0), ("glow", 1), ("key", .35), ("L", .3), ("R", .3)):
            b[k][limbs] = v
        n = int(w * 1.15)
        a, r = rng.random(n) * 2 * np.pi, np.sqrt(rng.random(n))
        x = cx + np.cos(a) * r * w * .52
        y = base - tall * .84 - np.abs(np.sin(a)) * r * tall * .34 + np.where(np.sin(a) < 0, tall * .10 * r, 0)
        order = np.argsort(y)
        x, y = x[order], y[order]
        tone = .80 + .3 * (1 - (y - y.min()) / (np.ptp(y) + 1))
        plant(b, x, y, rng.uniform(3.6, 7.2, n) * (w / 70) ** .5, CANOPY, tone, 5, third=False)
    return b


def ghats_near():
    return ground(302, 16, shrubs=420, size=(3, 13), tufts=900, paddy=True)


def desert_near():
    return ground(303, 26, stones=60, shrubs=150, size=(2.5, 9), tufts=420)


def hills_near():
    return ground(304, 34, stones=90, shrubs=120, size=(9, 34), kind=DEODAR, tufts=1300)


def ladakh_near():
    return ground(305, 14, stones=620, shrubs=110, size=(1.6, 6), tufts=160)


# ------------------------------------------------------------------ weather
def sky_clouds():
    """Fair-weather cumulus: flat bases, piled spheres, a broken outline."""
    height = 420
    b = blank(height)
    depth = np.full((height, W), -1e3, np.float32)
    rng = np.random.default_rng(26)
    for (cx, base, w, fat) in ((210, 330, 300, 1.0), (640, 178, 210, .85), (980, 372, 170, .6), (1290, 262, 380, 1.15),
                               (1700, 392, 150, .5), (1890, 150, 170, .7), (2190, 338, 330, 1.05), (2560, 214, 220, .85),
                               (2790, 384, 190, .6), (2985, 120, 120, .55)):
        puffs = []
        for _ in range(int(w / 7)):
            u = rng.uniform(-1, 1)
            dome = 1 - abs(u) ** 1.9
            r = w * (.055 + .135 * dome * rng.uniform(.55, 1)) * fat
            lift = dome * w * .30 * fat * rng.random() ** 1.1
            puffs.append((cx + u * w * .5, base - lift - r * .25, r, rng.uniform(-.5, .5) * w * .1 - lift * .25))
        for (px, py, r, pz) in puffs:
            yy, xx = np.mgrid[max(0, int(py - r) - 1):min(height, int(py + r) + 2),
                              int(px - r) - 1:int(px + r) + 2].astype(np.float32)
            dx, dy = (xx - px) / r, (yy - py) / r
            q = dx * dx + dy * dy
            bulge = np.sqrt(np.clip(1 - q, 0, 1))
            z, rows, cols = pz + bulge * r, yy.astype(int), xx.astype(int) % W
            front = (q < 1) & (yy < base + 1.6 * np.sin(xx * .05 + cx)) & (z > depth[rows, cols])
            at = rows[front], cols[front]
            up = np.clip((base - yy[front]) / (w * .30 * fat + 1), 0, 1)
            depth[at] = z[front]
            b["cov"][at] = 1
            for k, side in (("L", -1.), ("R", 1.)):
                b[k][at] = np.clip(.34 + .42 * (side * dx[front] * .75 - dy[front] * .75) + .20 * bulge[front] + .28 * (up - .35), 0, 1)
    d = np.where(b["cov"] > 0, depth, -60)
    gap = np.maximum(np.abs(d - np.roll(d, 1, 0)), np.abs(d - np.roll(d, 1, 1)))
    b["key"] = np.clip((gap - 7) / 26, 0, 1) * .8 * b["cov"]
    for k in ("L", "R"):
        b[k] = blur(b[k], 1.6) * (b["cov"] > 0)

    # Low streaks of stratus, tapered at both ends.
    yy, xx = np.mgrid[0:height, 0:W].astype(np.float32)
    for _ in range(16):
        cx, cy, w, thick = rng.uniform(0, W), rng.uniform(150, 414), rng.uniform(90, 300), rng.uniform(1.6, 4.6)
        taper = np.clip(1 - (np.abs((xx - cx + W / 2) % W - W / 2) / w) ** 2, 0, 1) * thick
        on = (np.abs(yy - cy - 2 * np.sin(xx * .02 + cx)) < taper) & (b["cov"] == 0)
        b["cov"][on], b["L"][on], b["R"][on] = 1, .52, .52
    return b


BLOCKS = {f.__name__.replace("_", "-"): f for f in (
    city_far, city_mid, city_near, ghats_far, ghats_mid, ghats_near, desert_far, desert_mid, desert_near,
    hills_far, hills_mid, hills_near, ladakh_far, ladakh_mid, ladakh_near, sky_clouds)}

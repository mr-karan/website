"""Land: noise, erosion, and the look across it. Everything repeats in x, so the strips loop."""

import numpy as np
from numba import njit, prange
from scipy import ndimage as ndi

TAU = 6.283185307


# ------------------------------------------------------------------ noise
@njit(cache=True)
def _hash(ix, iz, seed):
    n = (ix * 374761393 + iz * 668265263 + seed * 1442695041) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return n ^ (n >> 16)


@njit(cache=True)
def _slope(h):
    a = (h & 0xFFFF) / 65536.0 * TAU
    return np.cos(a), np.sin(a)


@njit(parallel=True, cache=True)
def gnoise(X, Z, period, seed):
    """Gradient noise and its two derivatives. Repeats in X every `period`, a whole number."""
    rows, cols = X.shape
    out = np.empty((3, rows, cols), np.float32)
    for r in prange(rows):
        for c in range(cols):
            x, z = X[r, c], Z[r, c]
            ix, iz = int(np.floor(x)), int(np.floor(z))
            fx, fz = x - ix, z - iz
            x0, x1 = ix % period, (ix + 1) % period
            u = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
            v = fz * fz * fz * (fz * (fz * 6 - 15) + 10)
            du = 30 * fx * fx * (fx * (fx - 2) + 1)
            dv = 30 * fz * fz * (fz * (fz - 2) + 1)
            gax, gaz = _slope(_hash(x0, iz, seed))
            gbx, gbz = _slope(_hash(x1, iz, seed))
            gcx, gcz = _slope(_hash(x0, iz + 1, seed))
            gdx, gdz = _slope(_hash(x1, iz + 1, seed))
            va = gax * fx + gaz * fz
            vb = gbx * (fx - 1) + gbz * fz
            vc = gcx * fx + gcz * (fz - 1)
            vd = gdx * (fx - 1) + gdz * (fz - 1)
            k = va - vb - vc + vd
            n = va + u * (vb - va) + v * (vc - va) + u * v * k
            dx = gax + u * (gbx - gax) + v * (gcx - gax) + u * v * (gax - gbx - gcx + gdx) + du * (vb - va + v * k)
            dz = gaz + u * (gbz - gaz) + v * (gcz - gaz) + u * v * (gaz - gbz - gcz + gdz) + dv * (vc - va + u * k)
            out[0, r, c] = n * 1.5
            out[1, r, c] = dx * 1.5
            out[2, r, c] = dz * 1.5
    return out


def grid(nx, nz, period):
    """Sample points for a field `period` units across, and how deep it runs in the same units."""
    span = period * nz / nx
    x = np.linspace(0, period, nx, endpoint=False, dtype=np.float32)
    z = np.linspace(0, span, nz, endpoint=False, dtype=np.float32)
    return *np.meshgrid(x, z), span


def fbm(X, Z, period, seed, octaves=5, gain=0.5):
    total, weight, amp, freq = np.zeros_like(X), 0, 1.0, 1
    for o in range(octaves):
        total += amp * gnoise(X * freq, Z * freq, period * freq, seed + o * 17)[0]
        weight += amp
        amp *= gain
        freq *= 2
    return total / weight


def swiss(X, Z, period, seed, octaves=7, gain=0.52, warp=0.16):
    """Ridged noise that drags later octaves down the slopes of earlier ones, which already
    reads as worn ridgelines before any erosion has run."""
    total, amp, freq = np.zeros_like(X), 1.0, 1
    dx, dz = np.zeros_like(X), np.zeros_like(X)
    for o in range(octaves):
        n = gnoise((X + warp * dx) * freq, (Z + warp * dz) * freq, period * freq, seed + o * 31)
        ridge = 1 - np.abs(n[0]) * 1.25
        w = amp * np.clip(total, 0.0, 1.0) if o else amp
        total += w * ridge * (0.55 if o else 1.0)
        side = -np.sign(n[0])
        dx += w * n[1] * side
        dz += w * n[2] * side
        amp *= gain
        freq *= 2
    return total


# ------------------------------------------------------------------ erosion
@njit(cache=True)
def erode(H, drops, seed, inertia=0.06, capacity=6.0, deposit=0.25, bite=0.32,
          evaporation=0.015, gravity=5.0, steps=64, radius=2):
    """Rain on the land one drop at a time, letting each carry soil downhill. Changes H."""
    np.random.seed(seed)
    nz, nx = H.shape
    brush, total = [], 0.0
    for dz in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            d = np.sqrt(dx * dx + dz * dz)
            if d <= radius:
                w = 1 - d / (radius + 0.5)
                brush.append((dz, dx, w))
                total += w

    for _ in range(drops):
        x = np.random.random() * nx
        z = np.random.random() * (nz - 3) + 1
        dirx, dirz, speed, water, soil = 0.0, 0.0, 1.0, 1.0, 0.0
        for _step in range(steps):
            ix, iz = int(x), int(z)
            fx, fz = x - ix, z - iz
            x0, x1 = ix % nx, (ix + 1) % nx
            h00, h10, h01, h11 = H[iz, x0], H[iz, x1], H[iz + 1, x0], H[iz + 1, x1]
            gx = (h10 - h00) * (1 - fz) + (h11 - h01) * fz
            gz = (h01 - h00) * (1 - fx) + (h11 - h10) * fx
            here = h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz
            dirx = dirx * inertia - gx * (1 - inertia)
            dirz = dirz * inertia - gz * (1 - inertia)
            length = np.sqrt(dirx * dirx + dirz * dirz)
            if length < 1e-9:
                break
            dirx /= length
            dirz /= length
            x = x + dirx
            z = z + dirz
            if z < 1 or z >= nz - 2:
                break
            x = x % nx
            jx, jz = int(x), int(z)
            tx, tz = x - jx, z - jz
            y0, y1 = jx % nx, (jx + 1) % nx
            there = (H[jz, y0] * (1 - tx) * (1 - tz) + H[jz, y1] * tx * (1 - tz)
                     + H[jz + 1, y0] * (1 - tx) * tz + H[jz + 1, y1] * tx * tz)
            drop = there - here
            room = max(-drop, 0.0004) * speed * water * capacity
            if soil > room or drop > 0:
                left = min(drop, soil) if drop > 0 else (soil - room) * deposit
                soil -= left
                H[iz, x0] += left * (1 - fx) * (1 - fz)
                H[iz, x1] += left * fx * (1 - fz)
                H[iz + 1, x0] += left * (1 - fx) * fz
                H[iz + 1, x1] += left * fx * fz
            else:
                taken = min((room - soil) * bite, -drop)
                for (oz, ox, w) in brush:
                    zz = iz + oz
                    if 0 <= zz < nz:
                        H[zz, (ix + ox) % nx] -= taken * w / total
                soil += taken
            speed = np.sqrt(max(0.0, speed * speed - drop * gravity))
            water *= 1 - evaporation
    return H


# ------------------------------------------------------------------ the look across
@njit(parallel=True, cache=True)
def project(H, tilt, width, height, rise, foot):
    """Look level across the land from the front row (z = 0), each row back sitting `tilt`
    higher on the page. Returns the z each pixel hits, or -1 for sky. There is no
    perspective, so the strips loop."""
    nz, nx = H.shape
    hit = np.full((height, width), -1.0, np.float32)
    for c in prange(width):
        gx = c * nx / width
        x0 = int(gx) % nx
        x1 = (x0 + 1) % nx
        fx = gx - int(gx)
        top = float(height)                                # rows above this are still bare
        last = np.nan
        for iz in range(nz):
            h = H[iz, x0] * (1 - fx) + H[iz, x1] * fx
            y = height - (foot + h * rise + iz * tilt)
            if y < top:
                for r in range(int(np.ceil(max(y, 0.0))), min(int(np.ceil(top)), height)):
                    if hit[r, c] < 0:
                        # between two rows, so slopes shade smoothly
                        t = min((r - y) / (last - y), 1.0) if last > y else 0.0
                        hit[r, c] = max(iz - t, 0.0)
                top = y
            last = y
    return hit


def sample(field, hit, width):
    """A field's value where each pixel lands."""
    nz, nx = field.shape
    z = np.clip(hit, 0, nz - 1.001)
    x = np.broadcast_to(np.arange(width) * nx / width, hit.shape)
    return ndi.map_coordinates(field, [z, x % nx], order=1, mode="grid-wrap")


def blur(a, sigma):
    return ndi.gaussian_filter(a, sigma, mode=("nearest", "wrap"))


def norm(a, lo=0.0, hi=100.0):
    """Stretch the range between two percentiles over 0 to 1."""
    p, q = np.percentile(a, [lo, hi])
    return np.clip((a - p) / (q - p + 1e-9), 0, 1)

#!/usr/bin/env python3
"""
vectorize.py — DiffVG warm-start VECTORIZE stage (EXPERIMENTAL)
(specs/papertiger-evolve.org id:evolve-vectorize).

Fit a FIXED set of open centerline stroke primitives to the three dreamed
age keys (cub → scout → elder). Each key warm-starts FROM the previous
key's paths so topology and index-correspondence are by construction.

STATUS [2026-07-17/18]: free-point Adam on a few polylines against dense
dream PNGs CRUMPLES the seed (scribbles, not tiger). Do NOT ship its
output as the default keys. Shippable geometry is Lever-1 parametric:

  node scripts/bestiary/cli.mjs all

Use this script as a research spike only (or after a tighter LIVE/template
re-architecture). Requires the bestiary venv (pydiffvg + torch).

usage:
  scripts/bestiary/.venv/bin/python scripts/bestiary/vectorize.py \\
      [--canvas 160] [--iters 200] [--out priv/static/papertiger]
"""
from __future__ import annotations

import argparse
import math
import os
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

# ---------------------------------------------------------------------------
# paths
# ---------------------------------------------------------------------------
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DREAMS = ROOT / "priv" / "papertiger" / "dreams" / "anima"
DEFAULT_OUT = ROOT / "priv" / "static" / "papertiger"

INK = (0xEE / 255.0, 0x92 / 255.0, 0x30 / 255.0)  # #ee9230
SOUL_RGB = (0x2A / 255.0, 0x1A / 255.0, 0x0F / 255.0)
BOX = 150.0  # house viewBox

# shared topology — fixed counts, fixed order (ring · face · eye)
N_RING = 48
N_FACE = 24
N_SOUL = 24
ORDER = ("cub", "scout", "elder")

# source dream rasters (canon culls: open-ensō elder; scout-white is the
# line-art scout — the full gongbi scout.png is too dense for a few strokes)
SOURCES = {
    "cub": DREAMS / "cub.png",
    "scout": DREAMS / "scout-white.png",
    "elder": DREAMS / "age-elder-v2.png",
}


def _require_pydiffvg():
    try:
        import pydiffvg  # noqa: F401
        return __import__("pydiffvg")
    except Exception as e:
        sys.stderr.write(
            "pydiffvg not available in this interpreter.\n"
            f"  use: {HERE}/.venv/bin/python {HERE}/vectorize.py\n"
            f"  error: {e}\n"
        )
        sys.exit(1)


# ---------------------------------------------------------------------------
# template — parametric shared-topology seed (Lever-1 geometry, then DiffVG
# deforms it toward the dream). Cub seed is lively; elder seed is open ensō.
# ---------------------------------------------------------------------------
def _resample(anchors, n, closed=False):
    pts = list(anchors)
    if closed:
        pts = pts + [pts[0]]
    seglen, cum, total = [], [0.0], 0.0
    for i in range(len(pts) - 1):
        d = math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
        seglen.append(d)
        total += d
        cum.append(total)
    if total <= 0:
        return [pts[0][:] for _ in range(n)]
    out = []
    for k in range(n):
        s = (k / (n if closed else n - 1)) * total
        i = 0
        while i < len(cum) - 2 and cum[i + 1] < s:
            i += 1
        f = (s - cum[i]) / seglen[i] if seglen[i] else 0.0
        out.append([
            pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f,
            pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f,
        ])
    return out


def _enso(cx, cy, r, gap, gap_at, swell=0.06, tail=0.0, rx=1.0, ry=1.0, n=160):
    a0 = gap_at + gap / 2
    a1 = gap_at + 2 * math.pi - gap / 2
    pts = []
    for i in range(n + 1):
        t = i / n
        a = a0 + (a1 - a0) * t
        rr = r * (1 + swell * math.sin(a * 2 + 1.1) - 0.10 * math.cos(a))
        pts.append([cx + rr * rx * math.cos(a), cy + rr * ry * math.sin(a)])
    if tail:
        last = pts[-1]
        pts.append([last[0] - tail, last[1] - tail * 0.2])
        pts.append([last[0] - tail * 1.3, last[1] + tail * 0.7])
    return pts


def _face(cx, cy, scale, drop, spread):
    y, x = cy - 6 + drop, cx - 2
    z, w = 6 * scale, 12 * spread
    return [
        [x - z, y], [x - z * 0.4, y - z * 0.8], [x, y - z * 0.2],
        [x + z * 0.5, y - z], [x + z, y - z * 0.1],
        [x + z * 0.3, y + z * 0.5],
        [x + z + w, y + z * 0.9], [x + z, y + z * 1.1],
        [x - z, y + z * 1.2], [x - z - w, y + z * 1.0],
    ]


def _soul(cx, cy, r, n=28):
    return [
        [cx + 4 + r * math.cos(2 * math.pi * i / n),
         cy + 2 + r * math.sin(2 * math.pi * i / n)]
        for i in range(n + 1)
    ]


def seed_template(age: str, canvas: int):
    """House 150-space seed, scaled into canvas pixels."""
    # seeds in house 150 space
    seeds = {
        "cub": dict(
            ring=_resample(_enso(75, 76, 33, 0.45, -1.15, 0.10, 16, 1.12, 0.92), N_RING),
            face=_resample(_face(75, 76, 1.15, 2, 1.15), N_FACE),
            soul=_resample(_soul(75, 76, 6.5), N_SOUL, closed=True),
            stroke_w=2.8, soul_opacity=1.0, face_opacity=1.0,
        ),
        "scout": dict(
            ring=_resample(_enso(75, 76, 40, 0.9, -0.7, 0.06, 6, 1.04, 0.98), N_RING),
            face=_resample(_face(75, 76, 0.9, -2, 1.4), N_FACE),
            soul=_resample(_soul(75, 76, 4.2), N_SOUL, closed=True),
            stroke_w=2.6, soul_opacity=0.85, face_opacity=1.0,
        ),
        "elder": dict(
            ring=_resample(_enso(75, 76, 45, 1.15, -0.55, 0.03, 0, 1, 1), N_RING),
            face=_resample(_face(75, 76, 0.55, 0, 0.5), N_FACE),
            soul=_resample(_soul(75, 76, 2.2), N_SOUL, closed=True),
            stroke_w=3.2, soul_opacity=0.0, face_opacity=0.8,
        ),
    }
    s = seeds[age]
    scale = canvas / BOX

    def to_canvas(pts):
        return torch.tensor([[p[0] * scale, p[1] * scale] for p in pts], dtype=torch.float32)

    return {
        "ring": to_canvas(s["ring"]),
        "face": to_canvas(s["face"]),
        "soul": to_canvas(s["soul"]),
        "stroke_w": torch.tensor(s["stroke_w"] * scale, dtype=torch.float32),
        "soul_opacity": torch.tensor(s["soul_opacity"], dtype=torch.float32),
        "face_opacity": torch.tensor(s["face_opacity"], dtype=torch.float32),
    }


# ---------------------------------------------------------------------------
# target prep — ink (orange) + soul (dark) on white, canvas×canvas
# ---------------------------------------------------------------------------
def load_target(path: Path, canvas: int) -> torch.Tensor:
    im = Image.open(path).convert("RGBA")
    # fit into canvas keeping aspect, on white
    im.thumbnail((canvas, canvas), Image.Resampling.LANCZOS)
    bg = Image.new("RGBA", (canvas, canvas), (255, 255, 255, 255))
    ox = (canvas - im.width) // 2
    oy = (canvas - im.height) // 2
    bg.paste(im, (ox, oy), im)
    arr = np.asarray(bg.convert("RGB"), dtype=np.float32) / 255.0  # HWC
    return torch.from_numpy(arr)


def ink_weight(target: torch.Tensor) -> torch.Tensor:
    """Per-pixel weight favoring orange ink + dark soul over white paper."""
    # darkness of non-white marks
    lum = target.mean(dim=-1)
    mark = (1.0 - lum).clamp(0, 1)
    # orange-ness: high R, mid G, low B relative
    r, g, b = target[..., 0], target[..., 1], target[..., 2]
    orange = (r - b).clamp(0, 1) * (1.0 - (g - r).abs().clamp(0, 1))
    dark = ((0.3 - lum).clamp(0, 1) * 3.0).clamp(0, 1)  # soul ink
    return (0.55 * mark + 0.30 * orange + 0.40 * dark).clamp(0, 1)


# ---------------------------------------------------------------------------
# DiffVG scene — fixed topology: open ring, open face, closed soul fill
# ---------------------------------------------------------------------------
def make_scene(pydiffvg, params, canvas: int):
    ring = params["ring"]
    face = params["face"]
    soul = params["soul"]
    sw = params["stroke_w"].clamp(0.5, 24.0)
    face_a = params["face_opacity"].clamp(0.0, 1.0)
    soul_a = params["soul_opacity"].clamp(0.0, 1.0)

    # open polylines: N points → N-1 linear segments
    # closed soul: N points → N linear segments (last→first)
    ncp_ring = torch.zeros(ring.shape[0] - 1, dtype=torch.int32)
    ncp_face = torch.zeros(face.shape[0] - 1, dtype=torch.int32)
    ncp_soul = torch.zeros(soul.shape[0], dtype=torch.int32)

    ink = torch.tensor([*INK, 1.0], dtype=torch.float32)
    face_col = torch.tensor([*INK, 1.0], dtype=torch.float32)
    face_col = face_col.clone()
    face_col[3] = face_a
    soul_col = torch.tensor([*SOUL_RGB, 1.0], dtype=torch.float32)
    soul_col = soul_col.clone()
    soul_col[3] = soul_a

    shapes = [
        pydiffvg.Path(num_control_points=ncp_ring, points=ring,
                      stroke_width=sw, is_closed=False),
        pydiffvg.Path(num_control_points=ncp_face, points=face,
                      stroke_width=sw * 0.7, is_closed=False),
        pydiffvg.Path(num_control_points=ncp_soul, points=soul,
                      stroke_width=torch.tensor(1.0), is_closed=True),
    ]
    groups = [
        pydiffvg.ShapeGroup(shape_ids=torch.tensor([0]), fill_color=None, stroke_color=ink),
        pydiffvg.ShapeGroup(shape_ids=torch.tensor([1]), fill_color=None, stroke_color=face_col),
        # soul is filled dark ink — the eye
        pydiffvg.ShapeGroup(shape_ids=torch.tensor([2]), fill_color=soul_col, stroke_color=None),
    ]
    return shapes, groups


def render(pydiffvg, params, canvas: int, seed: int = 0) -> torch.Tensor:
    shapes, groups = make_scene(pydiffvg, params, canvas)
    scene_args = pydiffvg.RenderFunction.serialize_scene(canvas, canvas, shapes, groups)
    # samples_x, samples_y, seed
    img = pydiffvg.RenderFunction.apply(canvas, canvas, 2, 2, seed, None, *scene_args)
    # HWC RGBA → composite over white
    rgb, a = img[..., :3], img[..., 3:4]
    return rgb * a + (1.0 - a)


# Age law for attribute tracks — geometry is optimized; opacity is LAW, not free.
# (guardrail 3: soul fades by age; fused elder = opacity 0, geometry held)
AGE_LAW = {
    "cub": {"face_opacity": 1.0, "soul_opacity": 1.0, "stroke_w_max": 6.0},
    "scout": {"face_opacity": 1.0, "soul_opacity": 0.85, "stroke_w_max": 7.0},
    "elder": {"face_opacity": 0.8, "soul_opacity": 0.0, "stroke_w_max": 8.0},
}


def fit_age(pydiffvg, target: torch.Tensor, init: dict, iters: int, lr: float, canvas: int, label: str):
    """Adam-fit stroke points (+ width) to target. Opacities pinned by age law."""
    law = AGE_LAW[label]
    params = {
        "ring": init["ring"].detach().clone().requires_grad_(True),
        "face": init["face"].detach().clone().requires_grad_(True),
        "soul": init["soul"].detach().clone().requires_grad_(True),
        "stroke_w": init["stroke_w"].detach().clone().requires_grad_(True),
        # pinned (no grad) — the ages law owns these tracks
        "face_opacity": torch.tensor(law["face_opacity"], dtype=torch.float32),
        "soul_opacity": torch.tensor(law["soul_opacity"], dtype=torch.float32),
    }

    opt = torch.optim.Adam(
        [
            {"params": [params["ring"], params["face"], params["soul"]], "lr": lr},
            {"params": [params["stroke_w"]], "lr": lr * 0.25},
        ]
    )
    w = ink_weight(target)
    tgt = target.permute(2, 0, 1).unsqueeze(0)  # NCHW
    tgt_blur = F.avg_pool2d(F.pad(tgt, (1, 1, 1, 1), mode="replicate"), 3, stride=1)
    tgt_blur = tgt_blur.squeeze(0).permute(1, 2, 0)

    best_loss, best = float("inf"), None
    for i in range(iters):
        opt.zero_grad()
        img = render(pydiffvg, params, canvas, seed=i)
        per = (img - tgt_blur).pow(2).mean(dim=-1)
        loss = (per * (0.35 + 1.8 * w)).mean()
        # smoothness keeps strokes from crumpling under Adam
        for key in ("ring", "face", "soul"):
            p = params[key]
            loss = loss + 4e-4 * (p[1:] - p[:-1]).pow(2).mean()
        # mild pull toward previous / seed shape so warm-start stays coherent
        for key in ("ring", "face", "soul"):
            loss = loss + 1e-4 * (params[key] - init[key].detach()).pow(2).mean()

        loss.backward()
        for p in (params["ring"], params["face"], params["soul"], params["stroke_w"]):
            if p.grad is not None:
                p.grad.data.clamp_(-0.5, 0.5)
        opt.step()

        with torch.no_grad():
            for key in ("ring", "face", "soul"):
                params[key].data.clamp_(2.0, canvas - 2.0)
            # floor width so the house body stays dash-drawable / readable
            lo = 2.4 * (canvas / BOX)
            hi = law["stroke_w_max"] * (canvas / BOX)
            params["stroke_w"].data.clamp_(lo, hi)

        lv = float(loss.detach())
        if lv < best_loss:
            best_loss = lv
            best = {k: v.detach().clone() for k, v in params.items()}
        if (i + 1) % max(1, iters // 5) == 0 or i == 0:
            print(f"  [{label}] iter {i+1:4d}/{iters}  loss={lv:.5f}  best={best_loss:.5f}", flush=True)

    return best if best is not None else {k: v.detach().clone() for k, v in params.items()}


# ---------------------------------------------------------------------------
# emit house SVGs (viewBox 150, body/ring·face + soul/eye) — topology contract
# ---------------------------------------------------------------------------
def to_house(pts_canvas: torch.Tensor, canvas: int) -> list:
    s = BOX / canvas
    return [[float(p[0]) * s, float(p[1]) * s] for p in pts_canvas.detach().cpu()]


def path_d(pts, closed=False):
    d = "M" + "L".join(f"{p[0]:.2f} {p[1]:.2f}" for p in pts)
    return d + ("Z" if closed else "")


def write_house_svg(path: Path, ring, face, soul, face_op, soul_op, stroke_w_house):
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150" width="150" height="150">
  <g id="body" fill="none" stroke="#ee9230" stroke-width="{stroke_w_house:.2f}" stroke-linecap="round" stroke-linejoin="round">
    <path id="ring" d="{path_d(ring)}"/>
    <path id="face" opacity="{face_op:.3f}" d="{path_d(face)}"/>
  </g>
  <g id="soul" fill="#2a1a0f" stroke="none" opacity="{soul_op:.3f}">
    <path id="eye" d="{path_d(soul, closed=True)}"/>
  </g>
</svg>
"""
    path.write_text(svg)


def write_preview(path: Path, img: torch.Tensor):
    arr = (img.detach().cpu().clamp(0, 1).numpy() * 255).astype(np.uint8)
    Image.fromarray(arr).save(path)


# ---------------------------------------------------------------------------
# main — warm-start chain
# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser(description="DiffVG warm-start age vectorizer")
    ap.add_argument("--canvas", type=int, default=160)
    ap.add_argument("--iters", type=int, default=200)
    ap.add_argument("--lr", type=float, default=0.8)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--preview", type=Path, default=None,
                    help="dir for fit previews (default: out/_diffvg_preview)")
    ap.add_argument("--seed-only", action="store_true",
                    help="skip DiffVG fit; emit parametric seeds (debug)")
    args = ap.parse_args()

    pydiffvg = _require_pydiffvg()
    pydiffvg.set_use_gpu(torch.cuda.is_available())
    device_note = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"diffvg vectorize · device={device_note} · canvas={args.canvas} · iters={args.iters}", flush=True)

    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    preview = args.preview or (out / "_diffvg_preview")
    preview.mkdir(parents=True, exist_ok=True)

    # warm-start chain: cub fit → scout init from cub → elder init from scout
    prev = None
    results = {}
    for age in ORDER:
        src = SOURCES[age]
        if not src.exists():
            raise SystemExit(f"missing dream key: {src}")
        target = load_target(src, args.canvas)
        print(f"\n=== {age} ← {src.name} ===")

        if prev is None:
            init = seed_template(age, args.canvas)
        else:
            # inherit GEOMETRY from previous age (topology by construction);
            # re-seed width + opacities from this age's template so the chain
            # does not inherit a collapsed stroke weight.
            seed = seed_template(age, args.canvas)
            init = {
                "ring": prev["ring"].detach().clone(),
                "face": prev["face"].detach().clone(),
                "soul": prev["soul"].detach().clone(),
                "stroke_w": seed["stroke_w"].detach().clone(),
                "face_opacity": seed["face_opacity"].detach().clone(),
                "soul_opacity": seed["soul_opacity"].detach().clone(),
            }

        if args.seed_only:
            fitted = init
        else:
            fitted = fit_age(
                pydiffvg, target, init,
                iters=args.iters, lr=args.lr, canvas=args.canvas, label=age,
            )

        # render + preview
        with torch.no_grad():
            img = render(pydiffvg, fitted, args.canvas, seed=0)
        write_preview(preview / f"{age}_fit.png", img)
        write_preview(preview / f"{age}_target.png", target)

        # house SVG
        ring = to_house(fitted["ring"], args.canvas)
        face = to_house(fitted["face"], args.canvas)
        soul = to_house(fitted["soul"], args.canvas)
        sw_house = float(fitted["stroke_w"].detach()) * (BOX / args.canvas)
        face_op = float(fitted["face_opacity"].detach())
        soul_op = float(fitted["soul_opacity"].detach())
        if age == "elder":
            soul_op = 0.0  # fused by law

        dest = out / f"{age}_age.svg"
        write_house_svg(dest, ring, face, soul, face_op, soul_op, max(1.6, sw_house))
        print(f"  → {dest.relative_to(ROOT)}  (sw={sw_house:.2f}, soul_a={soul_op:.2f})")

        results[age] = fitted
        prev = fitted

    # topology self-check
    print("\n=== topology check ===")
    for age in ORDER:
        text = (out / f"{age}_age.svg").read_text()
        assert 'id="body"' in text and 'id="soul"' in text
        assert 'id="g10"' not in text
        assert 'id="ring"' in text and 'id="face"' in text and 'id="eye"' in text
    # point counts via path command counts
    def cmds(svg, pid):
        import re
        m = re.search(rf'id="{pid}"[^>]*\bd="([^"]*)"', svg)
        d = m.group(1)
        return len(re.findall(r"[MLHVCSQTAZ]", d, flags=re.I)) - 1  # after leading M

    c0 = {pid: cmds((out / "cub_age.svg").read_text(), pid) for pid in ("ring", "face", "eye")}
    for age in ORDER[1:]:
        for pid, n in c0.items():
            n2 = cmds((out / f"{age}_age.svg").read_text(), pid)
            assert n2 == n, f"{age}/{pid}: {n2} ≠ cub {n}"
    print(f"  shared point-cmds: ring={c0['ring']} face={c0['face']} eye={c0['eye']}")
    print("done. next: node scripts/bestiary/cli.mjs bake")


if __name__ == "__main__":
    main()

"""Make old-style (lowercase) number copies of OFL fonts, for Canva.

Canva has no switch for old-style numbers, so this makes a renamed copy of a
font whose plain digits ARE the old-style ones. Upload the copy to Canva
(Brand Kit or Uploads) and use it where you want old-style numbers.

  python tools/oldstyle.py SOURCE.ttf "New Family" OUT_DIR [--weights 400,700]

- Variable fonts are cut to static weights (Canva only uses one instance).
- Digits 0-9 are pointed at the font's onum (or onum+pnum) glyphs.
- The family is renamed. OFL fonts with a Reserved Font Name must not keep
  that name in a changed copy: pick a new family name, and keep OFL.txt.
- Deterministic: same input, same output.

Needs fontTools (pip install fonttools).
"""
import argparse
import os
import sys

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

DIGITS = [ord(c) for c in "0123456789"]


def subst_map(font, tags):
    """Single substitutions for the given features, merged in order."""
    out = {}
    if "GSUB" not in font:
        return out
    g = font["GSUB"].table
    for tag in tags:
        for fr in g.FeatureList.FeatureRecord:
            if fr.FeatureTag != tag:
                continue
            for li in fr.Feature.LookupListIndex:
                lk = g.LookupList.Lookup[li]
                for st in lk.SubTable:
                    if lk.LookupType == 7:
                        st = st.ExtSubTable
                    m = getattr(st, "mapping", None)
                    if m:
                        for a, b in m.items():
                            out.setdefault(a, b)
    return out


def rename(font, family, style):
    name = font["name"]
    full = f"{family} {style}" if style != "Regular" else family
    ps = (family + "-" + style).replace(" ", "")
    keep = {0, 7, 8, 9, 11, 12, 13, 14}
    name.names = [r for r in name.names if r.nameID in keep]
    for nid, val in {1: family if style in ("Regular", "Bold") else f"{family} {style}", 2: style if style in ("Regular", "Bold") else "Regular", 3: f"{ps};oldstyle", 4: full, 5: "Version 1.000; old-style digits", 6: ps, 16: family, 17: style}.items():
        name.setName(val, nid, 3, 1, 0x409)
    if "CFF " in font:
        font["CFF "].cff.fontNames = [ps]


def make(src, family, out_dir, weights):
    os.makedirs(out_dir, exist_ok=True)
    made = []
    base = TTFont(src)
    is_var = "fvar" in base
    axes = {a.axisTag: a for a in base["fvar"].axes} if is_var else {}
    for w in weights if is_var else [None]:
        f = TTFont(src)
        if is_var:
            loc = {"wght": w} if "wght" in axes else {}
            for tag, a in axes.items():
                if tag != "wght":
                    loc[tag] = a.defaultValue
            f = instancer.instantiateVariableFont(f, loc, updateFontNames=False)
        m = subst_map(f, ["pnum", "onum"])
        onum = subst_map(f, ["onum"])
        cmap = f.getBestCmap()
        changed = 0
        for cp in DIGITS:
            g = cmap.get(cp)
            if not g:
                continue
            target = onum.get(g)
            if target and target in m:
                target = m.get(target, target)
            if not target:
                continue
            for t in f["cmap"].tables:
                if cp in t.cmap:
                    t.cmap[cp] = target
            changed += 1
        if changed < 10:
            print(f"{src}: only {changed} of 10 digits have old-style forms; skipped", file=sys.stderr)
            continue
        wt = w if w is not None else f["OS/2"].usWeightClass
        style = "Bold" if wt >= 700 else "Regular" if wt <= 400 else {500: "Medium", 600: "SemiBold"}.get(int(wt), "Regular")
        f["OS/2"].usWeightClass = int(wt)
        f["OS/2"].fsSelection = (f["OS/2"].fsSelection & ~0b1100001) | (0b100000 if style == "Bold" else 0b1000000)
        f["head"].macStyle = 1 if style == "Bold" else 0
        rename(f, family, style)
        for t in ("STAT", "fvar", "gvar", "avar", "HVAR", "MVAR"):
            if t in f:
                del f[t]
        out = os.path.join(out_dir, f"{family.replace(' ', '')}-{style}.ttf")
        f.save(out)
        made.append(out)
    return made


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("family")
    ap.add_argument("out_dir")
    ap.add_argument("--weights", default="400,700")
    a = ap.parse_args()
    for p in make(a.src, a.family, a.out_dir, [int(x) for x in a.weights.split(",")]):
        print(p)

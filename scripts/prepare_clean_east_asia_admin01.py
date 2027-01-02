#!/usr/bin/env python3
"""
Builds pristine, zero-sliver Level-1 (Admin-1) and Level-0 (Country) GeoJSONs
for Japan (392), South Korea (410), North Korea (408), and Vietnam (704)
directly from official GADM 4.1 Level-1 & Level-0 boundaries (same geometry
tree as GADM 4.1 Level-2 sub-regions, without any interior municipal cracks!).

For North Korea (14 -> 11) and Vietnam (2025 reform: 63 -> 34), uses Shapely
morphological clean_union so merged provincial borders dissolve completely
with zero interior micro-slivers.
"""
import json
from shapely.geometry import shape, mapping, Polygon, MultiPolygon
from shapely.ops import unary_union
from shapely import make_valid

from prepare_east_asia_subregions import (
    JPN_PARENT_MAP,
    KOR_PARENT_MAP,
    PRK_PARENT_MAP,
    VNM_PARENT_MAP,
)

RAW_DIR = "/tmp/map_raw/east_asia_adm2"


def clean_single_geom(geom_dict, tol=0.0005, min_hole_area=0.0005):
    s = make_valid(shape(geom_dict))
    if tol > 0:
        s = s.simplify(tol, preserve_topology=True)
    return _strip_micro_holes(s, min_hole_area)


def clean_union_geoms(geom_dicts, tol=0.0005, min_hole_area=0.002):
    if len(geom_dicts) == 1:
        return clean_single_geom(geom_dicts[0], tol=tol, min_hole_area=min_hole_area)
    # Seal floating-point ~50m GADM seam gaps between merged provinces before union
    shps = [make_valid(shape(g)).buffer(0.0006) for g in geom_dicts]
    u = unary_union(shps).buffer(-0.0006)
    if tol > 0:
        u = u.simplify(tol, preserve_topology=True)
    return _strip_micro_holes(u, min_hole_area)


def _strip_micro_holes(geom, min_hole_area):
    def clean_poly(p: Polygon) -> Polygon:
        interiors = [r for r in p.interiors if Polygon(r).area >= min_hole_area]
        return Polygon(p.exterior, interiors)

    if isinstance(geom, Polygon):
        out = clean_poly(geom)
    elif isinstance(geom, MultiPolygon):
        kept = [clean_poly(p) for p in geom.geoms if p.area >= 1e-6]
        out = MultiPolygon(kept) if len(kept) > 1 else (kept[0] if kept else geom)
    else:
        # GeometryCollection -> extract polygon parts
        polys = []
        for g in getattr(geom, "geoms", []):
            if isinstance(g, Polygon) and g.area >= 1e-6:
                polys.append(clean_poly(g))
            elif isinstance(g, MultiPolygon):
                for p in g.geoms:
                    if p.area >= 1e-6:
                        polys.append(clean_poly(p))
        out = MultiPolygon(polys) if len(polys) > 1 else (polys[0] if polys else geom)
    return mapping(out)


def count_holes(geom_dict):
    t = geom_dict["type"]
    polys = [geom_dict["coordinates"]] if t == "Polygon" else geom_dict["coordinates"]
    return len(polys), sum(max(0, len(p) - 1) for p in polys)


def build_country(iso: str, code: str, parent_map: dict, tol_l1=0.0006, tol_l0=0.001):
    # Level-1
    fc1 = json.load(open(f"{RAW_DIR}/gadm41_{iso}_1.json", "r", encoding="utf-8"))
    grouped: dict[str, list[dict]] = {}
    unmapped = set()
    for f in fc1["features"]:
        n1 = f["properties"].get("NAME_1", "")
        par = parent_map.get(n1)
        if not par:
            unmapped.add(n1)
            continue
        pid = par[0]
        grouped.setdefault(pid, []).append(f["geometry"])

    if unmapped:
        raise RuntimeError(f"Unmapped NAME_1 in {iso}_1: {unmapped}")

    l1_out = {}
    total_l1_holes = 0
    for pid, geoms in sorted(grouped.items()):
        # Preserve real enclave holes (like Seoul inside Gyeonggi-do, Lake Biwa in Shiga)
        # while dropping any microscopic sliver holes (< 0.002 deg^2 ≈ 20 km^2)
        g = clean_union_geoms(geoms, tol=tol_l1, min_hole_area=0.002)
        _, h = count_holes(g)
        total_l1_holes += h
        l1_out[pid] = g

    # Level-0 (official GADM country outline, zero internal seams)
    fc0 = json.load(open(f"{RAW_DIR}/gadm41_{iso}_0.json", "r", encoding="utf-8"))
    l0_geom = clean_union_geoms([f["geometry"] for f in fc0["features"]], tol=tol_l0, min_hole_area=0.005)
    p0, h0 = count_holes(l0_geom)

    print(
        f"{iso} ({code}): L1={len(l1_out)} parents (total real holes={total_l1_holes}) | "
        f"L0 polys={p0}, holes={h0}"
    )

    with open(f"{RAW_DIR}/clean_admin01_{code}.json", "w", encoding="utf-8") as fp:
        json.dump({"level1": l1_out, "level0": l0_geom}, fp)


def main():
    build_country("JPN", "392", JPN_PARENT_MAP, tol_l1=0.0007, tol_l0=0.0012)
    build_country("KOR", "410", KOR_PARENT_MAP, tol_l1=0.0006, tol_l0=0.0010)
    build_country("PRK", "408", PRK_PARENT_MAP, tol_l1=0.0006, tol_l0=0.0010)
    build_country("VNM", "704", VNM_PARENT_MAP, tol_l1=0.0007, tol_l0=0.0012)


if __name__ == "__main__":
    main()

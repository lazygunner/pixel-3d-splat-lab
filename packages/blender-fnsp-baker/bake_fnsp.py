"""Standalone Blender 4.x/5.x Surface Gaussian Splat Baker (FNSP v1).

Samples any .blend scene or imported .glb/.gltf model into area-weighted,
tangent-aligned 3D surface Gaussian splats with exact analytical normals,
stratified 12-ray hemispherical AO, material palette IDs, and quantized
20-byte records compatible with Three.js WebGL2 and PICO Native XR decoders.

Usage:
    blender --background scene.blend --python bake_fnsp.py -- \
        --output scene.splat.bin --max-points 250000 --ao-rays 12

    blender --background --python bake_fnsp.py -- \
        --input model.glb --output model.splat.bin --max-points 180000 --all-faces
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
import struct
import sys

import bpy
from mathutils.bvhtree import BVHTree
import numpy as np

# Blender Z-up -> Web / glTF / PICO Y-up conversion matrix
Y_UP_AXES = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], dtype=float)
FNSP_MAGIC = b"FNSP"
FNSP_VERSION = 1
RECORD_STRIDE = 20


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Bake Blender scene or GLB into FNSP v1 surface splats.")
    parser.add_argument("--input", type=str, default=None, help="Optional .glb/.gltf file to import into an empty scene.")
    parser.add_argument("--output", type=str, required=True, help="Output .splat.bin path.")
    parser.add_argument("--max-points", type=int, default=250_000, help="Target maximum number of splats (1..450000).")
    parser.add_argument("--spacing", type=float, default=0.006, help="Base surface spacing in meters.")
    parser.add_argument("--ao-rays", type=int, default=12, help="Stratified hemisphere AO rays per splat.")
    parser.add_argument("--ao-distance", type=float, default=0.35, help="Hemisphere AO ray distance in meters.")
    parser.add_argument("--radius-mm", type=float, default=5.5, help="Default splat radius in millimeters.")
    parser.add_argument("--seed", type=int, default=2313, help="Deterministic RNG seed.")
    parser.add_argument(
        "--all-faces",
        action="store_true",
        help="Skip multi-camera BVH visibility culling (recommended for 360-degree XR objects).",
    )
    parser.add_argument(
        "--exclude",
        type=str,
        default="",
        help="Comma-separated object or collection names to exclude from baking.",
    )
    return parser.parse_args(argv)


def array_of(collection, key: str, width: int, dtype) -> np.ndarray:
    out = np.empty(len(collection) * width, dtype=dtype)
    collection.foreach_get(key, out)
    return out.reshape(-1, width)


def unit(v: np.ndarray) -> np.ndarray:
    return v / np.maximum(1e-10, np.linalg.norm(v, axis=-1, keepdims=True))


def linear_to_srgb(color: np.ndarray) -> np.ndarray:
    c = np.maximum(color, 0.0)
    return np.where(c <= 0.0031308, 12.92 * c, 1.055 * (c ** (1.0 / 2.4)) - 0.055)


def rgb_to_hex(rgb: np.ndarray) -> str:
    r, g, b = [int(round(np.clip(v, 0.0, 1.0) * 255)) for v in rgb[:3]]
    return f"#{r:02x}{g:02x}{b:02x}"


def material_info(material):
    """Resolve Principled BSDF base color, optional texture image, and emission strength."""
    base = np.array(material.diffuse_color[:3] if material else [0.55, 0.58, 0.56], dtype=float)
    emission = 0.0
    image = None
    if material and material.node_tree:
        shader = next((n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if shader:
            base_socket = shader.inputs.get("Base Color")
            if base_socket:
                base = np.array(base_socket.default_value[:3], dtype=float)
                if base_socket.is_linked:
                    upstream = base_socket.links[0].from_node
                    if upstream.type == "TEX_IMAGE" and upstream.image:
                        image = upstream.image
                        base = np.ones(3, dtype=float)
            emit_strength = shader.inputs.get("Emission Strength")
            if emit_strength and float(emit_strength.default_value) > 0.05:
                emission = min(1.0, float(emit_strength.default_value))
    if material and "fn_emissive" in material:
        emission = float(material["fn_emissive"])
    return base, emission, image


def geometry_parts(excluded_names: set[str]):
    """Yield evaluated Y-up triangle corners, normals, UVs, and materials."""
    deps = bpy.context.evaluated_depsgraph_get()
    excluded_objs = set()
    for name in excluded_names:
        col = bpy.data.collections.get(name)
        if col:
            excluded_objs.update(col.all_objects)

    for obj in sorted(bpy.context.scene.objects, key=lambda o: o.name):
        if (
            obj in excluded_objs
            or obj.name in excluded_names
            or obj.hide_render
            or obj.type not in ("MESH", "CURVE", "FONT", "SURFACE")
        ):
            continue
        ev = obj.evaluated_get(deps)
        mesh = ev.to_mesh()
        try:
            mesh.calc_loop_triangles()
            if not len(mesh.loop_triangles):
                continue
            matrix = np.asarray(ev.matrix_world)
            linear = Y_UP_AXES @ matrix[:3, :3]
            pos = array_of(mesh.vertices, "co", 3, "f4") @ linear.T + Y_UP_AXES @ matrix[:3, 3]
            normal = unit(array_of(mesh.corner_normals, "vector", 3, "f4") @ np.linalg.pinv(linear))
            vi = array_of(mesh.loop_triangles, "vertices", 3, "i4")
            li = array_of(mesh.loop_triangles, "loops", 3, "i4")
            if np.linalg.det(linear) < 0:
                vi, li = vi[:, ::-1], li[:, ::-1]
            mats = array_of(mesh.loop_triangles, "material_index", 1, "i4").ravel()
            uv_layer = mesh.uv_layers.active
            uv = array_of(uv_layer.data, "uv", 2, "f4") if uv_layer else np.zeros((len(mesh.loops), 2), dtype="f4")
            for mi in np.unique(mats):
                mask = mats == mi
                material = ev.material_slots[mi].material if mi < len(ev.material_slots) else None
                yield (obj, material, pos[vi[mask]].astype("f4"), normal[li[mask]].astype("f4"), uv[li[mask]])
        finally:
            ev.to_mesh_clear()


def noise3(points: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Smooth trilinear value noise for subtle painted surface grain."""
    grid = rng.uniform(-1.0, 1.0, (32, 32, 32))
    integer = np.floor(points).astype(int)
    blend = points - integer
    blend *= blend * (3.0 - 2.0 * blend)
    out = np.zeros(len(points))
    for x in (0, 1):
        for y in (0, 1):
            for z in (0, 1):
                ix = (integer + [x, y, z]) % 32
                weight = np.where([x, y, z], blend, 1.0 - blend).prod(axis=1)
                out += weight * grid[ix[:, 0], ix[:, 1], ix[:, 2]]
    return out


def default_view_directions() -> list[tuple[float, float, float]]:
    """Six upper-hemisphere orthographic viewing directions for diorama culling."""
    dirs = []
    for az_deg in (-65, -35, 0, 35, 65):
        el_deg = 28
        a, p = math.radians(az_deg), math.radians(el_deg)
        dirs.append((math.sin(a) * math.cos(p), math.sin(p), math.cos(a) * math.cos(p)))
    dirs.append((0.0, 0.96, 0.28))
    return dirs


def bake_hemisphere_ao(
    bvh: BVHTree,
    points: np.ndarray,
    normals: np.ndarray,
    rng: np.random.Generator,
    ray_count: int,
    max_dist: float,
) -> np.ndarray:
    if ray_count <= 0:
        return np.full(len(points), 255, dtype="u1")
    n = len(points)
    tangent = unit(np.cross(normals, np.where(np.abs(normals[:, 1:2]) < 0.9, [0, 1, 0], [1, 0, 0])))
    bitangent = np.cross(normals, tangent)
    angle = rng.uniform(0.0, 2.0 * math.pi, n)
    hits = np.zeros(n, dtype=np.uint16)
    origins = (points + normals * 0.002).tolist()
    for j in range(ray_count):
        r = math.sqrt((j + 0.5) / ray_count)
        phi = angle + j * 2.39996322973
        ray = (
            normals * math.sqrt(max(0.0, 1.0 - r * r))
            + tangent * (r * np.cos(phi))[:, None]
            + bitangent * (r * np.sin(phi))[:, None]
        )
        hits += np.fromiter(
            (bvh.ray_cast(p, d, max_dist)[0] is not None for p, d in zip(origins, ray.tolist())),
            dtype=np.uint16,
            count=n,
        )
    return np.rint(255.0 * (1.0 - 0.82 * (hits / float(ray_count)))).astype("u1")


def main():
    args = parse_args()
    max_points = max(1, min(450_000, args.max_points))

    if args.input:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(Path(args.input).resolve()))

    excluded = {item.strip() for item in args.exclude.split(",") if item.strip()}
    rng = np.random.default_rng(args.seed)

    triangles, normals, texcoords, indices, materials = [], [], [], [], []
    for _obj, mat, xyz, nrm, uv in geometry_parts(excluded):
        if mat not in materials:
            materials.append(mat)
        triangles.append(xyz)
        normals.append(nrm)
        texcoords.append(uv)
        indices.append(np.full(len(xyz), materials.index(mat), "i4"))

    if not triangles:
        raise RuntimeError("No bakeable mesh geometry found in scene.")

    xyz, nrm, uv, mat_indices = map(np.concatenate, (triangles, normals, texcoords, indices))
    area_vec = np.cross(xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0])
    areas = np.linalg.norm(area_vec.astype(float), axis=1) * 0.5

    bvh = BVHTree.FromPolygons(
        xyz.reshape(-1, 3).tolist(),
        np.arange(len(xyz) * 3).reshape(-1, 3).tolist(),
        all_triangles=True,
    )

    visible_dirs = default_view_directions()
    if not args.all_faces:
        front = np.max(area_vec @ np.asarray(visible_dirs).T, axis=1) > 0
        areas = areas * front

    total_area = float(areas.sum())
    if total_area <= 1e-9:
        raise RuntimeError("Total visible surface area is zero. Try --all-faces.")

    sample_count = max(max_points, int(total_area / max(args.spacing, 0.001) ** 2))
    sample_count = min(sample_count, max_points * 4)

    tri = rng.choice(len(xyz), sample_count, p=areas / total_area)
    r = np.sqrt(rng.uniform(size=sample_count))
    v = r * rng.uniform(size=sample_count)
    bary = np.stack((1.0 - r, r - v, v), axis=1)

    points = np.einsum("ij,ijk->ik", bary, xyz[tri])
    normal = unit(np.einsum("ij,ijk->ik", bary, nrm[tri]))

    if not args.all_faces:
        origins = points + unit(area_vec[tri]) * 0.002
        keep = np.fromiter(
            (any(bvh.ray_cast(p, d, 25.0)[0] is None for d in visible_dirs) for p in origins.tolist()),
            dtype=bool,
            count=sample_count,
        )
        selected = np.flatnonzero(keep)
    else:
        selected = np.arange(sample_count)

    if len(selected) > max_points:
        selected = rng.choice(selected, max_points, replace=False)
    if len(selected) == 0:
        raise RuntimeError("Zero samples survived visibility filtering. Try --all-faces.")

    points = points[selected]
    normal = normal[selected]
    tex = np.einsum("ij,ijk->ik", bary[selected], uv[tri[selected]])
    mi = mat_indices[tri[selected]]
    count = len(points)

    print(f"[bake_fnsp] Baking {args.ao_rays}-ray hemisphere AO for {count:,} surface splats...", flush=True)
    ao = bake_hemisphere_ao(bvh, points, normal, rng, args.ao_rays, args.ao_distance)

    rgb = np.empty((count, 3), dtype=float)
    mat_ids = np.empty(count, dtype="u1")
    emission = np.empty(count, dtype="u1")
    palette_entries = []

    for i, mat in enumerate(materials):
        mat_id = min(i, 31)
        base, emit, image = material_info(mat)
        srgb_base = linear_to_srgb(base)
        if i < 32:
            palette_entries.append(
                {"id": mat_id, "name": mat.name if mat else f"material_{mat_id}", "color": rgb_to_hex(srgb_base)}
            )
        mask = mi == i
        if not np.any(mask):
            continue
        color = base
        if image and all(image.size):
            w, h = image.size
            pixels = np.empty(len(image.pixels), "f4")
            image.pixels.foreach_get(pixels)
            coords = np.floor((tex[mask] % 1.0) * [w, h]).astype(int)
            color = base * pixels.reshape(h, w, -1)[coords[:, 1], coords[:, 0], :3]
        rgb[mask] = linear_to_srgb(color)
        mat_ids[mask] = mat_id
        emission[mask] = int(round(255.0 * np.clip(emit, 0.0, 1.0)))

    # Subtle multi-scale surface grain so solid walls keep organic tactile richness
    variation = 0.045 * noise3(points * 4.0, rng) + 0.02 * noise3(points * 12.0, rng)
    rgb = np.clip(rgb * (1.0 + variation)[:, None], 0.0, 1.0)

    lo = points.min(axis=0)
    hi = np.maximum(points.max(axis=0), lo + 1e-4)
    radius_byte = int(round(np.clip(args.radius_mm * 10.0, 10.0, 250.0)))

    records = np.zeros((count, RECORD_STRIDE), dtype="u1")
    records[:, 0:6] = np.rint((points - lo) / (hi - lo) * 65535.0).astype("<u2").view("u1").reshape(-1, 6)
    records[:, 6:9] = np.rint(normal * 127.0).astype("i1").view("u1")
    records[:, 9] = ao
    records[:, 10:13] = np.rint(rgb * 255.0).astype("u1")
    records[:, 13] = emission
    records[:, 14] = mat_ids
    records[:, 15] = rng.integers(max(1, radius_byte - 5), min(255, radius_byte + 6), count, dtype="u1")
    records[:, 16:20] = rng.integers(0, 256, (count, 4), dtype="u1")

    header = {
        "count": count,
        "boundsMin": lo.tolist(),
        "boundsMax": hi.tolist(),
        "recordStride": RECORD_STRIDE,
        "materials": palette_entries or [{"id": 0, "name": "default", "color": "#889990"}],
    }
    raw_header = json.dumps(header, separators=(",", ":")).encode("utf-8")
    raw_header += b" " * (-len(raw_header) % 4)

    out_path = Path(args.output).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(
        struct.pack("<4sII", FNSP_MAGIC, FNSP_VERSION, len(raw_header)) + raw_header + records.tobytes()
    )
    print(f"[bake_fnsp] Wrote {count:,} splats ({out_path.stat().st_size / (1024 * 1024):.2f} MB) -> {out_path}")


if __name__ == "__main__":
    main()

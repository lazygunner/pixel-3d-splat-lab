# Blender FNSP v1 Surface Splat Baker

Standalone Blender 4.x / 5.x script that converts any `.blend` scene or `.glb` / `.gltf` model into a compact **FNSP v1** (20 bytes/splat) surface Gaussian splat cloud with:

- Area-weighted barycentric surface sampling in Y-up Web/XR coordinates
- Optional multi-direction BVH visibility culling (`--all-faces` for full 360° XR props)
- 12-ray stratified hemisphere ambient occlusion (`--ao-rays`)
- Exact analytical normals, material palette IDs (`0..31`), and quantized `uint16` bounds (`< 0.1 mm` precision)

## Usage

Bake an existing `.blend` scene:

```bash
blender --background my_room.blend --python bake_fnsp.py -- \
  --output my_room.splat.bin \
  --max-points 250000 \
  --ao-rays 12
```

Bake a standalone `.glb` for 360° XR viewing:

```bash
blender --background --python bake_fnsp.py -- \
  --input diorama.glb \
  --output diorama.splat.bin \
  --max-points 120000 \
  --all-faces
```

The generated `.splat.bin` file can be dragged directly into the `pixel-3d-splat-lab` browser editor or decoded natively on Android / PICO Spatial SDK via `packages/pico-xr-decoder/FnspSplatDecoder.kt`.

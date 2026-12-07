# pixel-3d-splat-lab

**Interactive 6-Mode 3D Pixel-Art Comparison Studio & Surface Gaussian Splat Editor** — built with Three.js WebGL2, paired with a standalone **Blender FNSP v1 Baker** and a **PICO / Android XR World-Space Kotlin Decoder**.

- **Live Online Demo (Cloudflare)**: [https://splat-lab.darkstring.com](https://splat-lab.darkstring.com)
- **Technical Deep-Dive Article (ZH / EN)**: [darkstring.com/articles/3d-pixel-art-gaussian-splats-vs-pixel-filter](https://darkstring.com/articles/3d-pixel-art-gaussian-splats-vs-pixel-filter) · [docs/pixel-filter-vs-surface-splats.md](docs/pixel-filter-vs-surface-splats.md)
- **Observer's Studio 3DGS Showcase**: [darkstring.com/observer-studio](https://darkstring.com/observer-studio)

![pixel-3d-splat-lab WebGL2 Surface Gaussian Splat Editor](docs/screenshots/01-editor-splat-mrt.png)

---

## Why This Project Exists

After the recent wave of procedural **3D pixel-art Gaussian splats** in Three.js (`@JungleSilicon`, `@eddietree`, `@shanef3d`) and shipping our own cross-platform WebGL2 + PICO Native XR *Observer's Studio*, two questions came up repeatedly:

1. **How is surface Gaussian splat rendering actually different from slapping a 2D pixelation filter onto a 3D scene?**
2. **If AI can also generate low-poly pixel-style Meshes, why bother with surface Gaussian splats—and what are the real performance trade-offs?**

Instead of arguing in theory, **`pixel-3d-splat-lab`** compiles the **exact same editable diorama** into **both** low-poly Meshes and analytical Surface Gaussian Splats, letting you switch live across **6+1 rendering modes** with real-time **FPS, Triangles, Active Splats, Draw Calls, Internal Resolution, and VR/MR Stereo Safety** telemetry.

---

## Live Comparison: All 6+1 Modes in One Editor

| Key | Mode | Geometry | Pipeline | VR/MR Stereo Safe? | Measured (`cavern-shrine`, 1440×840) |
| :-: | :--- | :--- | :--- | :-: | :--- |
| `1` | **01 · UV Mosaic Filter** | Low-Poly Mesh | Full-res render + 2D UV grid sampling | ❌ No | 1,728 tris · 84 draw calls · wasted fill-rate |
| `2` | **02 · Low-Res Nearest** | Low-Poly Mesh | Direct 360p RT + integer Nearest upscale | ❌ No | 1,728 tris · 84 draw calls · crisp true-color |
| `3` | **03 · Palette + Bayer** | Low-Poly Mesh | 360p + global color quantization + 4×4 Bayer | ❌ No | 1,728 tris · 84 draw calls · screen-locked dither |
| `4` | **04 · Pixel-Snapped Ortho + Edge** | Low-Poly Mesh | Snapped ortho + MRT depth silhouette & bevel edge | ❌ No | 1,728 tris · 84 draw calls · **2D gold standard** |
| `5` | **05 · Object-Space Pixel Mesh** | Low-Poly Mesh | Full-res + `NearestFilter` pixel-density textures | ✅ **Yes** | 1,728 tris · zero 2D filter · stereo-locked |
| `6` | **06A · Surface Gaussian (Web MRT)** | **127k Surface Splats** | Opaque tangent discs + semantic MRT ramps + Bayer | ❌ No (2D MRT) | 255k tris · **2 draw calls** · 60 FPS @ 360p |
| `7` | **06B · World-Space Hex Splats (PICO XR)** | **127k Hex Splats** | **Zero 2D filter**: opaque 3D hex discs + `bayerWorld3D` | ✅ **Yes** | 510k tris · **1 draw call** · stereo-native |

### Visual Gallery

| 6-Pass Real-Time Diagnostic Grid (`Beauty / S18 / S28 / S40 / Normals / Clay`) | Mode 06B · World-Space Hex Splats (Zero 2D Filter · PICO XR Route) |
| :---: | :---: |
| ![6-Pass Breakdown](docs/screenshots/02-editor-6pass-breakdown.png) | ![XR Hex Splats](docs/screenshots/03-editor-xr-hex-splats.png) |

| Mode 04 · Pixel-Snapped Ortho + Edge (Low-Poly Mesh) | Built-in Scene 2 · Mini Observer Desk (`Bureau Enamel`) |
| :---: | :---: |
| ![Ortho Edge Mesh](docs/screenshots/04-editor-ortho-edge-mesh.png) | ![Mini Observatory](docs/screenshots/06-editor-mini-observatory.png) |

---

## Shanef3d-Inspired Lightweight Studio Editor Features

- **Scene Graph & Outliner** — Toggle layer visibility, focus camera (`◎`), add procedural dual Mesh+Splat primitives (`+ Add`: Glowing Mushroom, Mossy Rock, Energy Crystal, Lantern Post, Stone Arch, Swaying Grass, Archive Crate, Holo Terminal), and edit transforms (`Orbit / Move / Rotate / Scale`) with Undo/Redo (`Cmd/Ctrl+Z`).
- **Live Camera Keyframe Timeline** — Scrub across 600 frames at 60 FPS, drop or delete camera keyframes (`yaw`, `pitch`, `target`, `distance`), and play smooth interpolated flythroughs (`Space`).
- **Real-Time Inspector** — Switch resolutions (`180p`–`540p`), splat density, dot size, radial softness, dither, outline, sun azimuth/elevation, fog, selective emitter glow, and **click any of the 24 palette swatches to live-edit colors**.
- **Cross-Platform FNSP v1 Export & Import** — Click **`Export .splat.bin`** to save your edited scene directly as a quantized 20-byte/splat `FNSP v1` binary (100% compatible with our PICO Kotlin decoder!), or **drag & drop any `.splat.bin`** file straight onto the viewport.

---

## Repository Structure (Reusable Core Packages)

```text
pixel-3d-splat-lab/
├── src/
│   ├── core/                        # Reusable Three.js / WebGL2 library
│   │   ├── fnsp_codec.js            # FNSP v1 20-byte binary encoder & decoder (Browser + Node)
│   │   ├── sdf_splat_sampler.js     # Procedural SDF/parametric surface splat sampler + normals
│   │   ├── pixel_camera.js          # Pixel-snapped ortho camera + smooth keyframe interpolation
│   │   ├── palettes.js              # 5 curated looks + 32x5 cool-to-warm ramp texture builder
│   │   └── six_mode_renderer.js     # Unified 6+1 mode WebGL2 renderer + 6-pass breakdown
│   ├── scenes/                      # Dual Mesh + Splat primitive factory & built-in dioramas
│   └── editor/                      # Reactive store, undo/redo, timeline & inspector UI
├── packages/
│   ├── blender-fnsp-baker/          # Standalone Blender 4.x/5.x -> FNSP v1 (.splat.bin) baker
│   │   ├── bake_fnsp.py             # Area-weighted sampling + BVH visibility + 12-ray AO
│   │   └── README.md
│   └── pico-xr-decoder/             # Standalone Kotlin JVM / PICO Spatial SDK XR decoder
│       ├── FnspSplatDecoder.kt      # Opaque 6-sided hex discs + 3D world-space 4x4 Bayer
│       ├── WorldSpaceSplatSample.kt # Zero-post-processing OPAQUE Early-Z mounting example
│       └── README.md
├── docs/
│   ├── pixel-filter-vs-surface-splats.md  # Full technical deep-dive (ZH)
│   └── screenshots/
└── tests/                           # Node.js built-in unit tests (codec, sampler, camera)
```

---

## Quick Start

```bash
npm install
npm run dev      # Open http://127.0.0.1:5178
npm test         # Run FNSP codec, SDF sampler, and pixel-camera unit tests
npm run build    # Production bundle into dist/
npm run deploy   # Deploy static studio to Cloudflare Workers / Pages via wrangler
```

### Bake Your Own `.blend` or `.glb` with Blender

```bash
blender --background --python packages/blender-fnsp-baker/bake_fnsp.py -- \
  --input your_scene.glb \
  --output your_scene.splat.bin \
  --max-points 180000 \
  --all-faces
```

Then drag `your_scene.splat.bin` directly into the running browser studio or load it in PICO Spatial SDK using `packages/pico-xr-decoder/FnspSplatDecoder.kt`.

---

## License

MIT © 2026 [DarkString / lazygunner](https://darkstring.com)

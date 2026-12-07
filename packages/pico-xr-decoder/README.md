# PICO / Android XR World-Space FNSP Decoder

Screen-space pixelation filters break down in stereoscopic VR/MR headsets because left/right eye screen grids cannot lock onto the same 3D depth, causing shimmer, binocular conflict, and wasted tiled-GPU bandwidth.

This standalone Kotlin package decodes the same **FNSP v1** (`*.splat.bin`) surface splat cloud used in the Three.js browser studio into **100% opaque hexagonal Gaussian discs** shaded with **3D world-space 4×4 Bayer dithering**:

- **Zero 2D post-processing passes** — reuses the native stereo pipeline directly.
- **Full GPU Early-Z** — `BlendingMode.OPAQUE` with no `alpha discard` and no per-frame depth sorting.
- **Stereo-locked pixels** — `bayerWorld3D(px, py, pz)` anchors ordered dithering to 3D world coordinates so users can lean in, crouch, or walk around the diorama without flicker.

## Files

- `FnspSplatDecoder.kt` — Pure JVM/Kotlin parser + chunked opaque hexagon mesh generator (`Beauty`, `SplatsSparse`, `Normals`, `Clay`).
- `WorldSpaceSplatSample.kt` — Minimal PICO Spatial SDK mounting snippet using `UnlitMaterial` + radial Gaussian dome texture.

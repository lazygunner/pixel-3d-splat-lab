import * as THREE from "three";
import { buildRampTextureData, hexToRgb01 } from "./palettes.js";
import { createPixelCamera } from "./pixel_camera.js";

export const RENDER_MODES = [
  {
    id: "mosaic",
    short: "01 Mosaic",
    label: "01 · UV Mosaic Filter",
    badge: "2D Post-Process",
    xrSafe: false,
    usesSplats: false,
    summary: "High-res Mesh render + 2D UV grid sampling. Wastes fill-rate and shimmers on motion.",
  },
  {
    id: "lowres",
    short: "02 Low-Res",
    label: "02 · Low-Res Nearest",
    badge: "Low-Res RT",
    xrSafe: false,
    usesSplats: false,
    summary: "Renders Mesh directly to low-res buffer (360p) + Nearest upscale. Fast, crisp, true-color.",
  },
  {
    id: "dither",
    short: "03 Bayer",
    label: "03 · Palette + Bayer",
    badge: "2D Dither",
    xrSafe: false,
    usesSplats: false,
    summary: "Low-res Mesh + uniform color quantization + screen-space 4×4 Bayer ordered dithering.",
  },
  {
    id: "ortho-edge",
    short: "04 Ortho+Edge",
    label: "04 · Pixel-Snapped Ortho + Edge",
    badge: "2D Gold Std",
    xrSafe: false,
    usesSplats: false,
    summary: "Pixel-snapped ortho camera + MRT depth/normal silhouette & bevel outlines (t3ssel8r style).",
  },
  {
    id: "texel-mesh",
    short: "05 Texel Mesh",
    label: "05 · Object-Space Pixel Mesh",
    badge: "Zero 2D Filter",
    xrSafe: true,
    usesSplats: false,
    summary: "Full-res stereo-safe Mesh with crisp NearestFilter pixel-density textures. No screen filter.",
  },
  {
    id: "splat-mrt",
    short: "06A Web Splats",
    label: "06A · Surface Gaussian (Web MRT)",
    badge: "3DGS + MRT",
    xrSafe: false,
    usesSplats: true,
    summary: "Opaque tangent-aligned Gaussian splats + semantic MRT ramps + pixel-snapped Bayer & glow.",
  },
  {
    id: "splat-xr",
    short: "06B XR Splats",
    label: "06B · World-Space Hex Splats (PICO XR)",
    badge: "Stereo XR Native",
    xrSafe: true,
    usesSplats: true,
    summary: "Zero 2D filter: opaque 3D hexagonal Gaussian discs + 3D world-space 4×4 Bayer dithering.",
  },
];

export const SPLAT_PASSES = [
  { id: "beauty", label: "Beauty" },
  { id: "splats18", label: "Splats 18" },
  { id: "splats28", label: "Splats 28" },
  { id: "splats40", label: "Splats 40" },
  { id: "normals", label: "Normals" },
  { id: "clay", label: "Clay" },
];

const SURFACE_VERT = /* glsl */ `
  out vec3 vWorld;
  out vec3 vNormal;
  out vec3 vAlbedo;
  out vec2 vUv;
  out vec2 vDisc;
  out float vAo;
  flat out float vId;
  flat out float vEmission;

  uniform float uTime;
  uniform float uWind;

  #ifdef SPLAT
    in vec3 center;
    in vec3 surfNormal;
    in vec3 albedo;
    in float ao;
    in float emission;
    in float radius;
    in float matId;
    in float phase;
    uniform float uRadius;
    uniform float uPixelRadius;
    uniform float uDensityCutoff;
    uniform int uHexShape;
  #else
    uniform vec3 uAlbedo;
    uniform float uId;
    uniform float uEmit;
    uniform float uPhase;
  #endif

  void main() {
    #ifdef SPLAT
      float hash = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);
      if (hash > uDensityCutoff) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }
      vec3 n = normalize(surfNormal);
      vec3 helper = abs(n.y) > 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
      vec3 t = normalize(cross(helper, n));
      vec3 b = cross(n, t);
      vDisc = position.xy;

      vec3 c = center;
      if (phase > 0.05 && uWind > 0.001) {
        float sway = sin(uTime * 1.9 + phase * 3.7 + c.x * 2.1 + c.z * 1.7);
        c.x += sway * 0.018 * phase * uWind;
        c.y += cos(uTime * 1.4 + phase * 2.3) * 0.008 * phase * uWind;
      }
      float grain = min(radius, uPixelRadius) * uRadius;
      vWorld = c + (t * position.x + b * position.y) * grain;
      vNormal = n;
      vAlbedo = albedo;
      vAo = ao;
      vEmission = emission;
      vId = matId;
      vUv = position.xy * 0.5 + 0.5;
    #else
      vec3 pos = position;
      if (uPhase > 0.05 && uWind > 0.001) {
        float sway = sin(uTime * 1.9 + uPhase * 3.7 + pos.y * 2.5);
        pos.x += sway * 0.018 * uPhase * uWind * max(0.0, pos.y);
      }
      vec4 world4 = modelMatrix * vec4(pos, 1.0);
      vWorld = world4.xyz;
      vNormal = normalize(mat3(modelMatrix) * normal);
      vAlbedo = uAlbedo;
      vAo = 0.88;
      vEmission = uEmit;
      vId = uId;
      vUv = uv;
      vDisc = vec2(0.0);
    #endif
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const SHADOW_FRAG = /* glsl */ `
  in vec2 vDisc;
  out vec4 color;
  void main() {
    #ifdef SPLAT
      if (dot(vDisc, vDisc) > 1.0) discard;
    #endif
    color = vec4(1.0);
  }
`;

const SURFACE_FRAG = /* glsl */ `
  in vec3 vWorld;
  in vec3 vNormal;
  in vec3 vAlbedo;
  in vec2 vUv;
  in vec2 vDisc;
  in float vAo;
  flat in float vId;
  flat in float vEmission;

  uniform sampler2D uShadowMap;
  uniform mat4 uLightMatrix;
  uniform vec3 uSunDir;
  uniform float uAmbient;
  uniform float uSkylight;
  uniform vec3 uPointPos[4];
  uniform vec3 uPointColor[4];
  uniform float uPointPower[4];
  uniform int uPass;
  uniform float uSoftness;
  uniform float uWorldBayer;
  uniform float uFogDensity;
  uniform vec3 uFogColor;
  uniform float uExposure;
  uniform float uContrast;
  uniform float uSaturation;
  uniform int uDirectOutput;
  #ifdef TEXEL_MAP
    uniform sampler2D uMap;
  #endif

  layout(location = 0) out vec4 outColor;
  layout(location = 1) out vec4 outNormalDepth;

  const float BAYER[16] = float[16](
    0.0, 8.0, 2.0, 10.0,
    12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0,
    15.0, 7.0, 13.0, 5.0
  );

  float bayer3D(vec3 p) {
    ivec3 g = ivec3(floor(p * 30.0));
    int bx = (g.x + g.z) & 3;
    int by = (g.y + (g.z >> 1)) & 3;
    return (BAYER[bx + by * 4] + 0.5) / 16.0 - 0.5;
  }

  float shadowAt(vec3 n) {
    vec4 clip = uLightMatrix * vec4(vWorld + n * 0.015, 1.0);
    vec3 coord = clip.xyz / clip.w * 0.5 + 0.5;
    if (coord.x < 0.0 || coord.x > 1.0 || coord.y < 0.0 || coord.y > 1.0 || coord.z > 1.0) return 1.0;
    float vis = 0.0;
    for (int x = -1; x <= 1; x++) {
      for (int y = -1; y <= 1; y++) {
        float z = texture(uShadowMap, coord.xy + vec2(float(x), float(y)) / 1024.0).r;
        vis += step(coord.z - 0.0018, z);
      }
    }
    return vis / 9.0;
  }

  vec3 grade(vec3 c) {
    c *= pow(2.0, uExposure);
    c = (c - 0.5) * uContrast + 0.5;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, uSaturation);
    return clamp(c, 0.0, 1.0);
  }

  void main() {
    #ifdef SPLAT
      float r2 = dot(vDisc, vDisc);
      #ifndef HEX_SOLID
        if (r2 > 1.0) discard;
      #endif
    #endif

    vec3 n = normalize(vNormal);
    if (!gl_FrontFacing) n = -n;

    vec3 baseColor = vAlbedo;
    #ifdef TEXEL_MAP
      baseColor *= texture(uMap, vUv).rgb;
    #endif

    float sun = max(dot(n, uSunDir), 0.0) * shadowAt(n);
    vec3 skyFill = mix(vec3(0.32, 0.36, 0.44), vec3(0.68, 0.76, 0.84), n.y * 0.5 + 0.5);
    vec3 light = vec3(uAmbient) + skyFill * uSkylight + vec3(0.92, 0.80, 0.64) * sun;

    for (int i = 0; i < 4; i++) {
      vec3 d = uPointPos[i] - vWorld;
      float dist2 = max(dot(d, d), 0.002);
      float facing = max(dot(n, d * inversesqrt(dist2)), 0.14);
      light += uPointColor[i] * uPointPower[i] * facing / (1.0 + dist2 * 2.8);
    }
    light *= mix(0.46, 1.0, vAo);

    vec3 shaded = baseColor * light;
    shaded = mix(shaded, baseColor * 1.22, vEmission);

    // Subtle radial dome softness on splats (simulates Gaussian luminance profile without alpha sorting)
    #ifdef SPLAT
      float dome = mix(1.0, 0.78 + 0.22 * exp(-2.4 * min(r2, 1.0)), clamp(uSoftness, 0.0, 1.0));
      shaded *= dome;
    #endif

    // Mode 6B (PICO XR World-Space Bayer): quantize in 3D world coordinates with zero 2D post filter!
    if (uWorldBayer > 0.5) {
      float lum = dot(light, vec3(0.2126, 0.7152, 0.0722));
      float b = bayer3D(vWorld);
      float band = clamp(floor((lum - 0.38) * 4.2 + 0.5 + b * 0.55), 0.0, 4.0);
      float gain = 0.48 + band * 0.21;
      vec3 quant = baseColor * (light / max(lum, 0.14)) * gain;
      shaded = mix(quant, baseColor * 1.2, vEmission);
      #ifdef SPLAT
        shaded *= (0.80 + 0.20 * exp(-2.2 * min(r2, 1.0)));
      #endif
    }

    vec3 vn = normalize(mat3(viewMatrix) * n);
    float viewDepth = clamp(-(viewMatrix * vec4(vWorld, 1.0)).z / 30.0, 0.0, 0.99999);
    vec2 oct = vn.xy / max(abs(vn.x) + abs(vn.y) + abs(vn.z), 0.0001);
    if (vn.z < 0.0) oct = (1.0 - abs(oct.yx)) * sign(oct.xy);
    outNormalDepth = vec4(oct * 0.5 + 0.5, floor(viewDepth * 255.0) / 255.0, fract(viewDepth * 255.0));

    if (uFogDensity > 0.001 && uPass < 4) {
      float dist = length(cameraPosition - vWorld);
      float fogF = 1.0 - exp(-pow(max(0.0, dist - 4.0) * uFogDensity * 0.16, 2.0));
      shaded = mix(shaded, uFogColor, clamp(fogF, 0.0, 0.85));
    }

    if (uPass == 4) {
      shaded = vn * 0.5 + 0.5;
    } else if (uPass == 5) {
      float clayLum = dot(light, vec3(0.2126, 0.7152, 0.0722));
      shaded = vec3(0.80, 0.79, 0.75) * clayLum;
    } else if (uDirectOutput == 1) {
      shaded = grade(shaded);
    }

    float tag = 1.0 + vId + step(0.25, vEmission) * 64.0;
    outColor = vec4(clamp(shaded, 0.0, 1.5), uDirectOutput == 1 ? 1.0 : tag / 255.0);
  }
`;

const POST_VERT = /* glsl */ `
  out vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const POST_FRAG = /* glsl */ `
  in vec2 vUv;
  out vec4 color;

  uniform sampler2D uColor;
  uniform sampler2D uNormalDepth;
  uniform sampler2D uRamp;
  uniform vec2 uSize;
  uniform vec2 uOffset;
  uniform vec2 uCoverage;
  uniform vec2 uMosaicGrid;
  uniform vec3 uBgTop;
  uniform vec3 uBgBottom;
  uniform float uDither;
  uniform float uOutline;
  uniform float uGlow;
  uniform float uExposure;
  uniform float uContrast;
  uniform float uSaturation;
  uniform int uPostMode; // 0=mosaic, 1=lowres, 2=bayer-global, 3=ortho-edge, 4=splat-mrt
  uniform int uPass;

  const float BAYER[16] = float[16](
    0.0, 8.0, 2.0, 10.0,
    12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0,
    15.0, 7.0, 13.0, 5.0
  );

  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  float decodeDepth(vec4 nd) { return nd.z + nd.w / 255.0; }
  vec3 ramp(float id, float row) { return texelFetch(uRamp, ivec2(int(id), int(row)), 0).rgb; }

  vec3 grade(vec3 c) {
    c *= pow(2.0, uExposure);
    c = (c - 0.5) * uContrast + 0.5;
    float l = luma(c);
    c = mix(vec3(l), c, uSaturation);
    return clamp(c, 0.0, 1.0);
  }

  void main() {
    vec3 bg = mix(uBgTop, uBgBottom, clamp(vUv.y * 0.85 + 0.1, 0.0, 1.0));

    // Mode 01: Classic 2D UV Mosaic Filter over full-res buffer
    if (uPostMode == 0) {
      vec2 cellUv = (floor(vUv * uMosaicGrid) + 0.5) / uMosaicGrid;
      vec4 s = texture(uColor, clamp(cellUv, 0.0, 1.0));
      if (s.a * 255.0 < 0.5) {
        color = vec4(bg, 1.0);
        return;
      }
      color = vec4(grade(s.rgb), 1.0);
      return;
    }

    vec2 uv = (vUv - 0.5) * uCoverage + 0.5 + uOffset / max(uSize, vec2(1.0));
    ivec2 p = clamp(ivec2(uv * uSize), ivec2(0), ivec2(uSize) - 1);
    vec4 s = texelFetch(uColor, p, 0);
    float tag = round(s.a * 255.0);

    if (tag < 0.5) {
      // Soft emitter halo spilling onto dark background
      vec3 bgGlow = vec3(0.0);
      if (uGlow > 0.01 && uPostMode >= 3 && uPass == 0) {
        for (int x = -2; x <= 2; x++) {
          for (int y = -2; y <= 2; y++) {
            ivec2 q = clamp(p + ivec2(x, y), ivec2(0), ivec2(uSize) - 1);
            vec4 nb = texelFetch(uColor, q, 0);
            if (nb.a * 255.0 > 64.0) bgGlow += nb.rgb / (1.0 + float(x * x + y * y));
          }
        }
      }
      color = vec4(clamp(bg + bgGlow * uGlow * 0.28, 0.0, 1.0), 1.0);
      return;
    }

    if (uPass == 4 || uPass == 5) {
      color = vec4(clamp(s.rgb, 0.0, 1.0), 1.0);
      return;
    }

    // Mode 02: Pure Low-Res Nearest Upscale (true color)
    if (uPostMode == 1) {
      color = vec4(grade(s.rgb), 1.0);
      return;
    }

    float b = (BAYER[(p.x & 3) + (p.y & 3) * 4] + 0.5) / 16.0 - 0.5;
    float id = mod(tag - 1.0, 32.0);
    bool emit = tag > 64.0;

    // Mode 03: Uniform Global Color Quantization + 4x4 Bayer Dithering
    if (uPostMode == 2) {
      float levels = 6.0;
      vec3 q = floor(clamp(s.rgb, 0.0, 1.0) * levels + 0.5 + b * (0.65 + uDither)) / levels;
      color = vec4(grade(q), 1.0);
      return;
    }

    // Mode 04 (Pixel-Snapped Ortho + Edge) & Mode 06A (Surface Gaussian Semantic MRT)
    vec3 base = ramp(id, 2.0);
    float lum = luma(s.rgb);
    float gain = lum / max(luma(base), 0.03);
    float row = clamp(floor((gain - 0.44) * 4.4 + 0.5 + b * (0.25 + uDither * 1.4)), 0.0, 4.0);
    vec3 shade = ramp(id, row);
    vec3 corrected = shade * clamp(s.rgb / max(base * max(gain, 0.02), vec3(0.02)), 0.68, 1.45);
    vec3 result = mix(s.rgb, corrected, 0.78);
    if (emit) result = mix(s.rgb, floor(s.rgb * 18.0 + 0.5) / 18.0, 0.35);

    vec4 nd = texelFetch(uNormalDepth, p, 0);
    float d0 = decodeDepth(nd);
    float depthEdge = 0.0;
    float normalEdge = 0.0;
    vec3 glow = vec3(0.0);

    for (int x = -1; x <= 1; x++) {
      for (int y = -1; y <= 1; y++) {
        ivec2 q = clamp(p + ivec2(x, y), ivec2(0), ivec2(uSize) - 1);
        vec4 nbColor = texelFetch(uColor, q, 0);
        if (nbColor.a * 255.0 > 64.0) glow += nbColor.rgb;
        if (abs(x) + abs(y) == 1) {
          vec4 other = texelFetch(uNormalDepth, q, 0);
          float dz = (decodeDepth(other) - d0) * 30.0;
          float dn = length(other.xy - nd.xy);
          depthEdge = max(depthEdge, smoothstep(0.055, 0.14, dz));
          normalEdge = max(normalEdge, smoothstep(0.20, 0.46, dn));
        }
      }
    }

    if (!emit && uPass == 0 && uOutline > 0.005) {
      // Mode 04 emphasizes classic bevel highlight + silhouette outline; Mode 06A uses crisp material ink shadow
      if (uPostMode == 3) {
        result = mix(result, ramp(id, 4.0), uOutline * normalEdge * 0.36);
        result = mix(result, ramp(id, 0.0), uOutline * depthEdge * 0.85);
      } else {
        float edge = max(depthEdge, normalEdge * 0.72);
        result = mix(result, ramp(id, 0.0), uOutline * edge * 0.82);
      }
    }

    result += glow * (uGlow / 9.0) * (emit ? 0.35 : 0.7);
    color = vec4(grade(result), 1.0);
  }
`;

function createDiscGeometry(hexagonal = false) {
  if (!hexagonal) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    return g;
  }
  const verts = [];
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3;
    verts.push(Math.cos(a), Math.sin(a), 0);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5]);
  return g;
}

function attachSplatAttributes(geometry, splats) {
  geometry.setAttribute("center", new THREE.InstancedBufferAttribute(splats.positions, 3));
  geometry.setAttribute("surfNormal", new THREE.InstancedBufferAttribute(splats.normals, 3));
  geometry.setAttribute("albedo", new THREE.InstancedBufferAttribute(splats.colors, 3, true));
  geometry.setAttribute("ao", new THREE.InstancedBufferAttribute(splats.ao, 1, true));
  geometry.setAttribute("emission", new THREE.InstancedBufferAttribute(splats.emissive, 1, true));
  geometry.setAttribute("radius", new THREE.InstancedBufferAttribute(splats.radii, 1));
  geometry.setAttribute("matId", new THREE.InstancedBufferAttribute(splats.materialIds, 1));
  const phases = splats.phases || new Float32Array(splats.header.count);
  geometry.setAttribute("phase", new THREE.InstancedBufferAttribute(phases, 1));
  geometry.instanceCount = splats.header.count;
}

function createTarget(w, h, options = {}) {
  return new THREE.WebGLRenderTarget(w, h, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
    ...options,
  });
}

export function createSixModeRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(1);
  renderer.autoClear = false;
  renderer.info.autoReset = false;
  renderer.setClearColor(0x000000, 0);

  const cameraRig = createPixelCamera();
  const lightCamera = new THREE.OrthographicCamera(-5.2, 5.2, 5.2, -5.2, 0.2, 24);
  const shadowTarget = createTarget(1024, 1024, {
    depthTexture: new THREE.DepthTexture(1024, 1024, THREE.UnsignedIntType),
  });
  const gBuffer = createTarget(640, 360, { count: 2 });

  const pointPos = Array.from({ length: 4 }, () => new THREE.Vector3(0, 1, 0));
  const pointColor = Array.from({ length: 4 }, () => new THREE.Vector3(1, 0.8, 0.5));
  const pointPower = new Float32Array(4);

  const sharedUniforms = {
    uTime: { value: 0 },
    uWind: { value: 1 },
    uShadowMap: { value: shadowTarget.depthTexture },
    uLightMatrix: { value: new THREE.Matrix4() },
    uSunDir: { value: new THREE.Vector3(-0.55, 0.78, 0.30).normalize() },
    uAmbient: { value: 0.24 },
    uSkylight: { value: 0.42 },
    uPointPos: { value: pointPos },
    uPointColor: { value: pointColor },
    uPointPower: { value: pointPower },
    uPass: { value: 0 },
    uRadius: { value: 1.0 },
    uPixelRadius: { value: 0.03 },
    uDensityCutoff: { value: 1.0 },
    uSoftness: { value: 0.25 },
    uWorldBayer: { value: 0.0 },
    uFogDensity: { value: 0.25 },
    uFogColor: { value: new THREE.Vector3(0.05, 0.1, 0.15) },
    uExposure: { value: 0.0 },
    uContrast: { value: 1.05 },
    uSaturation: { value: 1.05 },
    uDirectOutput: { value: 0 },
  };

  const makeShader = (vert, frag, uniforms, defines = {}) =>
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vert,
      fragmentShader: frag,
      uniforms,
      defines,
      side: THREE.DoubleSide,
    });

  const splatQuadMat = makeShader(SURFACE_VERT, SURFACE_FRAG, sharedUniforms, { SPLAT: 1 });
  const splatHexMat = makeShader(SURFACE_VERT, SURFACE_FRAG, sharedUniforms, { SPLAT: 1, HEX_SOLID: 1 });
  const splatShadowMat = makeShader(SURFACE_VERT, SHADOW_FRAG, sharedUniforms, { SPLAT: 1 });
  const meshShadowMat = makeShader(SURFACE_VERT, SHADOW_FRAG, sharedUniforms);

  const rampTex = new THREE.DataTexture(new Uint8Array(32 * 8 * 4), 32, 8);
  rampTex.minFilter = rampTex.magFilter = THREE.NearestFilter;
  rampTex.needsUpdate = true;

  const postUniforms = {
    uColor: { value: gBuffer.textures[0] },
    uNormalDepth: { value: gBuffer.textures[1] },
    uRamp: { value: rampTex },
    uSize: { value: new THREE.Vector2(640, 360) },
    uOffset: { value: cameraRig.remainder },
    uCoverage: { value: new THREE.Vector2(1, 1) },
    uMosaicGrid: { value: new THREE.Vector2(160, 90) },
    uBgTop: { value: new THREE.Vector3(0.04, 0.07, 0.1) },
    uBgBottom: { value: new THREE.Vector3(0.08, 0.13, 0.19) },
    uDither: { value: 0.35 },
    uOutline: { value: 0.55 },
    uGlow: { value: 0.28 },
    uExposure: { value: 0.0 },
    uContrast: { value: 1.05 },
    uSaturation: { value: 1.05 },
    uPostMode: { value: 4 },
    uPass: { value: 0 },
  };

  const postScene = new THREE.Scene();
  const postCamera = new THREE.Camera();
  const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), makeShader(POST_VERT, POST_FRAG, postUniforms));
  postQuad.material.depthTest = false;
  postQuad.material.depthWrite = false;
  postScene.add(postQuad);

  const meshScene = new THREE.Scene();
  const splatScene = new THREE.Scene();
  const hexScene = new THREE.Scene();

  let splatMesh = null;
  let hexMesh = null;
  let activeMeshEntries = [];
  let activeSplatCount = 0;
  let activeMeshTriangles = 0;
  let shadowDirty = true;

  const viewportSize = new THREE.Vector2(1280, 720);

  let clearColorHex = "#0a111a";

  function setPalette(swatches, bgTopHex, bgBottomHex, fogHex) {
    rampTex.image.data.set(buildRampTextureData(swatches));
    rampTex.needsUpdate = true;
    clearColorHex = bgTopHex || "#0a111a";
    const t = hexToRgb01(clearColorHex);
    const b = hexToRgb01(bgBottomHex || "#142230");
    const f = hexToRgb01(fogHex || "#0e1a26");
    postUniforms.uBgTop.value.set(t[0], t[1], t[2]);
    postUniforms.uBgBottom.value.set(b[0], b[1], b[2]);
    sharedUniforms.uFogColor.value.set(f[0], f[1], f[2]);
  }

  function setSceneData({ meshGroup, splats, lights = [] }) {
    // Dispose previous meshes & splats
    for (const entry of activeMeshEntries) {
      entry.surfaceMat.dispose();
      entry.texelMat.dispose();
    }
    activeMeshEntries = [];
    while (meshScene.children.length) meshScene.remove(meshScene.children[0]);
    if (splatMesh) {
      splatScene.remove(splatMesh);
      splatMesh.geometry.dispose();
      splatMesh = null;
    }
    if (hexMesh) {
      hexScene.remove(hexMesh);
      hexMesh.geometry.dispose();
      hexMesh = null;
    }

    activeMeshTriangles = 0;
    if (meshGroup) {
      meshGroup.traverse((obj) => {
        if (!obj.isMesh) return;
        const idx = obj.geometry.index;
        activeMeshTriangles += idx ? idx.count / 3 : obj.geometry.attributes.position.count / 3;
        const baseRgb = obj.userData.colorRgb || [0.6, 0.6, 0.6];
        const uMat = {
          ...sharedUniforms,
          uAlbedo: { value: new THREE.Vector3(baseRgb[0], baseRgb[1], baseRgb[2]) },
          uId: { value: obj.userData.matId ?? 0 },
          uEmit: { value: obj.userData.emissive ?? 0 },
          uPhase: { value: obj.userData.phase ?? 0 },
        };
        const surfaceMat = makeShader(SURFACE_VERT, SURFACE_FRAG, uMat);
        const texelMat = obj.userData.pixelTexture
          ? makeShader(
              SURFACE_VERT,
              SURFACE_FRAG,
              { ...uMat, uMap: { value: obj.userData.pixelTexture } },
              { TEXEL_MAP: 1 },
            )
          : surfaceMat;
        obj.material = surfaceMat;
        activeMeshEntries.push({ obj, surfaceMat, texelMat });
      });
      meshScene.add(meshGroup);
    }

    activeSplatCount = splats?.header?.count || 0;
    if (splats && activeSplatCount > 0) {
      const quadGeo = createDiscGeometry(false);
      attachSplatAttributes(quadGeo, splats);
      splatMesh = new THREE.Mesh(quadGeo, splatQuadMat);
      splatMesh.frustumCulled = false;
      splatScene.add(splatMesh);

      const hexGeo = createDiscGeometry(true);
      attachSplatAttributes(hexGeo, splats);
      hexMesh = new THREE.Mesh(hexGeo, splatHexMat);
      hexMesh.frustumCulled = false;
      hexScene.add(hexMesh);
    }

    pointPower.fill(0);
    lights.slice(0, 4).forEach((l, i) => {
      pointPos[i].set(l.position[0], l.position[1], l.position[2]);
      const c = hexToRgb01(l.color);
      pointColor[i].set(c[0], c[1], c[2]);
      pointPower[i] = l.power ?? 1.2;
    });

    shadowDirty = true;
  }

  let lastSunKey = "";

  function renderShadow(sunAngle, sunHeight, useSplats) {
    const key = `${sunAngle.toFixed(1)}/${sunHeight.toFixed(1)}/${useSplats ? 1 : 0}`;
    if (!shadowDirty && key === lastSunKey) return;
    lastSunKey = key;
    shadowDirty = false;

    const az = THREE.MathUtils.degToRad(sunAngle);
    const el = THREE.MathUtils.degToRad(sunHeight);
    sharedUniforms.uSunDir.value
      .set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el))
      .normalize();

    lightCamera.position.set(0, 0.8, 0).addScaledVector(sharedUniforms.uSunDir.value, 10.5);
    lightCamera.lookAt(0, 0.8, 0);
    lightCamera.updateMatrixWorld();
    sharedUniforms.uLightMatrix.value.multiplyMatrices(lightCamera.projectionMatrix, lightCamera.matrixWorldInverse);

    renderer.setRenderTarget(shadowTarget);
    renderer.setViewport(0, 0, 1024, 1024);
    renderer.clear();

    if (useSplats && splatMesh) {
      const prevRad = sharedUniforms.uRadius.value;
      const prevPx = sharedUniforms.uPixelRadius.value;
      sharedUniforms.uRadius.value = 1.25;
      sharedUniforms.uPixelRadius.value = 1.0;
      splatMesh.material = splatShadowMat;
      renderer.render(splatScene, lightCamera);
      splatMesh.material = splatQuadMat;
      sharedUniforms.uRadius.value = prevRad;
      sharedUniforms.uPixelRadius.value = prevPx;
    } else {
      for (const e of activeMeshEntries) e.obj.material = meshShadowMat;
      renderer.render(meshScene, lightCamera);
      for (const e of activeMeshEntries) e.obj.material = e.surfaceMat;
    }
  }

  function resize(width, height) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewportSize.set(Math.max(1, Math.floor(width * dpr)), Math.max(1, Math.floor(height * dpr)));
    renderer.setSize(viewportSize.x, viewportSize.y, false);
  }

  function render(state) {
    const {
      mode,
      pass,
      breakdown,
      resolutionHeight,
      splatDensity,
      dotSize,
      softness,
      dither,
      outline,
      sunAngle,
      sunHeight,
      ambient,
      skylight,
      fogDensity,
      glow,
      exposure,
      contrast,
      saturation,
      time,
      wind,
      camera,
    } = state;

    const useSplats = mode === "splat-mrt" || mode === "splat-xr";
    const isDirect = mode === "texel-mesh" || mode === "splat-xr";

    sharedUniforms.uTime.value = time;
    sharedUniforms.uWind.value = wind ? 1 : 0;
    sharedUniforms.uAmbient.value = ambient;
    sharedUniforms.uSkylight.value = skylight;
    sharedUniforms.uSoftness.value = softness;
    sharedUniforms.uFogDensity.value = fogDensity;
    sharedUniforms.uExposure.value = exposure;
    sharedUniforms.uContrast.value = contrast;
    sharedUniforms.uSaturation.value = saturation;
    sharedUniforms.uDensityCutoff.value = splatDensity;
    sharedUniforms.uWorldBayer.value = mode === "splat-xr" ? 1.0 : 0.0;
    sharedUniforms.uDirectOutput.value = isDirect ? 1 : 0;

    postUniforms.uDither.value = dither;
    postUniforms.uOutline.value = outline;
    postUniforms.uGlow.value = glow;
    postUniforms.uExposure.value = exposure;
    postUniforms.uContrast.value = contrast;
    postUniforms.uSaturation.value = saturation;

    renderShadow(sunAngle, sunHeight, useSplats);

    renderer.info.reset();
    renderer.setScissorTest(false);

    // Direct 3D stereo-safe modes (Mode 05 Texel Mesh & Mode 06B World-Space Hex Splats): ZERO 2D post filter!
    if (isDirect && !breakdown) {
      const { camera: activeCam } = cameraRig.update({
        ...camera,
        width: viewportSize.x,
        height: viewportSize.y,
        snapPixels: false,
        usePerspective: true,
      });

      renderer.setRenderTarget(null);
      renderer.setViewport(0, 0, viewportSize.x, viewportSize.y);
      renderer.setClearColor(new THREE.Color(clearColorHex), 1);
      renderer.clear(true, true, false);
      renderer.setClearColor(0x000000, 0);

      sharedUniforms.uPass.value = pass === "normals" ? 4 : pass === "clay" ? 5 : 0;
      if (mode === "texel-mesh") {
        for (const e of activeMeshEntries) e.obj.material = e.texelMat;
        renderer.render(meshScene, activeCam);
        for (const e of activeMeshEntries) e.obj.material = e.surfaceMat;
      } else if (hexMesh) {
        sharedUniforms.uPixelRadius.value = 1.0;
        const passScale = pass === "splats18" ? 0.55 : pass === "splats28" ? 0.9 : 1.55;
        sharedUniforms.uRadius.value = dotSize * passScale;
        renderer.render(hexScene, activeCam);
      }

      return {
        internalWidth: viewportSize.x,
        internalHeight: viewportSize.y,
        renderScale: 1,
        drawCalls: renderer.info.render.calls,
        triangles: mode === "splat-xr" ? Math.round(activeSplatCount * splatDensity) * 4 : activeMeshTriangles,
        activeSplats: mode === "splat-xr" ? Math.round(activeSplatCount * splatDensity) : 0,
      };
    }

    // Offscreen + Post-Process pipeline (Modes 01, 02, 03, 04, 06A + 6-pass breakdown)
    const showBreakdown = breakdown && useSplats;
    const cols = showBreakdown ? 3 : 1;
    const rows = showBreakdown ? 2 : 1;
    const outW = Math.floor(viewportSize.x / cols);
    const outH = Math.floor(viewportSize.y / rows);

    let w, h, scale;
    if (mode === "mosaic") {
      // Mode 01 renders full-res Mesh then pixelates in 2D UV shader (shows wasted fill-rate!)
      w = outW;
      h = outH;
      scale = Math.max(1, Math.round(outH / resolutionHeight));
      postUniforms.uMosaicGrid.value.set(Math.max(16, Math.round(outW / scale)), Math.max(16, Math.round(outH / scale)));
    } else {
      const targetH = showBreakdown ? Math.max(120, Math.round(resolutionHeight * 0.55)) : resolutionHeight;
      scale = Math.max(1, Math.round(outH / targetH));
      w = Math.max(1, Math.ceil(outW / scale));
      h = Math.max(1, Math.ceil(outH / scale));
    }

    if (gBuffer.width !== w || gBuffer.height !== h) gBuffer.setSize(w, h);
    postUniforms.uSize.value.set(w, h);
    postUniforms.uCoverage.value.set(mode === "mosaic" ? 1 : outW / (w * scale), mode === "mosaic" ? 1 : outH / (h * scale));

    const snapPixels = mode === "ortho-edge" || mode === "splat-mrt";
    const usePerspective = mode === "mosaic" || mode === "lowres";
    const { camera: activeCam, pixelWorldSize } = cameraRig.update({
      ...camera,
      width: w,
      height: h,
      snapPixels,
      usePerspective,
    });

    const postModeMap = { mosaic: 0, lowres: 1, dither: 2, "ortho-edge": 3, "splat-mrt": 4, "splat-xr": 4 };
    postUniforms.uPostMode.value = postModeMap[mode] ?? 4;

    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, viewportSize.x, viewportSize.y);
    renderer.clear();

    const passCodes = showBreakdown ? [0, 1, 2, 3, 4, 5] : [Math.max(0, SPLAT_PASSES.findIndex((p) => p.id === pass))];
    const radiusTable = [1.35, 0.45, 0.8, 1.35, 1.35, 1.35];
    const densityTable = [1.0, 0.35, 0.65, 1.0, 1.0, 1.0];

    for (const [idx, code] of passCodes.entries()) {
      sharedUniforms.uPass.value = code;
      postUniforms.uPass.value = code;

      renderer.setRenderTarget(gBuffer);
      renderer.setViewport(0, 0, w, h);
      renderer.clear();

      if (useSplats && splatMesh) {
        const isDiag = code >= 1 && code <= 3;
        sharedUniforms.uPixelRadius.value = isDiag ? 1.0 : pixelWorldSize * 2.0;
        sharedUniforms.uRadius.value = dotSize * radiusTable[code];
        sharedUniforms.uDensityCutoff.value = splatDensity * densityTable[code];
        renderer.render(splatScene, activeCam);
      } else {
        for (const e of activeMeshEntries) e.obj.material = e.surfaceMat;
        renderer.render(meshScene, activeCam);
      }

      renderer.setRenderTarget(null);
      renderer.setViewport(
        (idx % cols) * outW,
        (rows - 1 - Math.floor(idx / cols)) * outH,
        outW,
        outH,
      );
      renderer.render(postScene, postCamera);
    }

    const effectiveSplats = useSplats ? Math.round(activeSplatCount * splatDensity) : 0;
    return {
      internalWidth: w,
      internalHeight: h,
      renderScale: scale,
      drawCalls: renderer.info.render.calls,
      triangles: useSplats ? effectiveSplats * 2 : activeMeshTriangles,
      activeSplats: effectiveSplats,
    };
  }

  function dispose() {
    for (const e of activeMeshEntries) {
      e.surfaceMat.dispose();
      e.texelMat.dispose();
    }
    splatQuadMat.dispose();
    splatHexMat.dispose();
    splatShadowMat.dispose();
    meshShadowMat.dispose();
    rampTex.dispose();
    shadowTarget.dispose();
    gBuffer.dispose();
    postQuad.geometry.dispose();
    postQuad.material.dispose();
    renderer.dispose();
  }

  return { renderer, setPalette, setSceneData, resize, render, dispose };
}

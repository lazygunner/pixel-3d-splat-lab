import { hexToRgb255 } from "./palettes.js";

/**
 * Deterministic PRNG (Mulberry32) for reproducible procedural SDF & surface sampling.
 */
export function createRng(seed = 2313) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Lightweight 3D smooth value noise for organic rocks, moss mounds, and subtle paint wear.
 */
export function valueNoise3D(x, y, z) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const hash = (a, b, c) => {
    let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };

  const lerp = (a, b, t) => a + (b - a) * t;
  const c000 = hash(ix, iy, iz);
  const c100 = hash(ix + 1, iy, iz);
  const c010 = hash(ix, iy + 1, iz);
  const c110 = hash(ix + 1, iy + 1, iz);
  const c001 = hash(ix, iy, iz + 1);
  const c101 = hash(ix + 1, iy, iz + 1);
  const c011 = hash(ix, iy + 1, iz + 1);
  const c111 = hash(ix + 1, iy + 1, iz + 1);

  return lerp(
    lerp(lerp(c000, c100, ux), lerp(c010, c110, ux), uy),
    lerp(lerp(c001, c101, ux), lerp(c011, c111, ux), uy),
    uz,
  );
}

function normalize3(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function applyTransform(x, y, z, nx, ny, nz, transform) {
  const [sx, sy, sz] = transform.scale || [1, 1, 1];
  const [rx, ry, rz] = transform.rotation || [0, 0, 0];
  const [px, py, pz] = transform.position || [0, 0, 0];

  let vx = x * sx, vy = y * sy, vz = z * sz;
  let rnx = nx / Math.max(1e-4, sx), rny = ny / Math.max(1e-4, sy), rnz = nz / Math.max(1e-4, sz);

  const rot = (ax, ay, az) => {
    let tx = ax, ty = ay, tz = az;
    if (rx) {
      const c = Math.cos(rx), s = Math.sin(rx);
      [ty, tz] = [ty * c - tz * s, ty * s + tz * c];
    }
    if (ry) {
      const c = Math.cos(ry), s = Math.sin(ry);
      [tx, tz] = [tx * c + tz * s, -tx * s + tz * c];
    }
    if (rz) {
      const c = Math.cos(rz), s = Math.sin(rz);
      [tx, ty] = [tx * c - ty * s, tx * s + ty * c];
    }
    return [tx, ty, tz];
  };

  [vx, vy, vz] = rot(vx, vy, vz);
  [rnx, rny, rnz] = normalize3(...rot(rnx, rny, rnz));
  return { p: [vx + px, vy + py, vz + pz], n: [rnx, rny, rnz] };
}

/**
 * Dynamic collector that gathers surface Gaussian splats from procedural primitives.
 */
export class SplatCollector {
  constructor(seed = 2313, paletteSwatches = []) {
    this.rng = createRng(seed);
    this.swatches = paletteSwatches;
    this.positions = [];
    this.normals = [];
    this.colors = [];
    this.ao = [];
    this.emissive = [];
    this.materialIds = [];
    this.radii = [];
    this.phases = [];
  }

  get count() {
    return this.ao.length;
  }

  push(p, n, { matId = 0, hex, ao = 0.9, emissive = 0, radius = 0.022, phase = 0, jitterColor = 0.05 } = {}) {
    const baseHex = hex || this.swatches[matId % Math.max(1, this.swatches.length)] || "#7a8c84";
    const [r, g, b] = hexToRgb255(baseHex);
    const grain = 1 + (this.rng() - 0.5) * 2 * jitterColor;
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.colors.push(
      Math.max(0, Math.min(255, Math.round(r * grain))),
      Math.max(0, Math.min(255, Math.round(g * grain))),
      Math.max(0, Math.min(255, Math.round(b * grain))),
    );
    this.ao.push(Math.max(0, Math.min(255, Math.round(ao * 255))));
    this.emissive.push(Math.max(0, Math.min(255, Math.round(emissive * 255))));
    this.materialIds.push(matId & 31);
    this.radii.push(radius);
    this.phases.push(phase);
  }

  sampleBox(size, transform, opts) {
    const [w, h, d] = size;
    const density = opts.density ?? 1;
    const area = 2 * (w * h + w * d + h * d);
    const nSamples = Math.max(40, Math.round(area * 1200 * density));
    const faces = [
      { w: w * h, n: [0, 0, 1], fn: (u, v) => [(u - 0.5) * w, (v - 0.5) * h, d * 0.5] },
      { w: w * h, n: [0, 0, -1], fn: (u, v) => [(u - 0.5) * w, (v - 0.5) * h, -d * 0.5] },
      { w: w * d, n: [0, 1, 0], fn: (u, v) => [(u - 0.5) * w, h * 0.5, (v - 0.5) * d] },
      { w: w * d, n: [0, -1, 0], fn: (u, v) => [(u - 0.5) * w, -h * 0.5, (v - 0.5) * d] },
      { w: h * d, n: [1, 0, 0], fn: (u, v) => [w * 0.5, (u - 0.5) * h, (v - 0.5) * d] },
      { w: h * d, n: [-1, 0, 0], fn: (u, v) => [-w * 0.5, (u - 0.5) * h, (v - 0.5) * d] },
    ];
    const totalW = faces.reduce((s, f) => s + f.w, 0);
    for (let i = 0; i < nSamples; i++) {
      let r = this.rng() * totalW;
      let face = faces[0];
      for (const f of faces) {
        if (r <= f.w) {
          face = f;
          break;
        }
        r -= f.w;
      }
      const u = this.rng();
      const v = this.rng();
      const local = face.fn(u, v);
      // Subtle edge AO darkening near bottom or crevices
      const heightAo = 0.72 + 0.28 * Math.max(0, Math.min(1, (local[1] + h * 0.5) / Math.max(0.01, h)));
      const edgeDist = Math.min(u, 1 - u, v, 1 - v);
      const creviceAo = 0.85 + 0.15 * Math.min(1, edgeDist * 6);
      const { p, n } = applyTransform(local[0], local[1], local[2], face.n[0], face.n[1], face.n[2], transform);
      this.push(p, n, { ...opts, ao: (opts.ao ?? 1) * heightAo * creviceAo });
    }
  }

  sampleOrganicRock(radiiXYZ, transform, opts) {
    const [rx, ry, rz] = radiiXYZ;
    const density = opts.density ?? 1;
    const noiseAmp = opts.noiseAmp ?? 0.22;
    const noiseFreq = opts.noiseFreq ?? 2.3;
    const area = 4 * Math.PI * Math.pow((rx * ry + ry * rz + rz * rx) / 3, 1);
    const nSamples = Math.max(80, Math.round(area * 1250 * density));
    const seedOff = (opts.noiseSeed ?? 1) * 13.7;

    const evalPt = (ux, uy, uz) => {
      const n1 = valueNoise3D(ux * noiseFreq + seedOff, uy * noiseFreq + seedOff, uz * noiseFreq + seedOff);
      const n2 = valueNoise3D(ux * noiseFreq * 2.4 - seedOff, uy * noiseFreq * 2.4, uz * noiseFreq * 2.4);
      const disp = 1 + (n1 - 0.5) * 2 * noiseAmp + (n2 - 0.5) * noiseAmp * 0.5;
      // Flatten underside slightly so rocks sit naturally
      const yMul = uy < -0.35 ? 0.55 : 1.0;
      return [ux * rx * disp, uy * ry * disp * yMul, uz * rz * disp];
    };

    const eps = 0.04;
    for (let i = 0; i < nSamples; i++) {
      const z = this.rng() * 2 - 1;
      const theta = this.rng() * Math.PI * 2;
      const s = Math.sqrt(Math.max(0, 1 - z * z));
      const ux = s * Math.cos(theta);
      const uy = z;
      const uz = s * Math.sin(theta);

      const p0 = evalPt(ux, uy, uz);
      // Numerical tangent gradient for exact analytical-style rock normal
      const tx = Math.abs(uy) > 0.9 ? [1, 0, 0] : normalize3(-uz, 0, ux);
      const ty = [
        uy * tx[2] - uz * tx[1],
        uz * tx[0] - ux * tx[2],
        ux * tx[1] - uy * tx[0],
      ];
      const pA = evalPt(...normalize3(ux + tx[0] * eps, uy + tx[1] * eps, uz + tx[2] * eps));
      const pB = evalPt(...normalize3(ux + ty[0] * eps, uy + ty[1] * eps, uz + ty[2] * eps));
      const dA = [pA[0] - p0[0], pA[1] - p0[1], pA[2] - p0[2]];
      const dB = [pB[0] - p0[0], pB[1] - p0[1], pB[2] - p0[2]];
      let n0 = normalize3(
        dA[1] * dB[2] - dA[2] * dB[1],
        dA[2] * dB[0] - dA[0] * dB[2],
        dA[0] * dB[1] - dA[1] * dB[0],
      );
      if (n0[0] * ux + n0[1] * uy + n0[2] * uz < 0) n0 = [-n0[0], -n0[1], -n0[2]];

      const { p, n } = applyTransform(p0[0], p0[1], p0[2], n0[0], n0[1], n0[2], transform);
      const mossCap = opts.mossMatId !== undefined && n[1] > 0.52 && valueNoise3D(p[0] * 3, p[1] * 3, p[2] * 3) > 0.36;
      const ao = 0.45 + 0.55 * Math.max(0, Math.min(1, n[1] * 0.5 + 0.55));
      this.push(p, n, {
        ...opts,
        matId: mossCap ? opts.mossMatId : opts.matId,
        ao,
      });
    }
  }

  sampleCylinder(rTop, rBot, height, transform, opts) {
    const density = opts.density ?? 1;
    const avgR = (rTop + rBot) * 0.5;
    const area = 2 * Math.PI * avgR * height + Math.PI * (rTop * rTop + rBot * rBot);
    const nSamples = Math.max(50, Math.round(area * 1250 * density));
    const slope = (rBot - rTop) / Math.max(0.001, height);

    for (let i = 0; i < nSamples; i++) {
      const pick = this.rng();
      const sideShare = (2 * Math.PI * avgR * height) / Math.max(1e-5, area);
      let lx, ly, lz, nx, ny, nz;
      if (pick < sideShare) {
        const t = this.rng();
        const ang = this.rng() * Math.PI * 2;
        const r = rBot + (rTop - rBot) * t;
        const curve = opts.curveBend ? Math.sin(t * Math.PI) * opts.curveBend : 0;
        lx = Math.cos(ang) * r + curve;
        ly = (t - 0.5) * height;
        lz = Math.sin(ang) * r;
        [nx, ny, nz] = normalize3(Math.cos(ang), slope, Math.sin(ang));
      } else {
        const isTop = this.rng() > 0.5;
        const rad = Math.sqrt(this.rng()) * (isTop ? rTop : rBot);
        const ang = this.rng() * Math.PI * 2;
        lx = Math.cos(ang) * rad;
        ly = isTop ? height * 0.5 : -height * 0.5;
        lz = Math.sin(ang) * rad;
        nx = 0; ny = isTop ? 1 : -1; nz = 0;
      }
      const { p, n } = applyTransform(lx, ly, lz, nx, ny, nz, transform);
      const ao = 0.65 + 0.35 * Math.max(0, Math.min(1, ly / Math.max(0.01, height) + 0.5));
      this.push(p, n, { ...opts, ao: (opts.ao ?? 1) * ao });
    }
  }

  sampleMushroom(capRadius, height, transform, opts) {
    const density = opts.density ?? 1;
    // Curved stem
    this.sampleCylinder(capRadius * 0.14, capRadius * 0.22, height * 0.85, {
      position: transform.position,
      rotation: transform.rotation,
      scale: transform.scale,
    }, {
      matId: opts.stemMatId ?? 20,
      radius: (opts.radius ?? 0.021) * 0.88,
      density: density * 1.1,
      curveBend: capRadius * 0.14,
      emissive: 0.12,
      phase: opts.phase ?? 0.4,
    });

    // Bioluminescent dome cap + glowing underside gills
    const capSamples = Math.max(120, Math.round(capRadius * capRadius * 7200 * density));
    const capBaseY = height * 0.42;
    for (let i = 0; i < capSamples; i++) {
      const isGill = this.rng() < 0.36;
      const u = Math.sqrt(this.rng());
      const ang = this.rng() * Math.PI * 2;
      const r = u * capRadius;
      let lx, ly, lz, nx, ny, nz;
      if (!isGill) {
        const dome = Math.cos(u * Math.PI * 0.5) * capRadius * 0.48;
        lx = Math.cos(ang) * r;
        ly = capBaseY + dome;
        lz = Math.sin(ang) * r;
        const slope = Math.sin(u * Math.PI * 0.5) * 0.9;
        [nx, ny, nz] = normalize3(Math.cos(ang) * slope, 1, Math.sin(ang) * slope);
        const { p, n } = applyTransform(lx, ly, lz, nx, ny, nz, transform);
        const rimGlow = u > 0.72 ? 0.55 : 0.2;
        this.push(p, n, {
          matId: u > 0.78 ? (opts.glowMatId ?? 14) : (opts.capMatId ?? 13),
          ao: 0.75 + 0.25 * (1 - u * 0.4),
          emissive: rimGlow,
          radius: opts.radius ?? 0.022,
          phase: opts.phase ?? 0.6,
        });
      } else {
        lx = Math.cos(ang) * r * 0.95;
        ly = capBaseY + 0.015;
        lz = Math.sin(ang) * r * 0.95;
        const { p, n } = applyTransform(lx, ly, lz, 0, -1, 0, transform);
        this.push(p, n, {
          matId: opts.glowMatId ?? 14,
          ao: 1.0,
          emissive: 0.92,
          radius: (opts.radius ?? 0.022) * 0.9,
          phase: opts.phase ?? 0.6,
        });
      }
    }
  }

  sampleFoliageCluster(spread, bladeCount, transform, opts) {
    const density = opts.density ?? 1;
    const count = Math.max(12, Math.round(bladeCount * density));
    for (let b = 0; b < count; b++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = Math.sqrt(this.rng()) * spread;
      const bx = Math.cos(ang) * dist;
      const bz = Math.sin(ang) * dist;
      const bladeH = (0.14 + this.rng() * 0.22) * (opts.bladeScale ?? 1);
      const leanX = (this.rng() - 0.5) * 0.14;
      const leanZ = (this.rng() - 0.5) * 0.14;
      const steps = 6;
      const phase = 0.5 + this.rng() * 2.5;
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const lx = bx + leanX * t * t;
        const ly = bladeH * t;
        const lz = bz + leanZ * t * t;
        const [nx, ny, nz] = normalize3(leanX * 2 + 0.1, 0.85, leanZ * 2 + 0.1);
        const { p, n } = applyTransform(lx, ly, lz, nx, ny, nz, transform);
        this.push(p, n, {
          matId: t > 0.62 ? (opts.tipMatId ?? 6) : (opts.matId ?? 5),
          ao: 0.45 + 0.55 * t,
          emissive: 0,
          radius: (opts.radius ?? 0.017) * (1.1 - t * 0.45),
          phase,
        });
      }
    }
  }

  sampleCable(start, end, sag, transform, opts) {
    const density = opts.density ?? 1;
    const dist = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
    const steps = Math.max(30, Math.round(dist * 95 * density));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const drop = Math.sin(t * Math.PI) * sag;
      const lx = start[0] + (end[0] - start[0]) * t;
      const ly = start[1] + (end[1] - start[1]) * t - drop;
      const lz = start[2] + (end[2] - start[2]) * t;
      for (let ring = 0; ring < 3; ring++) {
        const a = (ring / 3) * Math.PI * 2 + i * 0.5;
        const r = opts.tubeRadius ?? 0.016;
        const nx = Math.cos(a), ny = Math.sin(a), nz = 0.2;
        const { p, n } = applyTransform(lx + nx * r, ly + ny * r, lz, nx, ny, nz, transform);
        this.push(p, n, {
          matId: opts.matId ?? 21,
          ao: 0.72,
          emissive: 0,
          radius: opts.radius ?? 0.015,
          phase: 0.45,
        });
      }
    }
  }

  toTypedArrays(materials) {
    return {
      header: {
        count: this.count,
        recordStride: 20,
        materials,
      },
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      colors: new Uint8Array(this.colors),
      ao: new Uint8Array(this.ao),
      emissive: new Uint8Array(this.emissive),
      materialIds: new Uint8Array(this.materialIds),
      radii: new Float32Array(this.radii),
      phases: new Float32Array(this.phases),
    };
  }
}

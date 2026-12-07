import * as THREE from "three";
import { createRng, SplatCollector, valueNoise3D } from "../core/sdf_splat_sampler.js";
import { hexToRgb01 } from "../core/palettes.js";

const texCache = new Map();

/**
 * Generates crisp procedural pixel-art NearestFilter CanvasTexture for Mode 05 (Object-Space Pixel Mesh).
 */
function createPixelTexture(pattern, seed = 1) {
  const key = `${pattern}_${seed}`;
  if (texCache.has(key)) return texCache.get(key);
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext("2d");
  const rng = createRng(seed * 997 + pattern.length * 31);

  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      let lum = 235;
      if (pattern === "stone") {
        const brick = (y % 4 === 0) || ((x + (Math.floor(y / 4) % 2) * 4) % 8 === 0);
        lum = brick ? 175 : 215 + Math.floor(rng() * 35);
      } else if (pattern === "moss") {
        lum = 195 + Math.floor(rng() * 60);
      } else if (pattern === "wood") {
        lum = 205 + ((x % 4 === 0) ? -22 : 0) + Math.floor(rng() * 24);
      } else if (pattern === "water") {
        lum = 210 + (((x + y) % 5 === 0) ? 35 : Math.floor(rng() * 20));
      } else if (pattern === "screen") {
        const grid = x === 0 || x === 15 || y === 0 || y === 15 || y % 4 === 0;
        lum = grid ? 255 : 185 + ((x === y || x + y === 15) ? 55 : 0);
      } else {
        lum = 220 + Math.floor(rng() * 30);
      }
      ctx.fillStyle = `rgb(${lum},${lum},${lum})`;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  texCache.set(key, tex);
  return tex;
}

function makeMesh(geo, swatches, matId, { emissive = 0, phase = 0, pattern = "stone", seed = 1 } = {}) {
  const hex = swatches[matId % swatches.length] || "#7a8c84";
  const mesh = new THREE.Mesh(geo);
  mesh.userData = {
    matId: matId & 31,
    colorRgb: hexToRgb01(hex),
    emissive,
    phase,
    pixelTexture: typeof document !== "undefined" ? createPixelTexture(pattern, seed + matId) : null,
  };
  return mesh;
}

function buildOrganicRockMesh(radii, noiseAmp, noiseFreq, noiseSeed) {
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position;
  const seedOff = noiseSeed * 13.7;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i), uy = pos.getY(i), uz = pos.getZ(i);
    const n1 = valueNoise3D(ux * noiseFreq + seedOff, uy * noiseFreq + seedOff, uz * noiseFreq + seedOff);
    const n2 = valueNoise3D(ux * noiseFreq * 2.4 - seedOff, uy * noiseFreq * 2.4, uz * noiseFreq * 2.4);
    const disp = 1 + (n1 - 0.5) * 2 * noiseAmp + (n2 - 0.5) * noiseAmp * 0.5;
    const yMul = uy < -0.35 ? 0.55 : 1.0;
    pos.setXYZ(i, ux * radii[0] * disp, uy * radii[1] * disp * yMul, uz * radii[2] * disp);
  }
  geo.computeVertexNormals();
  return geo;
}

export const ADDABLE_PRIMITIVES = [
  { type: "mushroom", label: "Glowing Mushroom", matId: 13, accentMatId: 14, params: { capRadius: 0.42, height: 1.05 } },
  { type: "rock", label: "Mossy Rock", matId: 1, accentMatId: 5, params: { radii: [0.55, 0.42, 0.50], noiseSeed: 7 } },
  { type: "crystal", label: "Energy Crystal", matId: 14, accentMatId: 13, params: { radius: 0.16, height: 0.72 } },
  { type: "lantern", label: "Lantern Post", matId: 8, accentMatId: 11, params: { height: 1.15 } },
  { type: "arch", label: "Stone Arch", matId: 2, accentMatId: 5, params: { width: 1.4, height: 1.5 } },
  { type: "foliage", label: "Swaying Grass", matId: 5, accentMatId: 6, params: { spread: 0.48, blades: 28 } },
  { type: "crate", label: "Archive Crate", matId: 8, accentMatId: 9, params: { size: [0.46, 0.42, 0.46] } },
  { type: "console", label: "Holo Terminal", matId: 2, accentMatId: 14, params: { width: 1.0 } },
];

/**
 * Compiles all visible scene layers into BOTH a synchronized Three.js Mesh Group (Modes 01–05)
 * and a Surface Gaussian Splat cloud (Modes 06A & 06B).
 */
export function buildDualScene(layers, swatches, seed = 2313) {
  const rootGroup = new THREE.Group();
  const collector = new SplatCollector(seed, swatches);
  const lights = [];

  for (const layer of layers) {
    if (!layer.visible) continue;
    const transform = {
      position: layer.position || [0, 0, 0],
      rotation: layer.rotation || [0, 0, 0],
      scale: layer.scale || [1, 1, 1],
    };
    const g = new THREE.Group();
    g.name = layer.id;
    g.position.set(...transform.position);
    g.rotation.set(...transform.rotation);
    g.scale.set(...transform.scale);

    const p = layer.params || {};
    const density = layer.density ?? 1.0;
    const matId = layer.matId ?? 1;
    const accent = layer.accentMatId ?? 14;

    if (layer.type === "island") {
      const [w, h, d] = p.size || [4.4, 0.42, 4.4];
      g.add(makeMesh(new THREE.BoxGeometry(w, h, d), swatches, matId, { pattern: "stone", seed: 2 }));
      collector.sampleBox([w, h, d], transform, { matId, density: density * 1.15, radius: 0.032 });
    } else if (layer.type === "water") {
      const [w, h, d] = p.size || [3.2, 0.08, 2.2];
      g.add(makeMesh(new THREE.BoxGeometry(w, h, d), swatches, matId, { emissive: 0.32, pattern: "water", seed: 5 }));
      collector.sampleBox([w, h, d], transform, { matId, emissive: 0.34, density: density * 1.25, radius: 0.034, phase: 0.3 });
    } else if (layer.type === "rock") {
      const radii = p.radii || [0.65, 0.5, 0.58];
      const nSeed = p.noiseSeed || 3;
      g.add(makeMesh(buildOrganicRockMesh(radii, 0.22, 2.2, nSeed), swatches, matId, { pattern: "stone", seed: nSeed }));
      collector.sampleOrganicRock(radii, transform, {
        matId,
        mossMatId: accent,
        density: density * 1.15,
        radius: 0.024,
        noiseSeed: nSeed,
      });
    } else if (layer.type === "mushroom") {
      const capR = p.capRadius || 0.46;
      const h = p.height || 1.15;
      const stem = makeMesh(new THREE.CylinderGeometry(capR * 0.14, capR * 0.22, h * 0.85, 8), swatches, 20, {
        emissive: 0.12,
        phase: 0.4,
        pattern: "wood",
        seed: 9,
      });
      const cap = makeMesh(
        new THREE.SphereGeometry(capR, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.5),
        swatches,
        matId,
        { emissive: 0.38, phase: 0.6, pattern: "moss", seed: 11 },
      );
      cap.scale.y = 0.52;
      cap.position.y = h * 0.42;
      const gill = makeMesh(new THREE.CircleGeometry(capR * 0.95, 12), swatches, accent, {
        emissive: 0.9,
        phase: 0.6,
        pattern: "screen",
        seed: 13,
      });
      gill.rotation.x = Math.PI * 0.5;
      gill.position.y = h * 0.43;
      g.add(stem, cap, gill);

      collector.sampleMushroom(capR, h, transform, {
        capMatId: matId,
        glowMatId: accent,
        density: density * 1.25,
        radius: 0.022,
      });
      lights.push({
        position: [transform.position[0], transform.position[1] + h * 0.48 * transform.scale[1], transform.position[2]],
        color: swatches[accent % swatches.length],
        power: 1.15,
      });
    } else if (layer.type === "arch") {
      const w = p.width || 1.5;
      const h = p.height || 1.65;
      const pw = 0.32;
      for (const side of [-1, 1]) {
        const pillar = makeMesh(new THREE.BoxGeometry(pw, h, pw), swatches, matId, { pattern: "stone", seed: 15 });
        pillar.position.set(side * (w * 0.5 - pw * 0.5), h * 0.5, 0);
        g.add(pillar);
        collector.sampleBox([pw, h, pw], {
          ...transform,
          position: [
            transform.position[0] + side * (w * 0.5 - pw * 0.5) * Math.cos(transform.rotation[1]),
            transform.position[1] + h * 0.5,
            transform.position[2] - side * (w * 0.5 - pw * 0.5) * Math.sin(transform.rotation[1]),
          ],
        }, { matId, density, radius: 0.024 });
      }
      const lintel = makeMesh(new THREE.BoxGeometry(w + 0.18, 0.34, pw + 0.08), swatches, matId, { pattern: "stone", seed: 17 });
      lintel.position.set(0, h + 0.14, 0);
      g.add(lintel);
      collector.sampleBox([w + 0.18, 0.34, pw + 0.08], {
        ...transform,
        position: [transform.position[0], transform.position[1] + h + 0.14, transform.position[2]],
      }, { matId, density, radius: 0.024 });
      // Moss drape on top
      collector.sampleFoliageCluster(0.36, 18, {
        ...transform,
        position: [transform.position[0], transform.position[1] + h + 0.30, transform.position[2]],
      }, { matId: accent, tipMatId: 6, density, radius: 0.02 });
    } else if (layer.type === "lantern") {
      const h = p.height || 1.25;
      const post = makeMesh(new THREE.BoxGeometry(0.11, h, 0.11), swatches, matId, { pattern: "wood", seed: 21 });
      post.position.y = h * 0.5;
      const arm = makeMesh(new THREE.BoxGeometry(0.42, 0.09, 0.09), swatches, matId, { pattern: "wood", seed: 22 });
      arm.position.set(0.16, h - 0.06, 0);
      const bulb = makeMesh(new THREE.OctahedronGeometry(0.14, 0), swatches, accent, {
        emissive: 1.0,
        pattern: "screen",
        seed: 23,
      });
      bulb.position.set(0.32, h - 0.24, 0);
      g.add(post, arm, bulb);

      collector.sampleBox([0.11, h, 0.11], {
        ...transform,
        position: [transform.position[0], transform.position[1] + h * 0.5, transform.position[2]],
      }, { matId, density, radius: 0.02 });
      collector.sampleBox([0.42, 0.09, 0.09], {
        ...transform,
        position: [transform.position[0] + 0.16, transform.position[1] + h - 0.06, transform.position[2]],
      }, { matId, density, radius: 0.018 });
      collector.sampleOrganicRock([0.13, 0.15, 0.13], {
        ...transform,
        position: [transform.position[0] + 0.32, transform.position[1] + h - 0.24, transform.position[2]],
      }, { matId: accent, emissive: 1.0, density: density * 1.4, radius: 0.02, noiseAmp: 0.06 });

      lights.push({
        position: [transform.position[0] + 0.32, transform.position[1] + h - 0.24, transform.position[2]],
        color: swatches[accent % swatches.length],
        power: 1.75,
      });
    } else if (layer.type === "crystal") {
      const r = p.radius || 0.17;
      const h = p.height || 0.78;
      for (const [ox, oz, scaleY, tilt] of [
        [0, 0, 1.0, 0.08],
        [0.16, 0.10, 0.68, -0.24],
        [-0.14, 0.08, 0.54, 0.28],
      ]) {
        const shard = makeMesh(new THREE.ConeGeometry(r * (0.7 + scaleY * 0.3), h * scaleY, 6), swatches, matId, {
          emissive: 0.82,
          pattern: "screen",
          seed: 31,
        });
        shard.position.set(ox, h * scaleY * 0.5, oz);
        shard.rotation.z = tilt;
        g.add(shard);

        collector.sampleCylinder(0.01, r * (0.7 + scaleY * 0.3), h * scaleY, {
          position: [transform.position[0] + ox, transform.position[1] + h * scaleY * 0.5, transform.position[2] + oz],
          rotation: [0, 0, tilt],
          scale: transform.scale,
        }, { matId, emissive: 0.85, density: density * 1.3, radius: 0.019 });
      }
      lights.push({
        position: [transform.position[0], transform.position[1] + h * 0.55, transform.position[2]],
        color: swatches[matId % swatches.length],
        power: 1.35,
      });
    } else if (layer.type === "foliage") {
      const spread = p.spread || 0.52;
      const blades = p.blades || 32;
      const rng = createRng(seed + layers.indexOf(layer) * 101);
      for (let b = 0; b < Math.min(20, blades); b++) {
        const ang = rng() * Math.PI * 2;
        const dist = Math.sqrt(rng()) * spread;
        const bh = 0.18 + rng() * 0.22;
        const blade = makeMesh(new THREE.ConeGeometry(0.035, bh, 4), swatches, b % 2 ? accent : matId, {
          phase: 0.8 + rng(),
          pattern: "moss",
          seed: 41,
        });
        blade.position.set(Math.cos(ang) * dist, bh * 0.5, Math.sin(ang) * dist);
        blade.rotation.set((rng() - 0.5) * 0.4, ang, (rng() - 0.5) * 0.4);
        g.add(blade);
      }
      collector.sampleFoliageCluster(spread, blades, transform, {
        matId,
        tipMatId: accent,
        density: density * 1.1,
        radius: 0.019,
      });
    } else if (layer.type === "crate") {
      const [w, h, d] = p.size || [0.5, 0.44, 0.5];
      g.add(makeMesh(new THREE.BoxGeometry(w, h, d), swatches, matId, { pattern: "wood", seed: 51 }));
      collector.sampleBox([w, h, d], transform, { matId, density, radius: 0.022 });
    } else if (layer.type === "console") {
      const w = p.width || 1.25;
      const desk = makeMesh(new THREE.BoxGeometry(w, 0.1, 0.72), swatches, matId, { pattern: "stone", seed: 61 });
      desk.position.y = 0.76;
      const legL = makeMesh(new THREE.BoxGeometry(0.1, 0.76, 0.62), swatches, 21, { pattern: "stone", seed: 62 });
      legL.position.set(-w * 0.42, 0.38, 0);
      const legR = makeMesh(new THREE.BoxGeometry(0.1, 0.76, 0.62), swatches, 21, { pattern: "stone", seed: 62 });
      legR.position.set(w * 0.42, 0.38, 0);
      const screen = makeMesh(new THREE.BoxGeometry(w * 0.62, 0.04, 0.42), swatches, accent, {
        emissive: 0.96,
        pattern: "screen",
        seed: 63,
      });
      screen.position.set(0, 0.83, 0.02);
      const monitor = makeMesh(new THREE.BoxGeometry(0.46, 0.34, 0.32), swatches, 22, { pattern: "stone", seed: 64 });
      monitor.position.set(-w * 0.25, 0.98, -0.18);
      const crt = makeMesh(new THREE.BoxGeometry(0.36, 0.22, 0.04), swatches, 19, {
        emissive: 0.96,
        pattern: "screen",
        seed: 65,
      });
      crt.position.set(-w * 0.25, 0.98, -0.01);
      g.add(desk, legL, legR, screen, monitor, crt);

      const parts = [
        { s: [w, 0.1, 0.72], o: [0, 0.76, 0], m: matId, e: 0 },
        { s: [0.1, 0.76, 0.62], o: [-w * 0.42, 0.38, 0], m: 21, e: 0 },
        { s: [0.1, 0.76, 0.62], o: [w * 0.42, 0.38, 0], m: 21, e: 0 },
        { s: [w * 0.62, 0.04, 0.42], o: [0, 0.83, 0.02], m: accent, e: 0.96 },
        { s: [0.46, 0.34, 0.32], o: [-w * 0.25, 0.98, -0.18], m: 22, e: 0 },
        { s: [0.36, 0.22, 0.04], o: [-w * 0.25, 0.98, -0.01], m: 19, e: 0.96 },
      ];
      for (const part of parts) {
        collector.sampleBox(part.s, {
          ...transform,
          position: [
            transform.position[0] + part.o[0],
            transform.position[1] + part.o[1],
            transform.position[2] + part.o[2],
          ],
        }, { matId: part.m, emissive: part.e, density: density * 1.15, radius: 0.02 });
      }
      lights.push({
        position: [transform.position[0], transform.position[1] + 1.0, transform.position[2] + 0.1],
        color: swatches[accent % swatches.length],
        power: 1.5,
      });
    } else if (layer.type === "cable") {
      const start = p.start || [-1.2, 1.8, -0.6];
      const end = p.end || [1.2, 1.5, 0.4];
      const sag = p.sag ?? 0.38;
      const pts = [];
      for (let i = 0; i <= 14; i++) {
        const t = i / 14;
        pts.push(
          new THREE.Vector3(
            start[0] + (end[0] - start[0]) * t,
            start[1] + (end[1] - start[1]) * t - Math.sin(t * Math.PI) * sag,
            start[2] + (end[2] - start[2]) * t,
          ),
        );
      }
      const tube = makeMesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.022, 5, false), swatches, matId, {
        phase: 0.45,
        pattern: "stone",
        seed: 71,
      });
      g.add(tube);
      collector.sampleCable(start, end, sag, transform, { matId, density, radius: 0.018 });
    } else if (layer.type === "motes") {
      const count = p.count || 36;
      const spread = p.spread || 1.8;
      const rng = createRng(seed + 808);
      for (let i = 0; i < count; i++) {
        const mx = (rng() - 0.5) * spread * 2;
        const my = 0.35 + rng() * 1.85;
        const mz = (rng() - 0.5) * spread * 2;
        const mote = makeMesh(new THREE.OctahedronGeometry(0.032, 0), swatches, i % 2 ? matId : accent, {
          emissive: 1.0,
          phase: 1.4 + rng() * 2,
          pattern: "screen",
          seed: 81,
        });
        mote.position.set(mx, my, mz);
        g.add(mote);
        collector.push(
          [transform.position[0] + mx, transform.position[1] + my, transform.position[2] + mz],
          [0, 1, 0],
          { matId: i % 2 ? matId : accent, emissive: 1.0, ao: 1.0, radius: 0.034, phase: 1.6 + rng() * 2 },
        );
      }
    }

    rootGroup.add(g);
  }

  const materials = swatches.map((color, id) => ({ id, name: `swatch_${id}`, color }));
  return {
    meshGroup: rootGroup,
    splats: collector.toTypedArrays(materials),
    lights,
  };
}

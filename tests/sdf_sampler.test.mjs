import test from "node:test";
import assert from "node:assert/strict";
import { SplatCollector } from "../src/core/sdf_splat_sampler.js";
import { PALETTE_LOOKS } from "../src/core/palettes.js";
import { SCENE_CATALOG } from "../src/scenes/scene_catalog.js";
import { buildDualScene } from "../src/scenes/primitive_factory.js";

test("SplatCollector generates normalized analytical normals and deterministic output", () => {
  const swatches = PALETTE_LOOKS["cavern-glow"].swatches;
  const a = new SplatCollector(2313, swatches);
  a.sampleOrganicRock([0.6, 0.5, 0.6], { position: [0, 0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, { matId: 1 });
  const b = new SplatCollector(2313, swatches);
  b.sampleOrganicRock([0.6, 0.5, 0.6], { position: [0, 0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, { matId: 1 });

  assert.equal(a.count, b.count);
  assert.ok(a.count > 500, `expected >500 rock splats, got ${a.count}`);
  assert.deepEqual(a.positions.slice(0, 12), b.positions.slice(0, 12));

  for (let i = 0; i < Math.min(200, a.count); i++) {
    const len = Math.hypot(a.normals[i * 3], a.normals[i * 3 + 1], a.normals[i * 3 + 2]);
    assert.ok(Math.abs(len - 1) < 0.01, `non-unit normal at ${i}: ${len}`);
  }
});

test("Built-in scenes compile cleanly into paired Mesh + Splat clouds", () => {
  for (const scene of Object.values(SCENE_CATALOG)) {
    const swatches = PALETTE_LOOKS[scene.palette].swatches;
    const built = buildDualScene(scene.layers, swatches, 2313);
    assert.ok(built.splats.header.count > 10_000, `${scene.id} splat count too low: ${built.splats.header.count}`);
    assert.ok(built.meshGroup.children.length > 0, `${scene.id} meshGroup empty`);
    assert.ok(built.lights.length > 0, `${scene.id} has no lights`);
  }
});

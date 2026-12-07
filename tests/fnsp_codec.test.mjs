import test from "node:test";
import assert from "node:assert/strict";
import { decodeFnsp, encodeFnsp, FNSP_MAGIC, FNSP_STRIDE, FNSP_VERSION } from "../src/core/fnsp_codec.js";

test("FNSP v1 encode/decode preserves positions, normals, colors, AO, and material IDs", () => {
  const positions = new Float32Array([-1.25, 0.0, 2.5, 1.75, 2.2, -0.8]);
  const normals = new Float32Array([0, 1, 0, 0.6, 0.8, 0]);
  const colors = new Uint8Array([38, 59, 54, 255, 179, 71]);
  const ao = new Uint8Array([220, 140]);
  const emissive = new Uint8Array([0, 240]);
  const materialIds = new Uint8Array([3, 19]);
  const radii = new Float32Array([0.0055, 0.012]);
  const materials = [
    { id: 3, name: "enamel", color: "#263b36" },
    { id: 19, name: "amber", color: "#ffb347" },
  ];

  const buf = encodeFnsp({ positions, normals, colors, ao, emissive, materialIds, radii, materials });
  const view = new DataView(buf);
  assert.equal(view.getUint32(0, false), FNSP_MAGIC);
  assert.equal(view.getUint32(4, true), FNSP_VERSION);

  const decoded = decodeFnsp(buf);
  assert.equal(decoded.header.count, 2);
  assert.equal(decoded.header.recordStride, FNSP_STRIDE);

  for (let i = 0; i < positions.length; i++) {
    assert.ok(Math.abs(decoded.positions[i] - positions[i]) < 0.001, `pos[${i}] mismatch`);
  }
  for (let i = 0; i < normals.length; i++) {
    assert.ok(Math.abs(decoded.normals[i] - normals[i]) < 0.02, `norm[${i}] mismatch`);
  }
  assert.deepEqual([...decoded.colors], [...colors]);
  assert.deepEqual([...decoded.ao], [...ao]);
  assert.deepEqual([...decoded.emissive], [...emissive]);
  assert.deepEqual([...decoded.materialIds], [...materialIds]);
  assert.ok(Math.abs(decoded.radii[0] - 0.0055) < 0.0002);
  assert.ok(Math.abs(decoded.radii[1] - 0.012) < 0.0002);
});

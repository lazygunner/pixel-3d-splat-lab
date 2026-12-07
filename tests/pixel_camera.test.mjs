import test from "node:test";
import assert from "node:assert/strict";
import { createPixelCamera, sampleCameraKeyframes } from "../src/core/pixel_camera.js";

test("Pixel-snapped orthographic camera keeps subpixel remainder within [-0.5, 0.5]", () => {
  const rig = createPixelCamera();
  for (const offset of [0.0, 0.013, 0.17, 0.41, -0.29]) {
    const { remainder, pixelWorldSize } = rig.update({
      yaw: 38,
      pitch: 28,
      distance: 7.4,
      target: [offset, 0.72, -offset],
      width: 640,
      height: 360,
      snapPixels: true,
      usePerspective: false,
    });
    assert.ok(pixelWorldSize > 0);
    assert.ok(Math.abs(remainder.x) <= 0.5001, `remainder.x out of bounds: ${remainder.x}`);
    assert.ok(Math.abs(remainder.y) <= 0.5001, `remainder.y out of bounds: ${remainder.y}`);
  }
});

test("Camera keyframe interpolation smoothly bridges keyframes", () => {
  const keys = [
    { frame: 0, yaw: 20, pitch: 25, distance: 8, target: [0, 0.5, 0] },
    { frame: 100, yaw: 60, pitch: 35, distance: 6, target: [1, 1.5, -1] },
  ];
  const mid = sampleCameraKeyframes(keys, 50);
  assert.equal(mid.yaw, 40);
  assert.equal(mid.pitch, 30);
  assert.equal(mid.distance, 7);
  assert.deepEqual(mid.target, [0.5, 1.0, -0.5]);
});

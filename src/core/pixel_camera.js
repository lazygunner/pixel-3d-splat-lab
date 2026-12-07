import { MathUtils, OrthographicCamera, PerspectiveCamera, Vector2, Vector3 } from "three";

/**
 * Pixel-snapped orthographic camera (plus perspective mode for Mode 1/2/5 comparisons)
 * and smooth camera keyframe timeline interpolation.
 */
export function createPixelCamera() {
  const ortho = new OrthographicCamera(-4, 4, 4, -4, 0.1, 45);
  const persp = new PerspectiveCamera(36, 16 / 9, 0.1, 60);
  const remainder = new Vector2(0, 0);
  const right = new Vector3();
  const up = new Vector3();
  const dir = new Vector3();
  const targetVec = new Vector3();

  function update({
    yaw = 38,
    pitch = 29,
    distance = 7.4,
    target = [0, 0.85, 0],
    width = 640,
    height = 360,
    snapPixels = true,
    usePerspective = false,
  }) {
    const yawRad = MathUtils.degToRad(yaw);
    const pitchRad = MathUtils.degToRad(MathUtils.clamp(pitch, 6, 82));
    dir.set(
      Math.sin(yawRad) * Math.cos(pitchRad),
      Math.sin(pitchRad),
      Math.cos(yawRad) * Math.cos(pitchRad),
    );
    targetVec.set(target[0], target[1], target[2]);

    const aspect = Math.max(0.2, width / Math.max(1, height));
    const worldHeight = Math.max(1.2, distance * 0.56);
    const pixelWorldSize = worldHeight / Math.max(1, height);

    if (usePerspective) {
      remainder.set(0, 0);
      persp.aspect = aspect;
      persp.position.copy(targetVec).addScaledVector(dir, distance * 1.15);
      persp.lookAt(targetVec);
      persp.updateProjectionMatrix();
      persp.updateMatrixWorld();
      return { camera: persp, pixelWorldSize, remainder };
    }

    if (snapPixels) {
      right.crossVectors(ortho.up, dir).normalize();
      up.crossVectors(dir, right);
      const px = targetVec.dot(right) / pixelWorldSize;
      const py = targetVec.dot(up) / pixelWorldSize;
      remainder.set(px - Math.round(px), py - Math.round(py));
      targetVec
        .addScaledVector(right, -remainder.x * pixelWorldSize)
        .addScaledVector(up, -remainder.y * pixelWorldSize);
    } else {
      remainder.set(0, 0);
    }

    ortho.position.copy(targetVec).addScaledVector(dir, 14);
    ortho.lookAt(targetVec);
    ortho.top = worldHeight * 0.5;
    ortho.bottom = -ortho.top;
    ortho.right = ortho.top * aspect;
    ortho.left = -ortho.right;
    ortho.updateProjectionMatrix();
    ortho.updateMatrixWorld();

    return { camera: ortho, pixelWorldSize, remainder };
  }

  return { ortho, persp, remainder, update };
}

/**
 * Smoothstep interpolation between sorted camera keyframes [{ frame, yaw, pitch, distance, target }].
 */
export function sampleCameraKeyframes(keyframes, frame) {
  if (!keyframes || keyframes.length === 0) return null;
  const sorted = [...keyframes].sort((a, b) => a.frame - b.frame);
  if (frame <= sorted[0].frame) return { ...sorted[0], target: [...sorted[0].target] };
  const last = sorted[sorted.length - 1];
  if (frame >= last.frame) return { ...last, target: [...last.target] };

  let a = sorted[0];
  let b = last;
  for (let i = 0; i < sorted.length - 1; i++) {
    if (frame >= sorted[i].frame && frame <= sorted[i + 1].frame) {
      a = sorted[i];
      b = sorted[i + 1];
      break;
    }
  }
  const span = Math.max(1e-5, b.frame - a.frame);
  const rawT = (frame - a.frame) / span;
  const t = rawT * rawT * (3 - 2 * rawT); // smoothstep

  // Shortest-angle yaw interpolation
  let dyaw = ((b.yaw - a.yaw + 540) % 360) - 180;
  return {
    frame,
    yaw: a.yaw + dyaw * t,
    pitch: a.pitch + (b.pitch - a.pitch) * t,
    distance: a.distance + (b.distance - a.distance) * t,
    target: [
      a.target[0] + (b.target[0] - a.target[0]) * t,
      a.target[1] + (b.target[1] - a.target[1]) * t,
      a.target[2] + (b.target[2] - a.target[2]) * t,
    ],
  };
}

/**
 * FNSP v1 (20-byte quantized surface Gaussian splat binary) encoder & decoder.
 * Shared binary contract across Three.js WebGL2, Blender baker, and PICO Kotlin XR decoder.
 */

export const FNSP_MAGIC = 0x464e5350; // "FNSP" big-endian
export const FNSP_VERSION = 1;
export const FNSP_STRIDE = 20;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeFnsp({
  positions,
  normals,
  colors,
  ao,
  emissive,
  materialIds,
  radii,
  materials = [{ id: 0, name: "default", color: "#889990" }],
}) {
  const count = Math.floor(positions.length / 3);
  if (count <= 0 || count > 450_000) {
    throw new Error(`FNSP count out of range (1..450000): ${count}`);
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const boundsMin = [minX, minY, minZ];
  const boundsMax = [
    Math.max(maxX, minX + 1e-4),
    Math.max(maxY, minY + 1e-4),
    Math.max(maxZ, minZ + 1e-4),
  ];

  const headerObj = {
    count,
    boundsMin,
    boundsMax,
    recordStride: FNSP_STRIDE,
    materials: materials.slice(0, 32).map((m, idx) => ({
      id: Number.isInteger(m.id) ? m.id : idx,
      name: m.name || `mat_${idx}`,
      color: m.color || "#889990",
    })),
  };

  let headerBytes = encoder.encode(JSON.stringify(headerObj));
  const pad = (4 - (headerBytes.length % 4)) % 4;
  if (pad) {
    const padded = new Uint8Array(headerBytes.length + pad);
    padded.set(headerBytes);
    padded.fill(0x20, headerBytes.length);
    headerBytes = padded;
  }

  const totalBytes = 12 + headerBytes.length + count * FNSP_STRIDE;
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const u8 = new Uint8Array(buffer);

  view.setUint32(0, FNSP_MAGIC, false); // big-endian "FNSP"
  view.setUint32(4, FNSP_VERSION, true);
  view.setUint32(8, headerBytes.length, true);
  u8.set(headerBytes, 12);

  const invX = 65535 / (boundsMax[0] - boundsMin[0]);
  const invY = 65535 / (boundsMax[1] - boundsMin[1]);
  const invZ = 65535 / (boundsMax[2] - boundsMin[2]);

  for (let i = 0, at = 12 + headerBytes.length; i < count; i++, at += FNSP_STRIDE) {
    const i3 = i * 3;
    const qx = Math.max(0, Math.min(65535, Math.round((positions[i3] - boundsMin[0]) * invX)));
    const qy = Math.max(0, Math.min(65535, Math.round((positions[i3 + 1] - boundsMin[1]) * invY)));
    const qz = Math.max(0, Math.min(65535, Math.round((positions[i3 + 2] - boundsMin[2]) * invZ)));
    view.setUint16(at, qx, true);
    view.setUint16(at + 2, qy, true);
    view.setUint16(at + 4, qz, true);

    view.setInt8(at + 6, Math.max(-127, Math.min(127, Math.round(normals[i3] * 127))));
    view.setInt8(at + 7, Math.max(-127, Math.min(127, Math.round(normals[i3 + 1] * 127))));
    view.setInt8(at + 8, Math.max(-127, Math.min(127, Math.round(normals[i3 + 2] * 127))));

    u8[at + 9] = ao ? ao[i] : 255;
    u8[at + 10] = colors[i3];
    u8[at + 11] = colors[i3 + 1];
    u8[at + 12] = colors[i3 + 2];
    u8[at + 13] = emissive ? emissive[i] : 0;
    u8[at + 14] = materialIds ? materialIds[i] & 31 : 0;
    u8[at + 15] = Math.max(1, Math.min(255, Math.round((radii ? radii[i] : 0.015) / 0.0001)));
    u8[at + 16] = (i * 73) & 255;
    u8[at + 17] = (i * 151) & 255;
    u8[at + 18] = (i * 199) & 255;
    u8[at + 19] = 0;
  }

  return buffer;
}

export function decodeFnsp(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 12) {
    throw new Error("Invalid FNSP buffer: truncated header");
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0, false);
  const version = view.getUint32(4, true);
  if (magic !== FNSP_MAGIC || version !== FNSP_VERSION) {
    throw new Error(`Invalid FNSP signature or version: 0x${magic.toString(16)} v${version}`);
  }
  const headerBytes = view.getUint32(8, true);
  if (headerBytes <= 0 || headerBytes % 4 !== 0 || 12 + headerBytes > buffer.byteLength) {
    throw new Error(`Invalid FNSP header size: ${headerBytes}`);
  }

  const header = JSON.parse(decoder.decode(new Uint8Array(buffer, 12, headerBytes)));
  const { count, boundsMin, boundsMax, recordStride, materials } = header;
  if (
    !Number.isInteger(count) ||
    count <= 0 ||
    count > 450_000 ||
    recordStride !== FNSP_STRIDE ||
    buffer.byteLength !== 12 + headerBytes + count * FNSP_STRIDE
  ) {
    throw new Error("Invalid FNSP record count or stride");
  }

  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Uint8Array(count * 3);
  const ao = new Uint8Array(count);
  const emissive = new Uint8Array(count);
  const materialIds = new Uint8Array(count);
  const radii = new Float32Array(count);

  const stepX = (boundsMax[0] - boundsMin[0]) / 65535;
  const stepY = (boundsMax[1] - boundsMin[1]) / 65535;
  const stepZ = (boundsMax[2] - boundsMin[2]) / 65535;

  for (let i = 0, at = 12 + headerBytes; i < count; i++, at += FNSP_STRIDE) {
    const i3 = i * 3;
    positions[i3] = boundsMin[0] + view.getUint16(at, true) * stepX;
    positions[i3 + 1] = boundsMin[1] + view.getUint16(at + 2, true) * stepY;
    positions[i3 + 2] = boundsMin[2] + view.getUint16(at + 4, true) * stepZ;

    let nx = view.getInt8(at + 6) / 127;
    let ny = view.getInt8(at + 7) / 127;
    let nz = view.getInt8(at + 8) / 127;
    const len = Math.hypot(nx, ny, nz) || 1;
    normals[i3] = nx / len;
    normals[i3 + 1] = ny / len;
    normals[i3 + 2] = nz / len;

    ao[i] = view.getUint8(at + 9);
    colors[i3] = view.getUint8(at + 10);
    colors[i3 + 1] = view.getUint8(at + 11);
    colors[i3 + 2] = view.getUint8(at + 12);
    emissive[i] = view.getUint8(at + 13);
    materialIds[i] = view.getUint8(at + 14) & 31;
    radii[i] = view.getUint8(at + 15) * 0.0001;
  }

  return {
    header: { ...header, materials: materials || [{ id: 0, name: "default", color: "#889990" }] },
    positions,
    normals,
    colors,
    ao,
    emissive,
    materialIds,
    radii,
  };
}

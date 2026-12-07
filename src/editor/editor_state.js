import { PALETTE_LOOKS } from "../core/palettes.js";
import { SCENE_CATALOG } from "../scenes/scene_catalog.js";
import { ADDABLE_PRIMITIVES } from "../scenes/primitive_factory.js";

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function createEditorStore(initialSceneId = "cavern-shrine") {
  const tpl = SCENE_CATALOG[initialSceneId];
  const look = PALETTE_LOOKS[tpl.palette];

  const state = {
    sceneId: tpl.id,
    sceneName: tpl.name,
    dirty: false,
    tool: "orbit", // orbit | move | rotate | scale
    selectedLayerId: null,
    activeCameraId: tpl.cameras[0].id,
    importedFnsp: null, // optional user-dropped external .splat.bin

    // Render mode & pass
    mode: "splat-mrt", // mosaic | lowres | dither | ortho-edge | texel-mesh | splat-mrt | splat-xr
    pass: "beauty",
    breakdown: false,

    // Output
    resolutionHeight: 360,
    splatDensity: 1.0,
    dotSize: 1.0,
    softness: 0.22,
    dither: 0.35,
    outline: 0.58,

    // Colour
    paletteId: tpl.palette,
    swatches: [...look.swatches],
    bgTop: look.bgTop,
    bgBottom: look.bgBottom,
    fogColor: look.fogColor,
    exposure: 0.0,
    contrast: 1.06,
    saturation: 1.08,

    // Light & Atmosphere
    sunAngle: -42,
    sunHeight: 54,
    ambient: 0.24,
    skylight: 0.42,
    fogDensity: 0.22,
    glow: 0.30,
    wind: true,

    // Camera & Timeline
    playing: false,
    frame: 0,
    totalFrames: 600,
    camera: { ...tpl.cameras[0], target: [...tpl.cameras[0].target] },
    cameras: deepClone(tpl.cameras),
    keyframes: deepClone(tpl.keyframes),
    layers: deepClone(tpl.layers),
  };

  const history = [];
  const redoStack = [];
  const listeners = new Set();

  function emit(reason = "ui") {
    for (const fn of listeners) fn(state, reason);
  }

  function pushSnapshot() {
    history.push(
      deepClone({
        layers: state.layers,
        swatches: state.swatches,
        keyframes: state.keyframes,
        selectedLayerId: state.selectedLayerId,
      }),
    );
    if (history.length > 40) history.shift();
    redoStack.length = 0;
    state.dirty = true;
  }

  function undo() {
    if (!history.length) return;
    redoStack.push(
      deepClone({
        layers: state.layers,
        swatches: state.swatches,
        keyframes: state.keyframes,
        selectedLayerId: state.selectedLayerId,
      }),
    );
    const snap = history.pop();
    state.layers = snap.layers;
    state.swatches = snap.swatches;
    state.keyframes = snap.keyframes;
    state.selectedLayerId = snap.selectedLayerId;
    emit("scene");
  }

  function redo() {
    if (!redoStack.length) return;
    history.push(
      deepClone({
        layers: state.layers,
        swatches: state.swatches,
        keyframes: state.keyframes,
        selectedLayerId: state.selectedLayerId,
      }),
    );
    const snap = redoStack.pop();
    state.layers = snap.layers;
    state.swatches = snap.swatches;
    state.keyframes = snap.keyframes;
    state.selectedLayerId = snap.selectedLayerId;
    emit("scene");
  }

  function loadScene(sceneId) {
    const next = SCENE_CATALOG[sceneId];
    if (!next) return;
    const nextLook = PALETTE_LOOKS[next.palette];
    state.sceneId = next.id;
    state.sceneName = next.name;
    state.importedFnsp = null;
    state.selectedLayerId = null;
    state.dirty = false;
    state.paletteId = next.palette;
    state.swatches = [...nextLook.swatches];
    state.bgTop = nextLook.bgTop;
    state.bgBottom = nextLook.bgBottom;
    state.fogColor = nextLook.fogColor;
    state.cameras = deepClone(next.cameras);
    state.activeCameraId = next.cameras[0].id;
    state.camera = { ...next.cameras[0], target: [...next.cameras[0].target] };
    state.keyframes = deepClone(next.keyframes);
    state.layers = deepClone(next.layers);
    state.frame = 0;
    history.length = 0;
    redoStack.length = 0;
    emit("scene");
  }

  function setPaletteLook(paletteId) {
    const nextLook = PALETTE_LOOKS[paletteId];
    if (!nextLook) return;
    pushSnapshot();
    state.paletteId = paletteId;
    state.swatches = [...nextLook.swatches];
    state.bgTop = nextLook.bgTop;
    state.bgBottom = nextLook.bgBottom;
    state.fogColor = nextLook.fogColor;
    emit("scene");
  }

  function addPrimitive(type) {
    const spec = ADDABLE_PRIMITIVES.find((p) => p.type === type);
    if (!spec) return null;
    pushSnapshot();
    const n = state.layers.length + 1;
    const angle = n * 1.15;
    const dist = 0.75 + (n % 3) * 0.35;
    const layer = {
      id: `${type}-${Date.now().toString(36)}`,
      name: `${spec.label.toLowerCase()} ${n}`,
      type: spec.type,
      visible: true,
      position: [Number((Math.cos(angle) * dist).toFixed(2)), 0.05, Number((Math.sin(angle) * dist).toFixed(2))],
      rotation: [0, Number((angle % 6.28).toFixed(2)), 0],
      scale: [1, 1, 1],
      matId: spec.matId,
      accentMatId: spec.accentMatId,
      density: 1.0,
      params: deepClone(spec.params),
    };
    state.layers.push(layer);
    state.selectedLayerId = layer.id;
    state.tool = "move";
    emit("scene");
    return layer;
  }

  function deleteSelectedLayer() {
    if (!state.selectedLayerId) return;
    pushSnapshot();
    state.layers = state.layers.filter((l) => l.id !== state.selectedLayerId);
    state.selectedLayerId = null;
    emit("scene");
  }

  function duplicateSelectedLayer() {
    const src = state.layers.find((l) => l.id === state.selectedLayerId);
    if (!src) return;
    pushSnapshot();
    const copy = deepClone(src);
    copy.id = `${src.type}-${Date.now().toString(36)}`;
    copy.name = `${src.name} copy`;
    copy.position[0] = Number((copy.position[0] + 0.45).toFixed(2));
    state.layers.push(copy);
    state.selectedLayerId = copy.id;
    emit("scene");
  }

  function keyCameraAtCurrentFrame() {
    pushSnapshot();
    const f = Math.round(state.frame);
    const existing = state.keyframes.find((k) => Math.abs(k.frame - f) <= 4);
    const entry = {
      frame: f,
      yaw: Number(state.camera.yaw.toFixed(1)),
      pitch: Number(state.camera.pitch.toFixed(1)),
      distance: Number(state.camera.distance.toFixed(2)),
      target: state.camera.target.map((v) => Number(v.toFixed(2))),
    };
    if (existing) Object.assign(existing, entry);
    else state.keyframes.push(entry);
    state.keyframes.sort((a, b) => a.frame - b.frame);
    emit("timeline");
  }

  function deleteCameraKeyNearCurrentFrame() {
    const f = Math.round(state.frame);
    const idx = state.keyframes.findIndex((k) => Math.abs(k.frame - f) <= 10);
    if (idx < 0 || state.keyframes.length <= 1) return;
    pushSnapshot();
    state.keyframes.splice(idx, 1);
    emit("timeline");
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    state,
    emit,
    subscribe,
    pushSnapshot,
    undo,
    redo,
    loadScene,
    setPaletteLook,
    addPrimitive,
    deleteSelectedLayer,
    duplicateSelectedLayer,
    keyCameraAtCurrentFrame,
    deleteCameraKeyNearCurrentFrame,
  };
}

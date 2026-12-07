import {
  createSixModeRenderer,
  decodeFnsp,
  encodeFnsp,
  PALETTE_LOOKS,
  RENDER_MODES,
  sampleCameraKeyframes,
  SPLAT_PASSES,
} from "./core/index.js";
import { ADDABLE_PRIMITIVES, buildDualScene } from "./scenes/primitive_factory.js";
import { SCENE_CATALOG } from "./scenes/scene_catalog.js";
import { createEditorStore } from "./editor/editor_state.js";

const store = createEditorStore("cavern-shrine");
const { state } = store;

const canvas = document.getElementById("gl-canvas");
const stageEl = document.getElementById("viewport-stage");
const renderer = createSixModeRenderer(canvas);

let latestSplats = null;
let fpsSmoothed = 60;
let lastFrameTime = performance.now();
let elapsed = 0;

// --- Scene rebuild (dual Mesh + Surface Splats) ---
function rebuildSceneGeometry() {
  renderer.setPalette(state.swatches, state.bgTop, state.bgBottom, state.fogColor);
  if (state.importedFnsp) {
    latestSplats = state.importedFnsp.splats;
    renderer.setSceneData({
      meshGroup: null,
      splats: latestSplats,
      lights: [
        { position: [0, 1.4, 0.8], color: "#6ce8df", power: 1.2 },
        { position: [-1.0, 1.8, -0.5], color: "#ffb347", power: 1.1 },
      ],
    });
    return;
  }
  const built = buildDualScene(state.layers, state.swatches, state.sceneId === "cavern-shrine" ? 2313 : 4201);
  latestSplats = built.splats;
  renderer.setSceneData(built);
}

// --- Helper: Slider builder ---
function mountSliders(container, specs) {
  container.innerHTML = "";
  for (const spec of specs) {
    const row = document.createElement("div");
    row.className = "slider-row";

    const label = document.createElement("label");
    label.textContent = spec.label;

    const input = document.createElement("input");
    input.type = "range";
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step);
    input.value = String(spec.get());

    const val = document.createElement("span");
    val.className = "slider-val";
    val.textContent = spec.fmt ? spec.fmt(spec.get()) : String(spec.get());

    input.addEventListener("input", () => {
      const v = parseFloat(input.value);
      spec.set(v);
      val.textContent = spec.fmt ? spec.fmt(v) : String(v);
      if (spec.rebuild) rebuildSceneGeometry();
    });

    row.append(label, input, val);
    container.appendChild(row);
  }
}

// --- UI Renderers ---
function renderSceneSelect() {
  const sel = document.getElementById("scene-select");
  sel.innerHTML = "";
  for (const s of Object.values(SCENE_CATALOG)) {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = s.name;
    opt.selected = s.id === state.sceneId;
    sel.appendChild(opt);
  }
}

function renderModeBar() {
  const bar = document.getElementById("mode-bar");
  bar.innerHTML = "";
  for (const m of RENDER_MODES) {
    const btn = document.createElement("button");
    btn.className = `mode-btn${state.mode === m.id ? " active" : ""}`;
    btn.textContent = m.short;
    btn.title = `${m.label} — ${m.summary}`;
    btn.addEventListener("click", () => {
      state.mode = m.id;
      if (!m.usesSplats) state.breakdown = false;
      store.emit("ui");
    });
    bar.appendChild(btn);
  }
  const activeMode = RENDER_MODES.find((m) => m.id === state.mode);
  document.getElementById("mode-caption").textContent = activeMode
    ? `${activeMode.label} — ${activeMode.summary}`
    : "";
}

function renderPassPills() {
  const wrap = document.getElementById("pass-pills");
  wrap.innerHTML = "";
  for (const p of SPLAT_PASSES) {
    const btn = document.createElement("button");
    btn.className = `pass-pill${!state.breakdown && state.pass === p.id ? " active" : ""}`;
    btn.textContent = p.label;
    btn.addEventListener("click", () => {
      state.pass = p.id;
      state.breakdown = false;
      store.emit("ui");
    });
    wrap.appendChild(btn);
  }
  document.getElementById("btn-breakdown").classList.toggle("active", state.breakdown);
}

function renderOutliner() {
  document.getElementById("dirty-badge").textContent = state.importedFnsp
    ? "FNSP"
    : state.dirty
      ? "Edited"
      : "Live";

  const camList = document.getElementById("camera-list");
  camList.innerHTML = "";
  for (const c of state.cameras) {
    const row = document.createElement("div");
    row.className = `tree-item${state.activeCameraId === c.id ? " active" : ""}`;
    row.innerHTML = `<span class="tree-name">${c.name}</span><span class="icon-btn">🎥</span>`;
    row.addEventListener("click", () => {
      state.activeCameraId = c.id;
      state.playing = false;
      state.camera = { ...c, target: [...c.target] };
      store.emit("ui");
    });
    camList.appendChild(row);
  }

  const layerList = document.getElementById("layer-list");
  layerList.innerHTML = "";
  if (state.importedFnsp) {
    const item = document.createElement("div");
    item.className = "tree-item active";
    item.innerHTML = `<span class="tree-name">${state.importedFnsp.name}</span><span class="icon-btn">✦</span>`;
    layerList.appendChild(item);
    return;
  }

  for (const l of state.layers) {
    const row = document.createElement("div");
    row.className = `tree-item${state.selectedLayerId === l.id ? " active" : ""}${!l.visible ? " dimmed" : ""}`;

    const name = document.createElement("span");
    name.className = "tree-name";
    name.textContent = l.name;

    const actions = document.createElement("div");
    actions.className = "tree-actions";

    const focusBtn = document.createElement("button");
    focusBtn.className = "icon-btn";
    focusBtn.title = "Focus camera on object";
    focusBtn.textContent = "◎";
    focusBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      state.camera.target = [...l.position];
      state.camera.distance = 4.2;
      store.emit("ui");
    });

    const eyeBtn = document.createElement("button");
    eyeBtn.className = "icon-btn";
    eyeBtn.title = "Toggle visibility";
    eyeBtn.textContent = l.visible ? "👁" : "—";
    eyeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      store.pushSnapshot();
      l.visible = !l.visible;
      store.emit("scene");
    });

    actions.append(focusBtn, eyeBtn);
    row.append(name, actions);
    row.addEventListener("click", () => {
      state.selectedLayerId = state.selectedLayerId === l.id ? null : l.id;
      store.emit("ui");
    });
    layerList.appendChild(row);
  }
}

function renderPaletteGrid() {
  const lookSel = document.getElementById("ctrl-look");
  lookSel.innerHTML = "";
  for (const [id, look] of Object.entries(PALETTE_LOOKS)) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = look.name;
    opt.selected = id === state.paletteId;
    lookSel.appendChild(opt);
  }

  const grid = document.getElementById("palette-grid");
  const picker = document.getElementById("swatch-picker");
  grid.innerHTML = "";
  state.swatches.forEach((hex, idx) => {
    const cell = document.createElement("button");
    cell.className = "swatch-cell";
    cell.style.background = hex;
    cell.title = `Swatch #${idx} (${hex}) — click to edit`;
    cell.addEventListener("click", () => {
      picker.value = hex;
      picker.oninput = () => {
        state.swatches[idx] = picker.value;
        cell.style.background = picker.value;
        rebuildSceneGeometry();
      };
      picker.click();
    });
    grid.appendChild(cell);
  });
}

function renderSelectedObjectInspector() {
  const sec = document.getElementById("sec-object");
  const body = document.getElementById("object-controls");
  const layer = state.layers.find((l) => l.id === state.selectedLayerId);
  if (!layer || state.importedFnsp) {
    sec.classList.add("hidden");
    return;
  }
  sec.classList.remove("hidden");
  mountSliders(body, [
    { label: "pos X", min: -2.4, max: 2.4, step: 0.05, get: () => layer.position[0], set: (v) => (layer.position[0] = v), fmt: (v) => v.toFixed(2), rebuild: true },
    { label: "pos Y", min: -0.5, max: 2.4, step: 0.05, get: () => layer.position[1], set: (v) => (layer.position[1] = v), fmt: (v) => v.toFixed(2), rebuild: true },
    { label: "pos Z", min: -2.4, max: 2.4, step: 0.05, get: () => layer.position[2], set: (v) => (layer.position[2] = v), fmt: (v) => v.toFixed(2), rebuild: true },
    { label: "rot Y", min: -3.14, max: 3.14, step: 0.05, get: () => layer.rotation[1], set: (v) => (layer.rotation[1] = v), fmt: (v) => `${Math.round((v * 180) / Math.PI)}°`, rebuild: true },
    { label: "scale", min: 0.35, max: 2.2, step: 0.05, get: () => layer.scale[0], set: (v) => (layer.scale = [v, v, v]), fmt: (v) => v.toFixed(2), rebuild: true },
    { label: "density", min: 0.3, max: 2.0, step: 0.1, get: () => layer.density, set: (v) => (layer.density = v), fmt: (v) => v.toFixed(1), rebuild: true },
    { label: "swatch ID", min: 0, max: 23, step: 1, get: () => layer.matId, set: (v) => (layer.matId = Math.round(v)), fmt: (v) => `#${Math.round(v)}`, rebuild: true },
  ]);

  const btnRow = document.createElement("div");
  btnRow.className = "obj-btn-row";
  const dupBtn = document.createElement("button");
  dupBtn.className = "btn-tl";
  dupBtn.style.flex = "1";
  dupBtn.textContent = "Duplicate";
  dupBtn.onclick = () => store.duplicateSelectedLayer();
  const delBtn = document.createElement("button");
  delBtn.className = "btn-danger";
  delBtn.textContent = "Delete";
  delBtn.onclick = () => store.deleteSelectedLayer();
  btnRow.append(dupBtn, delBtn);
  body.appendChild(btnRow);
}

function renderInspectorSliders() {
  mountSliders(document.getElementById("output-sliders"), [
    { label: "splat density", min: 0.15, max: 1.0, step: 0.05, get: () => state.splatDensity, set: (v) => (state.splatDensity = v), fmt: (v) => v.toFixed(2) },
    { label: "dot size", min: 0.45, max: 2.2, step: 0.05, get: () => state.dotSize, set: (v) => (state.dotSize = v), fmt: (v) => v.toFixed(2) },
    { label: "softness", min: 0.0, max: 1.0, step: 0.05, get: () => state.softness, set: (v) => (state.softness = v), fmt: (v) => v.toFixed(2) },
    { label: "dither", min: 0.0, max: 1.0, step: 0.05, get: () => state.dither, set: (v) => (state.dither = v), fmt: (v) => v.toFixed(2) },
    { label: "outline", min: 0.0, max: 1.0, step: 0.05, get: () => state.outline, set: (v) => (state.outline = v), fmt: (v) => v.toFixed(2) },
  ]);

  mountSliders(document.getElementById("colour-sliders"), [
    { label: "exposure", min: -0.8, max: 0.8, step: 0.05, get: () => state.exposure, set: (v) => (state.exposure = v), fmt: (v) => v.toFixed(2) },
    { label: "contrast", min: 0.7, max: 1.5, step: 0.05, get: () => state.contrast, set: (v) => (state.contrast = v), fmt: (v) => v.toFixed(2) },
    { label: "saturation", min: 0.2, max: 1.6, step: 0.05, get: () => state.saturation, set: (v) => (state.saturation = v), fmt: (v) => v.toFixed(2) },
  ]);

  mountSliders(document.getElementById("light-sliders"), [
    { label: "sun angle", min: -180, max: 180, step: 2, get: () => state.sunAngle, set: (v) => (state.sunAngle = v), fmt: (v) => `${Math.round(v)}°` },
    { label: "sun height", min: 10, max: 85, step: 1, get: () => state.sunHeight, set: (v) => (state.sunHeight = v), fmt: (v) => `${Math.round(v)}°` },
    { label: "ambient", min: 0.05, max: 0.65, step: 0.02, get: () => state.ambient, set: (v) => (state.ambient = v), fmt: (v) => v.toFixed(2) },
    { label: "skylight", min: 0.05, max: 0.85, step: 0.02, get: () => state.skylight, set: (v) => (state.skylight = v), fmt: (v) => v.toFixed(2) },
  ]);

  mountSliders(document.getElementById("atmo-sliders"), [
    { label: "fog density", min: 0.0, max: 1.0, step: 0.05, get: () => state.fogDensity, set: (v) => (state.fogDensity = v), fmt: (v) => v.toFixed(2) },
    { label: "glow strength", min: 0.0, max: 0.9, step: 0.05, get: () => state.glow, set: (v) => (state.glow = v), fmt: (v) => v.toFixed(2) },
  ]);
}

function renderTimeline() {
  const ruler = document.getElementById("timeline-ruler");
  const lanes = document.getElementById("timeline-lanes");
  ruler.innerHTML = "";
  for (let f = 0; f <= state.totalFrames; f += 60) {
    const tick = document.createElement("span");
    tick.className = "ruler-tick";
    tick.style.left = `${(f / state.totalFrames) * 100}%`;
    if (f === 0) tick.style.transform = "translateX(2px)";
    else if (f === state.totalFrames) tick.style.transform = "translateX(calc(-100% - 4px))";
    tick.textContent = String(f);
    ruler.appendChild(tick);
  }
  lanes.innerHTML = "";
  for (let laneIdx = 0; laneIdx < 4; laneIdx++) {
    const lane = document.createElement("div");
    lane.className = "timeline-lane";
    for (const k of state.keyframes) {
      const dot = document.createElement("span");
      dot.className = `key-dot${Math.abs(k.frame - state.frame) <= 4 ? " active" : ""}`;
      dot.style.left = `${(k.frame / state.totalFrames) * 100}%`;
      lane.appendChild(dot);
    }
    lanes.appendChild(lane);
  }
  updatePlayheadUI();
}

function updatePlayheadUI() {
  document.getElementById("frame-readout").textContent = `${Math.round(state.frame)} / ${state.totalFrames}`;
  document.getElementById("timeline-playhead").style.left = `${(state.frame / state.totalFrames) * 100}%`;
  document.getElementById("btn-play").textContent = state.playing ? "Pause" : "Play";
}

function renderAddMenu() {
  const grid = document.getElementById("add-grid");
  grid.innerHTML = "";
  for (const spec of ADDABLE_PRIMITIVES) {
    const btn = document.createElement("button");
    btn.className = "add-item-btn";
    btn.textContent = `+ ${spec.label}`;
    btn.addEventListener("click", () => {
      store.addPrimitive(spec.type);
      document.getElementById("add-popover").classList.add("hidden");
    });
    grid.appendChild(btn);
  }
}

function renderTelemetry(stats) {
  const modeInfo = RENDER_MODES.find((m) => m.id === state.mode) || RENDER_MODES[0];
  const hud = document.getElementById("telemetry-hud");
  hud.innerHTML = `
    <div class="hud-row"><span class="hud-key">MODE</span><span class="hud-val">${modeInfo.short} (${modeInfo.badge})</span></div>
    <div class="hud-row"><span class="hud-key">FPS</span><span class="hud-val">${Math.round(fpsSmoothed)} fps</span></div>
    <div class="hud-row"><span class="hud-key">INTERNAL RES</span><span class="hud-val">${stats.internalWidth}×${stats.internalHeight} (×${stats.renderScale})</span></div>
    <div class="hud-row"><span class="hud-key">SPLATS</span><span class="hud-val">${stats.activeSplats.toLocaleString()}</span></div>
    <div class="hud-row"><span class="hud-key">TRIANGLES</span><span class="hud-val">${Math.round(stats.triangles).toLocaleString()}</span></div>
    <div class="hud-row"><span class="hud-key">DRAW CALLS</span><span class="hud-val">${stats.drawCalls}</span></div>
    <div class="hud-row"><span class="hud-key">VR/MR STEREO</span><span class="hud-val ${modeInfo.xrSafe ? "hud-safe-yes" : "hud-safe-no"}">${modeInfo.xrSafe ? "YES · Native 3D" : "NO · 2D Screen Grid"}</span></div>
  `;
}

// --- Wiring Events ---
document.getElementById("scene-select").addEventListener("change", (e) => store.loadScene(e.target.value));
document.getElementById("ctrl-res").addEventListener("change", (e) => {
  state.resolutionHeight = parseInt(e.target.value, 10);
});
document.getElementById("ctrl-look").addEventListener("change", (e) => store.setPaletteLook(e.target.value));

document.getElementById("btn-undo").addEventListener("click", () => store.undo());
document.getElementById("btn-redo").addEventListener("click", () => store.redo());
document.getElementById("btn-breakdown").addEventListener("click", () => {
  if (state.mode !== "splat-mrt" && state.mode !== "splat-xr") state.mode = "splat-mrt";
  state.breakdown = !state.breakdown;
  store.emit("ui");
});

const addPopover = document.getElementById("add-popover");
const toggleAdd = () => addPopover.classList.toggle("hidden");
document.getElementById("btn-add-pop").addEventListener("click", toggleAdd);
document.getElementById("btn-add-layer").addEventListener("click", toggleAdd);

document.querySelectorAll("[data-tool]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.tool = btn.dataset.tool;
    document.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === state.tool));
  });
});

// Timeline controls
document.getElementById("btn-play").addEventListener("click", () => {
  state.playing = !state.playing;
  updatePlayheadUI();
});
document.getElementById("btn-key-cam").addEventListener("click", () => store.keyCameraAtCurrentFrame());
document.getElementById("btn-del-key").addEventListener("click", () => store.deleteCameraKeyNearCurrentFrame());

const tlWrap = document.getElementById("timeline-canvas-wrap");
let scrubbing = false;
function scrubToPointer(clientX) {
  const rect = tlWrap.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  state.frame = ratio * state.totalFrames;
  const sampled = sampleCameraKeyframes(state.keyframes, state.frame);
  if (sampled) state.camera = sampled;
  updatePlayheadUI();
}
tlWrap.addEventListener("pointerdown", (e) => {
  scrubbing = true;
  state.playing = false;
  scrubToPointer(e.clientX);
});
window.addEventListener("pointermove", (e) => {
  if (scrubbing) scrubToPointer(e.clientX);
});
window.addEventListener("pointerup", () => {
  scrubbing = false;
});

// Exports: PNG, FNSP v1 (.splat.bin), Scene JSON
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.getElementById("btn-export-png").addEventListener("click", () => {
  canvas.toBlob((blob) => blob && downloadBlob(blob, `${state.sceneName}-${state.mode}.png`));
});

document.getElementById("btn-export-fnsp").addEventListener("click", () => {
  if (!latestSplats || !latestSplats.header.count) return;
  const buf = encodeFnsp({
    positions: latestSplats.positions,
    normals: latestSplats.normals,
    colors: latestSplats.colors,
    ao: latestSplats.ao,
    emissive: latestSplats.emissive,
    materialIds: latestSplats.materialIds,
    radii: latestSplats.radii,
    materials: latestSplats.header.materials,
  });
  downloadBlob(new Blob([buf], { type: "application/octet-stream" }), `${state.sceneName}.splat.bin`);
});

document.getElementById("btn-export-json").addEventListener("click", () => {
  const payload = {
    name: state.sceneName,
    paletteId: state.paletteId,
    swatches: state.swatches,
    layers: state.layers,
    keyframes: state.keyframes,
  };
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), `${state.sceneName}.scene.json`);
});

// FNSP Import (button + drag-and-drop)
async function handleFnspFile(file) {
  const buf = await file.arrayBuffer();
  const decoded = decodeFnsp(buf);
  state.importedFnsp = { name: file.name, splats: decoded };
  state.sceneName = file.name.replace(/\.(splat\.)?bin$/i, "");
  state.mode = "splat-mrt";
  state.camera = { yaw: 38, pitch: 26, distance: 5.8, target: [0, 0.9, 0] };
  store.emit("scene");
}

document.getElementById("file-import-fnsp").addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  if (f) handleFnspFile(f).catch((err) => alert(err.message));
});

const dropOverlay = document.getElementById("drop-overlay");
stageEl.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropOverlay.classList.remove("hidden");
});
stageEl.addEventListener("dragleave", () => dropOverlay.classList.add("hidden"));
stageEl.addEventListener("drop", (e) => {
  e.preventDefault();
  dropOverlay.classList.add("hidden");
  const f = e.dataTransfer?.files?.[0];
  if (f) handleFnspFile(f).catch((err) => alert(err.message));
});

// Viewport Orbit & Selected Layer Transform Drag
let dragging = false;
let lastPtr = { x: 0, y: 0 };
canvas.addEventListener("pointerdown", (e) => {
  dragging = true;
  lastPtr = { x: e.clientX, y: e.clientY };
  addPopover.classList.add("hidden");
  if (state.tool !== "orbit" && state.selectedLayerId) store.pushSnapshot();
});
window.addEventListener("pointermove", (e) => {
  if (!dragging) return;
  const dx = e.clientX - lastPtr.x;
  const dy = e.clientY - lastPtr.y;
  lastPtr = { x: e.clientX, y: e.clientY };

  const sel = state.layers.find((l) => l.id === state.selectedLayerId);
  if (sel && state.tool === "move") {
    sel.position[0] = Number((sel.position[0] + dx * 0.012).toFixed(3));
    sel.position[2] = Number((sel.position[2] + dy * 0.012).toFixed(3));
    rebuildSceneGeometry();
    renderSelectedObjectInspector();
  } else if (sel && state.tool === "rotate") {
    sel.rotation[1] = Number((sel.rotation[1] + dx * 0.02).toFixed(3));
    rebuildSceneGeometry();
    renderSelectedObjectInspector();
  } else if (sel && state.tool === "scale") {
    const next = Math.max(0.3, Math.min(2.4, sel.scale[0] + (dx - dy) * 0.008));
    sel.scale = [Number(next.toFixed(3)), Number(next.toFixed(3)), Number(next.toFixed(3))];
    rebuildSceneGeometry();
    renderSelectedObjectInspector();
  } else {
    state.playing = false;
    state.camera.yaw -= dx * 0.36;
    state.camera.pitch = Math.max(8, Math.min(80, state.camera.pitch + dy * 0.28));
  }
});
window.addEventListener("pointerup", () => {
  dragging = false;
});
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    state.camera.distance = Math.max(2.2, Math.min(14, state.camera.distance + e.deltaY * 0.005));
  },
  { passive: false },
);

// Keyboard shortcuts
window.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    e.shiftKey ? store.redo() : store.undo();
  } else if (e.key === " ") {
    if (document.activeElement?.tagName !== "INPUT") {
      e.preventDefault();
      state.playing = !state.playing;
      updatePlayheadUI();
    }
  } else if (e.key >= "1" && e.key <= "7") {
    const m = RENDER_MODES[parseInt(e.key, 10) - 1];
    if (m) {
      state.mode = m.id;
      if (!m.usesSplats) state.breakdown = false;
      store.emit("ui");
    }
  }
});

// Store subscription
store.subscribe((_s, reason) => {
  if (reason === "scene") {
    rebuildSceneGeometry();
    renderSceneSelect();
    renderPaletteGrid();
    renderInspectorSliders();
  }
  renderModeBar();
  renderPassPills();
  renderOutliner();
  renderSelectedObjectInspector();
  renderTimeline();
});

// Initial mount
function handleResize() {
  const rect = stageEl.getBoundingClientRect();
  renderer.resize(rect.width, rect.height);
}
window.addEventListener("resize", handleResize);
handleResize();
renderAddMenu();
rebuildSceneGeometry();
renderSceneSelect();
renderModeBar();
renderPassPills();
renderOutliner();
renderPaletteGrid();
renderInspectorSliders();
renderTimeline();

// Expose clean debug/automation hook for headless verification & screenshots
window.__PIXEL_3D_LAB__ = {
  store,
  setMode: (id) => {
    state.mode = id;
    state.breakdown = false;
    store.emit("ui");
  },
  setBreakdown: (on) => {
    state.mode = "splat-mrt";
    state.breakdown = Boolean(on);
    store.emit("ui");
  },
  loadScene: (id) => store.loadScene(id),
  getStats: () => ({
    mode: state.mode,
    splatCount: latestSplats?.header?.count || 0,
    layers: state.layers.length,
  }),
};

// Main 60Hz loop
let hudTick = 0;
function tick(now) {
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;
  elapsed += dt;
  if (dt > 0.001) fpsSmoothed = fpsSmoothed * 0.9 + (1 / dt) * 0.1;

  if (state.playing) {
    state.frame = (state.frame + dt * 60) % state.totalFrames;
    const sampled = sampleCameraKeyframes(state.keyframes, state.frame);
    if (sampled) state.camera = sampled;
    updatePlayheadUI();
  }

  const stats = renderer.render({
    mode: state.mode,
    pass: state.pass,
    breakdown: state.breakdown,
    resolutionHeight: state.resolutionHeight,
    splatDensity: state.splatDensity,
    dotSize: state.dotSize,
    softness: state.softness,
    dither: state.dither,
    outline: state.outline,
    sunAngle: state.sunAngle,
    sunHeight: state.sunHeight,
    ambient: state.ambient,
    skylight: state.skylight,
    fogDensity: state.fogDensity,
    glow: state.glow,
    exposure: state.exposure,
    contrast: state.contrast,
    saturation: state.saturation,
    time: elapsed,
    wind: state.wind,
    camera: state.camera,
  });

  if (hudTick++ % 8 === 0) renderTelemetry(stats);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

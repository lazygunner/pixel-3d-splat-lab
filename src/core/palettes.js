/**
 * Curated pixel-art palette looks & per-material 5-step cool-to-warm ramp generator.
 */

export const PALETTE_LOOKS = {
  "cavern-glow": {
    name: "Cavern Glow",
    bgTop: "#0a111a",
    bgBottom: "#142230",
    fogColor: "#0e1a26",
    swatches: [
      "#131c29", // 0 deep cave slate
      "#233347", // 1 cliff stone
      "#364d63", // 2 weathered masonry
      "#4f6a7d", // 3 highlighted rock
      "#25453d", // 4 deep moss
      "#3f755a", // 5 lush moss
      "#6db876", // 6 sunlit foliage
      "#4d382c", // 7 dark timber
      "#7d5a42", // 8 warm wood
      "#b58a60", // 9 brass / sand
      "#e2bf85", // 10 warm lantern glow
      "#ffefc2", // 11 lantern core
      "#1d5f78", // 12 deep water teal
      "#43b3cf", // 13 cyan bioluminescence
      "#8ef0ff", // 14 cyan core
      "#6f429c", // 15 violet mushroom
      "#b478e8", // 16 violet glow
      "#f2c2ff", // 17 violet highlight
      "#8a3b3b", // 18 rust / oxblood
      "#d97548", // 19 amber mushroom
      "#dce6ed", // 20 spirit ivory
      "#1a2530", // 21 dark iron
      "#596c7a", // 22 steel trim
      "#94a8b5", // 23 light concrete
    ],
  },
  "bureau-enamel": {
    name: "Bureau Enamel",
    bgTop: "#091111",
    bgBottom: "#152321",
    fogColor: "#0f1b1a",
    swatches: [
      "#0d1517",
      "#1c2c29",
      "#263b36",
      "#3a574f",
      "#2b473a",
      "#4e7a5d",
      "#79a87e",
      "#4f3e2e",
      "#7e6448",
      "#b89c69",
      "#e2c484",
      "#fbf3da",
      "#184d52",
      "#339994",
      "#6ce8df",
      "#5b4266",
      "#8c639c",
      "#d7b8e6",
      "#8d382f",
      "#ffb347",
      "#eee4cc",
      "#242b30",
      "#4c5863",
      "#94a1a8",
    ],
  },
  "amber-depot": {
    name: "Amber Depot",
    bgTop: "#110d0b",
    bgBottom: "#241914",
    fogColor: "#1a1310",
    swatches: [
      "#1a1412",
      "#302420",
      "#4a3830",
      "#6b5347",
      "#2d3d28",
      "#4f693c",
      "#86a355",
      "#4d2f22",
      "#7d4a32",
      "#b37749",
      "#e8a454",
      "#ffe2a8",
      "#1e4552",
      "#3e8ca3",
      "#7ee2ff",
      "#5c3645",
      "#9c5269",
      "#e89db3",
      "#993829",
      "#f28430",
      "#ede3d5",
      "#242120",
      "#57504c",
      "#99908a",
    ],
  },
  "gameboy-4": {
    name: "GameBoy 4",
    bgTop: "#0f380f",
    bgBottom: "#1c4a1c",
    fogColor: "#0f380f",
    swatches: Array.from({ length: 24 }, (_, i) => {
      const ramp = ["#0f380f", "#306230", "#8bac0f", "#9bbc0f"];
      return ramp[i % 4];
    }),
  },
  "obra-1bit": {
    name: "Obra 1-Bit",
    bgTop: "#1b1c17",
    bgBottom: "#24261f",
    fogColor: "#1b1c17",
    swatches: Array.from({ length: 24 }, (_, i) => (i % 3 === 0 ? "#24261f" : "#e5e3c8")),
  },
};

export function hexToRgb01(hex) {
  const clean = hex.replace("#", "");
  const num = parseInt(clean, 16);
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

export function hexToRgb255(hex) {
  const clean = hex.replace("#", "");
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgb01ToHex([r, g, b]) {
  const c = (v) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/**
 * Builds a 32x8 RGBA Uint8Array lookup texture where each column is a material ID
 * and rows 0..4 hold cool-shadow to warm-highlight 5-step tonal ramps.
 */
export function buildRampTextureData(swatches) {
  const data = new Uint8Array(32 * 8 * 4);
  const gains = [0.46, 0.7, 0.96, 1.15, 1.34];
  for (let id = 0; id < 32; id++) {
    const hex = swatches[id] || swatches[id % swatches.length] || "#7a8c84";
    const base = hexToRgb01(hex);
    for (let row = 0; row < 8; row++) {
      const level = Math.min(row, 4);
      const warmth = (level - 2) * 0.015;
      const offset = (row * 32 + id) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const val = base[ch] * gains[level] + warmth * (1 - ch);
        data[offset + ch] = Math.round(255 * Math.max(0, Math.min(1, val)));
      }
      data[offset + 3] = 255;
    }
  }
  return data;
}

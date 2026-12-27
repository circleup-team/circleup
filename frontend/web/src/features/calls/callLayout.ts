/** Where the tiles of a call go. Plain numbers in pixels, so a tile keeps its element when the layout changes. */

export interface TileRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface StageLayout {
  /** One per tile, in the same order; null when a small tile next to the speaker has no room. */
  tiles: (TileRect | null)[];
  /** Height of all tiles together; more than the stage's when a big group has to scroll. */
  height: number;
}

const GAP = 8;
/** Smaller than this nobody is recognisable: the grid scrolls instead. */
const MIN_TILE = 110;

const clamp = (min: number, value: number, max: number) => Math.min(max, Math.max(min, value));

/** Your own preview in the bottom right corner: upright on an upright stage, like the camera itself. */
export function selfTile(width: number, height: number): TileRect {
  const upright = height > width;
  const w = Math.round(upright ? clamp(84, width * 0.27, 130) : clamp(110, width * 0.18, 220));
  const h = Math.round(upright ? (w * 4) / 3 : (w * 3) / 4);
  return { left: width - w - GAP, top: height - h - GAP, width: w, height: h };
}

/** Everyone the same size, in the number of columns that leaves the most picture. */
export function gridLayout(count: number, width: number, height: number): StageLayout {
  if (count <= 0 || width <= 0 || height <= 0) return { tiles: [], height: Math.max(0, height) };
  const maxColumns = Math.max(1, Math.min(count, Math.floor((width + GAP) / (MIN_TILE + GAP))));
  let best = { columns: 1, score: -1 };
  for (let columns = 1; columns <= maxColumns; columns += 1) {
    const rows = Math.ceil(count / columns);
    const w = (width - GAP * (columns - 1)) / columns;
    const h = Math.max(MIN_TILE, (height - GAP * (rows - 1)) / rows);
    // What is left of a camera picture between 16:9 and 3:4 in a tile of this shape.
    const fits = rows * h + GAP * (rows - 1) <= height + 1;
    const score = (Math.min(w, (h * 16) / 9) * Math.min(h, (w * 4) / 3)) / (fits ? 1 : 1e6);
    if (score > best.score) best = { columns, score };
  }
  const { columns } = best;
  const rows = Math.ceil(count / columns);
  const w = (width - GAP * (columns - 1)) / columns;
  const h = Math.max(count === 1 ? 0 : MIN_TILE, (height - GAP * (rows - 1)) / rows);
  const tiles = Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / columns);
    const inRow = row === rows - 1 ? count - row * columns : columns;
    const indent = (width - (inRow * w + (inRow - 1) * GAP)) / 2;
    return { left: indent + (index % columns) * (w + GAP), top: row * (h + GAP), width: w, height: h };
  });
  return { tiles, height: rows * h + GAP * (rows - 1) };
}

/** One tile large; the others small beside it, leaving the corner to your own preview. */
export function speakerLayout(count: number, main: number, width: number, height: number): StageLayout {
  if (count <= 1 || main < 0 || main >= count) return gridLayout(count, width, height);
  const self = selfTile(width, height);
  const upright = height > width;
  const step = (upright ? self.width : self.height) + GAP;
  const room = upright ? self.left - GAP : self.top - GAP;
  const visible = Math.max(0, Math.floor((room + GAP) / step));
  let small = 0;
  const tiles = Array.from({ length: count }, (_, index): TileRect | null => {
    if (index === main) {
      return upright
        ? { left: 0, top: 0, width, height: self.top - GAP }
        : { left: 0, top: 0, width: self.left - GAP, height };
    }
    const place = small;
    small += 1;
    if (place >= visible) return null;
    return upright
      ? { left: place * step, top: self.top, width: self.width, height: self.height }
      : { left: self.left, top: place * step, width: self.width, height: self.height };
  });
  return { tiles, height };
}

/** You large, and whoever had that place (`main`) in your corner; the others stay where they are. */
export function selfLarge(count: number, main: number, width: number, height: number): StageLayout & { self: TileRect } {
  const layout = speakerLayout(count, main, width, height);
  const tiles = layout.tiles.map((tile, index) => (index === main ? selfTile(width, height) : tile));
  return { tiles, height, self: layout.tiles[main] ?? { left: 0, top: 0, width, height } };
}

/** How long someone has to talk before they are shown large, so a cough does not move the picture. */
export const SPEAKER_SWITCH_MS = 600;
/** How long after the last word everyone is shown the same size again. */
export const SPEAKER_HOLD_MS = 5000;

/**
 * Who to show large next, and after how long. {@code speaking} is loudest first. Whoever is shown
 * stays while they talk; null means nothing changes.
 */
export function nextSpeaker(
  current: string | null,
  speaking: readonly string[],
  others: readonly string[],
): { id: string | null; afterMs: number } | null {
  if (current && !others.includes(current)) return { id: null, afterMs: 0 };
  const talking = speaking.filter((id) => others.includes(id));
  if (current && talking.includes(current)) return null;
  if (talking.length > 0) return { id: talking[0]!, afterMs: SPEAKER_SWITCH_MS };
  return current ? { id: null, afterMs: SPEAKER_HOLD_MS } : null;
}

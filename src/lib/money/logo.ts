// Bank logos: some (Target) fill their square to the edge, so the rounded tile clips them.
// Those get an inset; logos that already carry their own margin are left as they are.

/** Ink on the image's border: an opaque pixel that isn't near-white, on more than `share` of the border. */
export function touchesEdge(rgba: Uint8ClampedArray, w: number, h: number, share = 0.05) {
  let ink = 0, total = 0
  const at = (x: number, y: number) => {
    const i = (y * w + x) * 4
    total++
    if (rgba[i + 3] > 40 && !(rgba[i] > 235 && rgba[i + 1] > 235 && rgba[i + 2] > 235)) ink++
  }
  for (let x = 0; x < w; x++) { at(x, 0); at(x, h - 1) }
  for (let y = 1; y < h - 1; y++) { at(0, y); at(w - 1, y) }
  return total > 0 && ink / total > share
}

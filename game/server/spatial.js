// They Drown — M5 streaming: uniform spatial hash grid.
// Zero dependencies, plain ESM. The grid only NARROWS interest queries to a
// local cell neighborhood — it never decides inclusion itself. Callers MUST
// still apply the exact Euclidean distance test to the returned candidates,
// so results are bit-identical to a brute-force O(N) scan.
export class SpatialGrid {
  // cell: grid cell size in world meters. Default 800 = the snapshot interest
  // radius, so an 800m query touches a 3x3 neighborhood.
  constructor(cell = 800) {
    this.cell = cell > 0 ? cell : 800;
    this.cells = new Map(); // cell key -> array of entries { id, x, z, obj }
  }

  clear() { this.cells.clear(); }

  // Cell key: offset both coords to keep them positive, then pack into one
  // number (numeric Map keys avoid string concat per insert). Valid for any
  // |cell coord| < 2^20 — far beyond this map's ~±4000m extent.
  _key(cx, cz) { return (cx + 1048576) * 2097152 + (cz + 1048576); }

  insert(id, x, z, obj = null) {
    const c = this.cell;
    const k = this._key(Math.floor(x / c), Math.floor(z / c));
    let arr = this.cells.get(k);
    if (!arr) { arr = []; this.cells.set(k, arr); }
    arr.push({ id, x, z, obj });
  }

  // Candidate entries from every cell overlapping the query circle's bounding
  // box — a SUPERSET of the true radius (the neighborhood widens automatically
  // when r > cell). Filter with the exact distance test at the call site.
  queryRadius(x, z, r) {
    const c = this.cell;
    const x0 = Math.floor((x - r) / c), x1 = Math.floor((x + r) / c);
    const z0 = Math.floor((z - r) / c), z1 = Math.floor((z + r) / c);
    const out = [];
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const arr = this.cells.get(this._key(cx, cz));
        if (arr) for (let i = 0; i < arr.length; i++) out.push(arr[i]);
      }
    }
    return out;
  }
}
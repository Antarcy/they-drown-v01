// WS-M7A geometry pre-check for the M7 suite adaptation (throwaway).
import { spawnPoint, pointAtWeight, zoneAt, ISLANDS, CORNERS, MAP, buyPrice, sellPrice } from '../../game/shared/world.js';
const p = (o) => `(${o.x.toFixed(1)}, ${o.z.toFixed(1)})`;
const s = pointAtWeight(0, 0.8336), e = pointAtWeight(0, 0.8332);
console.log('q0Start', p(s), JSON.stringify(zoneAt(s.x, s.z)));
console.log('q0End  ', p(e), JSON.stringify(zoneAt(e.x, e.z)));
console.log('q0 sail dist', Math.hypot(e.x - s.x, e.z - s.z).toFixed(1), 'm');
const q2 = pointAtWeight(2, 18.5 / 24);
console.log('q2pt   ', p(q2), JSON.stringify(zoneAt(q2.x, q2.z)));
const sp = spawnPoint(0);
console.log('spawn0 ', p(sp), JSON.stringify(zoneAt(sp.x, sp.z)));
const isl0 = ISLANDS[0];
console.log('isl0   ', p(isl0), 'r=' + isl0.r, 'zone=' + isl0.zone, 'priceMod=' + isl0.priceMod);
console.log('spawn->isl0 dist', Math.hypot(sp.x - isl0.x, sp.z - isl0.z).toFixed(0), 'm (dock radius', isl0.r + 150, ')');
console.log('oak buy@isl0', buyPrice(0, isl0), 'sell@layer0', sellPrice(0, isl0.zone));
console.log('CORNERS[0]', JSON.stringify(CORNERS[0]), 'R=' + MAP.R);
// boundary crossing margin: start OUTSIDE w=20/24 (layer 0), end INSIDE (layer 1)
const w0 = (x, z) => (1 + 2 * (x * CORNERS[0][0] + z * CORNERS[0][1]) / MAP.R) / 3;
console.log('w0 start', w0(s.x, s.z).toFixed(6), 'end', w0(e.x, e.z).toFixed(6), 'boundary', (20 / 24).toFixed(6));
// sanity: a few points just past the boundary must stay layer 1 (not knife-edge flips)
for (const w of [0.8333, 0.83325, 0.8332, 0.8331, 0.83]) {
  const pt = pointAtWeight(0, w);
  console.log('w=' + w, JSON.stringify(zoneAt(pt.x, pt.z)));
}
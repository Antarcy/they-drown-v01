import { triDist, layerAt, ISLANDS, reefBlock } from '../game/shared/world.js';
console.log('ISLANDS count:', ISLANDS.length);
const ax = 4, az = -5855;
ISLANDS.forEach((p, i) => {
  const dA = Math.hypot(p.x - ax, p.z - az);
  console.log(`  [${i}] (${p.x.toFixed(0)},${p.z.toFixed(0)}) r=${p.r} ${p.name || ''}  distFromA=${dA.toFixed(0)}${dA < p.r + 300 ? '  <-- NEAR A' : ''}`);
});
console.log('\n-- sweep x=0, z from -7122 to -5600 (intended path) --');
for (let z = -7122; z <= -5600; z += 50) {
  console.log(`z=${z}  triDist=${triDist(0, z).toFixed(0).padStart(5)}  layer=${layerAt(0, z)}  reefBlock=${reefBlock(0, z)}`);
}
console.log('\n-- reefBlock/reefGap at stall + opening --');
for (const [nm, x, z] of [['stall', 4, -5855], ['opening+z', 0, -6380], ['target', 0, -5700]]) {
  console.log(`${nm} (${x},${z}) reefBlock=${reefBlock(x, z)} triDist=${triDist(x, z).toFixed(0)}`);
}
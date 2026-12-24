const BABYLON = require('babylonjs');
const engine = new BABYLON.NullEngine();
const scene = new BABYLON.Scene(engine);
function test(kind) {
  const mesh = new BABYLON.Mesh('m_' + kind, scene);
  const vd = new BABYLON.VertexData();
  vd.positions = new Float32Array(30);
  vd.indices = [0,1,2];
  vd.applyToMesh(mesh, true);
  try { mesh.setVerticesData(kind, new Float32Array(10), true); return 'OK'; }
  catch (e) { return 'FAIL: ' + e.message; }
}
for (const k of ['a','b','x','q','aa','alpha','wakeA','customData','col','uv2','tangent','joint','myData']) {
  console.log(k.padEnd(12), test(k));
}

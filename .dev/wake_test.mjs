const BABYLON = require('babylonjs');
const engine = new BABYLON.NullEngine();
const scene = new BABYLON.Scene(engine);
scene.useRightHandedSystem = true;
const mesh = new BABYLON.Mesh('wake', scene);
const vd = new BABYLON.VertexData();
vd.positions = new Float32Array(30);
vd.indices = [0,1,2];
vd.applyToMesh(mesh, true);
console.log('babylon version:', BABYLON.Engine.Version);
try { mesh.setVerticesData('a', new Float32Array(10), true); console.log('setVerticesData("a"): OK'); }
catch (e) { console.log('setVerticesData("a"): FAIL —', e.message); }
try { mesh.updateVerticesData('a', new Float32Array(10)); console.log('updateVerticesData("a"): OK'); }
catch (e) { console.log('updateVerticesData("a"): FAIL —', e.message); }
// alternative: direct VertexBuffer
try {
  const buf = new BABYLON.VertexBuffer(engine, new Float32Array(10), 'a', true);
  mesh.setVerticesBuffer(buf);
  console.log('setVerticesBuffer(VertexBuffer): OK');
  mesh.updateVerticesData('a', new Float32Array(10));
  console.log('updateVerticesData after setVerticesBuffer: OK');
} catch (e) { console.log('VertexBuffer route FAIL —', e.message); }

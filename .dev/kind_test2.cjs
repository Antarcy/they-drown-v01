const BABYLON = require('babylonjs');
const engine = new BABYLON.NullEngine();
const scene = new BABYLON.Scene(engine);
const mesh = new BABYLON.Mesh('wake', scene);
const vd = new BABYLON.VertexData();
vd.positions = new Float32Array(30);
vd.indices = [0,1,2];
vd.applyToMesh(mesh, true);
// 1) does the VertexBuffer constructor itself throw?
try {
  const buf = new BABYLON.VertexBuffer(engine, new Float32Array(10), 'a', true);
  console.log('VertexBuffer ctor("a"): OK');
  try { mesh.setVerticesBuffer(buf); console.log('setVerticesBuffer: OK'); }
  catch (e) { console.log('setVerticesBuffer: FAIL —', e.message); }
} catch (e) { console.log('VertexBuffer ctor("a"): FAIL —', e.message); }
// 2) color kind route (4 floats/vertex RGBA)
try {
  mesh.setVerticesData('color', new Float32Array(40), true);
  console.log('setVerticesData("color"): OK');
  mesh.updateVerticesData('color', new Float32Array(40));
  console.log('updateVerticesData("color"): OK');
} catch (e) { console.log('color route FAIL —', e.message); }
// 3) uv2 route (2 floats/vertex)
try {
  mesh.setVerticesData('uv2', new Float32Array(20), true);
  mesh.updateVerticesData('uv2', new Float32Array(20));
  console.log('uv2 route: OK');
} catch (e) { console.log('uv2 route FAIL —', e.message); }
// 4) what does the geometry expose — maybe _vertexBuffers accepts anything?
try {
  mesh.geometry._vertexBuffers['a'] = new BABYLON.VertexBuffer(engine, new Float32Array(10), 'a', true);
  console.log('_vertexBuffers direct: OK');
} catch (e) { console.log('_vertexBuffers direct: FAIL —', e.message); }

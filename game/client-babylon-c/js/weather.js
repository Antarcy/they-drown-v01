// They Drown — Babylon vC weather: sky dome + lights + war-fog cloud layer.
// Port of client/js/weather.js. Clouds: transparent fbm noise, clear hole around
// the player, density/shadow radius scale with weather (Deep's table).
// vC note: Babylon light intensities are not Three's physical units — the
// presets are scaled (×0.5 sun, ×0.6 hemi) so StandardMaterial surfaces read
// the same under ACES tone mapping.
const SKY_VERT = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vD;
void main(){
  vD=normalize(position);
  gl_Position=worldViewProjection*vec4(position,1.0);
}
`;

const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec3 vD;
uniform vec3 uTop;
uniform vec3 uHor;
uniform vec3 uHaze;    // warm band hugging the horizon (softens the sky/sea seam)
uniform vec3 uSunDir;  // normalized direction TOWARD the sun
void main(){
  // clamp y to the sea's fog-sample height so the dome below the horizon is
  // EXACTLY the color the sea fogs into — the seam disappears.
  float y=max(vD.y,0.02);
  // 3-stop gradient: warm horizon -> deep zenith (steeper curve = richer blue)
  vec3 c=mix(uHor,uTop,pow(clamp(y,0.0,1.0),0.42));
  // haze band: exponential falloff toward the horizon melts the hard line
  float hz=exp(-y*10.0);
  c=mix(c,uHaze,hz*0.45);
  // sun disc + two-lobe glow aligned with the light direction
  float s=max(dot(vD,uSunDir),0.0);
  c+=vec3(1.0,0.93,0.74)*pow(s,900.0)*2.4;   // crisp disc
  c+=vec3(1.0,0.86,0.62)*pow(s,48.0)*0.38;   // inner glow
  c+=vec3(1.0,0.80,0.56)*pow(s,7.0)*0.14;    // wide warm scatter
  gl_FragColor=vec4(c,1.0);
}
`;

const CLOUD_VERT = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 worldViewProjection;
varying vec3 vW;
void main(){
  vec4 wp=world*vec4(position,1.0);
  vW=wp.xyz;
  gl_Position=worldViewProjection*vec4(position,1.0);
}
`;

const CLOUD_FRAG = /* glsl */ `
precision highp float;
varying vec3 vW;
uniform float uTime;
uniform float uFog;
uniform float uClear;
uniform float uFar;
uniform vec2 uPlayer;
uniform vec3 uCloudCol;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=0.5,s=0.0;for(int i=0;i<4;i++){s+=a*noise(p);p*=2.1;a*=0.5;}return s;}
void main(){
  float d=length(vW.xz-uPlayer);
  float hole=smoothstep(uClear,uFar,d);           // clear around player
  float n=fbm(vW.xz*0.004+vec2(uTime*0.02,uTime*0.013));
  float a=uFog*hole*smoothstep(0.35,0.75,n);
  a*=1.0-smoothstep(uFar*0.55,uFar*0.95,d);  // fade the far rim: keep the horizon seam clean
  gl_FragColor=vec4(uCloudCol,a*0.8);
}
`;

export function createWeather(scene) {
  BABYLON.Effect.ShadersStore['tdSkyCVertexShader'] = SKY_VERT;
  BABYLON.Effect.ShadersStore['tdSkyCFragmentShader'] = SKY_FRAG;
  BABYLON.Effect.ShadersStore['tdCloudCVertexShader'] = CLOUD_VERT;
  BABYLON.Effect.ShadersStore['tdCloudCFragmentShader'] = CLOUD_FRAG;

  // --- sky dome (backside sphere, follows the player) ---
  const sky = BABYLON.MeshBuilder.CreateSphere('skyC', {
    diameter: 7600, segments: 12, sideOrientation: BABYLON.Mesh.BACKSIDE,
  }, scene);
  sky.isPickable = false;
  const skyMat = new BABYLON.ShaderMaterial('skyCMat', scene, 'tdSkyC', {
    attributes: ['position'],
    uniforms: ['worldViewProjection', 'uTop', 'uHor', 'uHaze', 'uSunDir'],
  });
  skyMat.backFaceCulling = false;
  skyMat.disableDepthWrite = true;
  sky.material = skyMat;
  // Sun direction toward the light (matches the DirectionalLight below):
  // normalize(-0.4, 0.6, 0.3) — fixed, pleasing azimuth/elevation.
  skyMat.setVector3('uSunDir', new BABYLON.Vector3(-0.5121, 0.7682, 0.3841));
  // initial BREEZE palette (set() overrides on first weather message)
  skyMat.setColor3('uTop', BABYLON.Color3.FromHexString('#124a98'));
  skyMat.setColor3('uHor', BABYLON.Color3.FromHexString('#6ba0cc'));
  skyMat.setColor3('uHaze', BABYLON.Color3.FromHexString('#dcc49c'));

  // --- lights ---
  const sun = new BABYLON.DirectionalLight('sunC', new BABYLON.Vector3(0.512, -0.768, -0.384), scene);
  sun.diffuse = BABYLON.Color3.FromHexString('#fff0d6');
  sun.intensity = 1.1;
  sun.position = new BABYLON.Vector3(-48, 72, 36);
  const hemi = new BABYLON.HemisphericLight('hemiC', new BABYLON.Vector3(0, 1, 0), scene);
  hemi.diffuse = BABYLON.Color3.FromHexString('#bfd9ee');
  hemi.groundColor = BABYLON.Color3.FromHexString('#2a4a66');
  hemi.intensity = 0.57;

  // --- war-fog cloud plane (horizontal, follows the player) ---
  const clouds = BABYLON.MeshBuilder.CreateGround('cloudsC', { width: 4000, height: 4000, subdivisions: 1 }, scene);
  clouds.isPickable = false;
  clouds.position.y = 150;
  const cloudMat = new BABYLON.ShaderMaterial('cloudCMat', scene, 'tdCloudC', {
    attributes: ['position'],
    uniforms: ['world', 'worldViewProjection', 'uTime', 'uFog', 'uPlayer', 'uClear', 'uFar', 'uCloudCol'],
  });
  cloudMat.backFaceCulling = false;
  cloudMat.disableDepthWrite = true;
  cloudMat.alpha = 0.999; // hint the transparent pass
  cloudMat.needAlphaBlending = () => true;
  clouds.material = cloudMat;
  cloudMat.setFloat('uTime', 0);
  cloudMat.setFloat('uFog', 0.35);
  cloudMat.setFloat('uClear', 260);
  cloudMat.setFloat('uFar', 900);
  cloudMat.setVector2('uPlayer', new BABYLON.Vector2(0, 0));
  cloudMat.setColor3('uCloudCol', BABYLON.Color3.FromHexString('#e2e9f0'));

  // Per-state palettes: sky top/horizon/haze + war-fog cloud tint + sea ramp
  // (sea.js reads globalThis.__tdSkyPal each frame to stay in sync).
  // Gameplay values (sunI/hemiI) unchanged from the old table.
  const PRESET = {
    CALM:    { top: '#0f4aa0', hor: '#6fa8d4', haze: '#e8d2a8', cloud: '#f0f4f8', deep: '#0d4d80', shallow: '#1fb3a8', sunI: 2.2, hemiI: 0.95 },
    BREEZE:  { top: '#124a98', hor: '#6ba0cc', haze: '#dcc49c', cloud: '#e2e9f0', deep: '#0b4068', shallow: '#199c9e', sunI: 1.9, hemiI: 0.9 },
    GALE:    { top: '#1a3a5c', hor: '#587892', haze: '#9fb0ba', cloud: '#a2b2c0', deep: '#0a3352', shallow: '#137c82', sunI: 1.2, hemiI: 0.7 },
    TEMPEST: { top: '#0d1722', hor: '#37485a', haze: '#5f6d77', cloud: '#5e6c78', deep: '#072033', shallow: '#0d5a62', sunI: 0.6, hemiI: 0.5 },
  };
  const tmpTarget = new BABYLON.Vector3();
  const c3 = (hex) => BABYLON.Color3.FromHexString(hex);

  return {
    sun,
    set(w) {
      const p = PRESET[w.state] || PRESET.BREEZE;
      skyMat.setColor3('uTop', c3(p.top));
      skyMat.setColor3('uHor', c3(p.hor));
      skyMat.setColor3('uHaze', c3(p.haze));
      cloudMat.setColor3('uCloudCol', c3(p.cloud));
      sun.intensity = p.sunI * w.sun * 0.5;   // Three->Babylon intensity scale
      hemi.intensity = p.hemiI * 0.6;
      cloudMat.setFloat('uFog', w.fog);
      cloudMat.setFloat('uFar', w.vis);
      cloudMat.setFloat('uClear', 260 + (1 - w.fog) * 240);
      // shared palette for the sea shader (sky reflection + water ramp sync)
      globalThis.__tdSkyPal = { key: w.state, top: p.top, hor: p.hor, haze: p.haze, deep: p.deep, shallow: p.shallow };
    },
    update(t, px, pz) {
      cloudMat.setFloat('uTime', t);
      cloudMat.setVector2('uPlayer', new BABYLON.Vector2(px, pz));
      clouds.position.set(px, 150, pz);
      sky.position.set(px, 0, pz);
      sun.position.set(px - 48, 72, pz + 36);
      tmpTarget.set(px, 0, pz);
      sun.setDirectionToTarget(tmpTarget);
    },
  };
}
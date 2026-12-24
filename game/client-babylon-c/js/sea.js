// They Drown — Babylon vC sea (performance / next-gen edition).
// Port of client/js/sea.js: same 6 Gerstner waves, Beer-Lambert depth tint,
// Schlick fresnel F0=0.02, shore foam, cloud-shadow ring, distance fog.
// vC stylization: ripple normals are 2 moving sine waves (no noise gradient),
// sun specular is a 2-step banded cel highlight.
// WebGPU-safe: wave table + island fields are baked into the GLSL source as
// literals (no float-array uniforms), so the Babylon GLSL->WGSL transpiler has
// nothing dynamic to lower.
const W = {
  // Wavelengths (m) stretched ~1.7x so crests sit further apart (matches the FFT
  // fetch bump); amplitudes unchanged, so the sea reads calmer/more spread, not choppier.
  // M1 sky/ocean pass: wavelengths de-harmonized (no longer a near-geometric
  // series) and directions spread wider, so the Gerstner sum stops beating
  // into repetitive horizontal stripes at distance.
  L: [46, 26.5, 17.4, 9.4, 6.7, 3.7],
  A: [0.45, 0.27, 0.16, 0.10, 0.06, 0.04],
  D: [0, 37, -24, 58, -49, 81],
  Q: [0.14, 0.12, 0.10, 0.08, 0.06, 0.04], // Σ ≈ 0.55 (Deep QC cap)
};

function waveTermsGLSL() {
  // Fully unrolled Gerstner terms with scalar literals — no arrays, no loops,
  // no dynamic indexing, so the WebGPU transpiler has nothing to lower.
  const d = W.D.map((x) => (x * Math.PI) / 180);
  let s = '';
  for (let i = 0; i < 6; i++) {
    s += `  { float k=6.28318/${W.L[i].toFixed(4)}; float om=sqrt(9.81*k); float dir=wa+${d[i].toFixed(6)};` +
      ` vec2 d=vec2(cos(dir),sin(dir)); float ph=k*dot(d,xz)-om*uTime;` +
      ` float A=${W.A[i]}*uAmp; float Q=${W.Q[i]};` +
      ` disp.x+=Q*A*d.x*cos(ph); disp.z+=Q*A*d.y*cos(ph); disp.y+=A*sin(ph); }\n`;
  }
  return s;
}

function islandConstGLSL(islands) {
  let s = '';
  for (let i = 0; i < 3; i++) {
    const isl = islands[i] || { x: 0, z: 0, r: 1 };
    s += `  vec4 uIsl${i} = vec4(${isl.x}, ${isl.z}, ${isl.r}, 0.0);\n`;
  }
  return s;
}

const VERT = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 view;
uniform mat4 projection;
uniform float uTime;
uniform float uAmp;
uniform vec2 uWind;
varying vec3 vW;
varying vec3 vN;
varying float vH;
vec3 gerstner(vec2 xz){
  vec3 disp=vec3(0.0);
  float wa=atan(uWind.y,uWind.x);
${waveTermsGLSL()}  return disp;
}
void main(){
  vec3 wp=(world*vec4(position,1.0)).xyz;
  vec2 xz=wp.xz;
  vec3 d0=gerstner(xz);
  vec3 dx=gerstner(xz+vec2(2.0,0.0));
  vec3 dz=gerstner(xz+vec2(0.0,2.0));
  vec3 p=vec3(xz.x+d0.x, d0.y, xz.y+d0.z);
  vN=normalize(cross(vec3(2.0,dx.y-d0.y,0.0),vec3(0.0,dz.y-d0.y,2.0)));
  vH=d0.y;
  vW=p;
  gl_Position=projection*view*vec4(p,1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
varying vec3 vW;
varying vec3 vN;
varying float vH;
uniform float uTime;
uniform float uAmp;
uniform float uFog;
uniform float uShadowR;
uniform float uVis;
uniform float uGlare;
uniform vec2 uPlayer;
uniform vec3 uCam;
uniform vec3 uSunCol;
uniform vec3 uSkyTop;
uniform vec3 uSkyHor;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uHaze;   // horizon haze band, synced with the sky dome
ISLAND_CONSTS_PLACEHOLDER
const vec3 uSun = vec3(-0.5177, 0.7766, 0.3883); // normalize(-0.4,0.6,0.3)
float hash21(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x),f.y);}
vec3 sky(vec3 d){
  float y=clamp(d.y,0.0,1.0);
  vec3 c=mix(uSkyHor,uSkyTop,pow(y,0.42));
  c=mix(c,uHaze,exp(-y*10.0)*0.45);          // match the dome's haze band
  c+=uSunCol*pow(max(dot(d,uSun),0.0),48.0)*0.30*uGlare;
  return c;
}
void main(){
  // depth thickness from island fields (unrolled, constants baked)
  float t=999.0;
  {
    float d=length(vW.xz-uIsl0.xy);
    t=min(t,max(0.22,(d-uIsl0.z)*0.085+0.22));
  }
  {
    float d=length(vW.xz-uIsl1.xy);
    t=min(t,max(0.22,(d-uIsl1.z)*0.085+0.22));
  }
  {
    float d=length(vW.xz-uIsl2.xy);
    t=min(t,max(0.22,(d-uIsl2.z)*0.085+0.22));
  }
  // M1 pass: ripple normals = 2 moving sine waves + value-noise detail
  // octaves (the noise breaks up repetitive striping; distance-faded so far
  // water does not alias/shimmer).
  vec2 p1=vW.xz*0.35+vec2(uTime*0.9,uTime*0.55);
  vec2 p2=vW.xz*0.83-vec2(uTime*0.6,uTime*1.1);
  float dhx=-(0.030*0.35*cos(p1.x)+0.022*0.83*cos(p2.x));
  float dhz=-(0.030*0.35*cos(p1.y)+0.022*0.83*cos(p2.y));
  vec3 N=normalize(vN+vec3(dhx,0.0,dhz)*(1.6*uAmp));
  float dP=length(vW.xz-uPlayer);
  float dfade=1.0-smoothstep(uVis*0.2,uVis*0.75,dP);
  vec2 q=vW.xz*0.55+vec2(uTime*0.30,uTime*0.18);
  float n1=vnoise(q), nx=vnoise(q+vec2(0.6,0.13)), nz=vnoise(q+vec2(0.13,0.6));
  vec2 g=vec2(nx-n1,nz-n1);
  vec2 q2=vW.xz*1.6-vec2(uTime*0.42,uTime*0.31);
  float m1=vnoise(q2), mx=vnoise(q2+vec2(0.5,0.11)), mz=vnoise(q2+vec2(0.11,0.5));
  g+=0.5*vec2(mx-m1,mz-m1);
  N=normalize(N+vec3(g.x,0.0,g.y)*0.30*dfade*(0.6+0.4*uAmp));
  vec3 V=normalize(uCam-vW);
  // water body: deep blue -> turquoise by absorption
  vec3 col=mix(uDeep,uShallow,exp(-t*0.09));
  // scatter/sand hint in the very shallow
  col=mix(col,vec3(0.76,0.70,0.50)*0.7,smoothstep(2.0,0.6,t)*0.5);
  // fresnel + sky reflection (Schlick F0=0.02)
  float F=(0.02+0.98*pow(1.0-max(dot(N,V),0.0),5.0))*0.85; // stylized: keep body color readable
  vec3 Rf=reflect(-V,N);
  col=mix(col,sky(Rf),F);
  // sun glitter: sharp specular twinkled by fine noise + a broad glare path
  // toward the sun (scaled by the user glare setting)
  vec3 H=normalize(V+uSun);
  float ndh=max(dot(N,H),0.0);
  float sp=pow(ndh,600.0);
  float twk=0.3+0.7*vnoise(vW.xz*2.1+vec2(uTime*1.6,-uTime*1.2));
  float path=pow(ndh,32.0)*0.15;
  col+=uSunCol*(sp*twk+path)*uGlare;
  // whitecaps only in rough weather (relative crest threshold, Deep QC SEA9)
  float cap=smoothstep(1.15,1.6,uAmp);
  float hn=vH/(1.08*max(uAmp,0.001));
  col=mix(col,vec3(0.92),cap*smoothstep(0.45,0.85,hn)*0.30);
  // shore foam (sine pattern instead of value noise — vC stylized)
  float sn=0.5+0.5*sin(vW.x*0.9+uTime*2.1)*sin(vW.z*1.1-uTime*1.7);
  float shore=smoothstep(1.6,0.35,t)*(0.55+0.45*sn);
  col=mix(col,vec3(0.96,0.98,1.0),shore*0.85);
  // war-fog: round cloud shadow far from player
  float ring=smoothstep(uShadowR,uShadowR*1.7,dP);
  col=mix(col,col*vec3(0.45,0.52,0.62),ring*uFog*0.85);
  // distance fog into the haze-matched sky horizon (no hard seam);
  // starts late so the visible water keeps its body color
  col=mix(col,sky(vec3(0.0,0.02,0.0)),smoothstep(uVis*0.75,min(uVis*1.6,1100.0),dP));
  gl_FragColor=vec4(col,1.0);
}
`;

export function createSea(scene, islands) {
  const frag = FRAG.replace('ISLAND_CONSTS_PLACEHOLDER', islandConstGLSL(islands));
  BABYLON.Effect.ShadersStore['tdSeaCVertexShader'] = VERT;
  BABYLON.Effect.ShadersStore['tdSeaCFragmentShader'] = frag;

  const mesh = BABYLON.MeshBuilder.CreateGround(
    'seaC', { width: 2400, height: 2400, subdivisions: 96 }, scene // vC: 96x96 (perf)
  );
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true; // follows the player; never let culling drop it

  const mat = new BABYLON.ShaderMaterial('seaCMat', scene, 'tdSeaC', {
    attributes: ['position'],
    uniforms: [
      'world', 'view', 'projection',
      'uTime', 'uAmp', 'uWind', 'uPlayer', 'uCam',
      'uSunCol', 'uSkyTop', 'uSkyHor', 'uHaze', 'uDeep', 'uShallow',
      'uFog', 'uShadowR', 'uVis', 'uGlare',
    ],
  });
  mat.backFaceCulling = false; // LH safety: never lose the sea surface
  mesh.material = mat;

  const c3 = (hex) => BABYLON.Color3.FromHexString(hex);
  // defaults = BREEZE palette; weather.set() publishes globalThis.__tdSkyPal
  // and update() re-syncs these colors so reflection/fog match the dome.
  const set = {
    uSunCol: c3('#fff2d0'),
    uSkyTop: c3('#124a98'),
    uSkyHor: c3('#6ba0cc'),
    uHaze: c3('#dcc49c'),
    uDeep: c3('#0b4068'),
    uShallow: c3('#199c9e'),
  };
  mat.setVector2('uWind', new BABYLON.Vector2(0, 1));
  mat.setVector2('uPlayer', new BABYLON.Vector2(0, 0));
  mat.setVector3('uCam', new BABYLON.Vector3(0, 100, -80));
  mat.setColor3('uSunCol', set.uSunCol);
  mat.setColor3('uSkyTop', set.uSkyTop);
  mat.setColor3('uSkyHor', set.uSkyHor);
  mat.setColor3('uHaze', set.uHaze);
  mat.setColor3('uDeep', set.uDeep);
  mat.setColor3('uShallow', set.uShallow);
  mat.setFloat('uFog', 0.35);
  mat.setFloat('uShadowR', 450);
  mat.setFloat('uVis', 750);
  mat.setFloat('uGlare', 0.45);
  mat.setFloat('uAmp', 1);
  mat.setFloat('uTime', 0);

  const sunCol = new BABYLON.Color3();
  let palKey = '';
  return {
    mesh,
    setGlare(v) { mat.setFloat('uGlare', Math.max(0, Math.min(1, v))); },
    update(t, playerX, playerZ, camPos, w) {
      // keep sky reflection / fog / water ramp in sync with the weather palette
      const pal = globalThis.__tdSkyPal;
      if (pal && pal.key !== palKey) {
        palKey = pal.key;
        mat.setColor3('uSkyTop', c3(pal.top));
        mat.setColor3('uSkyHor', c3(pal.hor));
        mat.setColor3('uHaze', c3(pal.haze));
        mat.setColor3('uDeep', c3(pal.deep));
        mat.setColor3('uShallow', c3(pal.shallow));
      }
      mat.setFloat('uTime', t);
      mat.setVector2('uPlayer', new BABYLON.Vector2(playerX, playerZ));
      mat.setVector3('uCam', camPos);
      if (w) {
        mat.setFloat('uAmp', w.amp);
        mat.setVector2('uWind', new BABYLON.Vector2(Math.sin(w.wd), Math.cos(w.wd)));
        mat.setFloat('uFog', w.fog);
        mat.setFloat('uShadowR', w.shadow);
        mat.setFloat('uVis', w.vis);
        sunCol.set(0.75 + w.sun * 0.45, 0.75 + w.sun * 0.45, 0.75 + w.sun * 0.45);
        mat.setColor3('uSunCol', sunCol);
      }
      // Continuous follow (Deep review: no grid snap — waves are world-space).
      mesh.position.set(playerX, 0, playerZ);
    },
  };
}

// JS-side wave height (approx, for ship bobbing) — first 4 waves. Identical to the Three client.
export function waveY(x, z, t, windDir, amp) {
  let y = 0;
  const wa = typeof windDir === 'number' ? windDir : Math.atan2(windDir.z || 0, windDir.x || 0);
  for (let i = 0; i < 4; i++) {
    const k = 6.28318 / W.L[i], om = Math.sqrt(9.81 * k);
    const d = wa + W.D[i] * Math.PI / 180;
    y += W.A[i] * amp * Math.sin(k * (Math.cos(d) * x + Math.sin(d) * z) - om * t);
  }
  return y;
}
// Realistic top-down sea per Deep's recipe:
// 8 Gerstner waves (deep-water dispersion) + Beer-Lambert depth tint + Schlick fresnel + shore/crest foam + cloud-shadow ring.
import * as THREE from 'three';

// Demo-panel recipe (threejsdemos shaders/water): 6 waves, total steepness ~0.64,
// main wavelength 26.5, deep #1a93dc / shallow #167fc8.
const W = {
  L: [26.5, 15.8, 9.6, 5.9, 3.7, 2.3],
  A: [0.45, 0.27, 0.16, 0.10, 0.06, 0.04],
  D: [0, 23, -17, 38, -31, 64],
  Q: [0.14, 0.12, 0.10, 0.08, 0.06, 0.04], // Σ ≈ 0.55 (Deep QC cap)
};

export function createSea(islands) {
  const geo = new THREE.PlaneGeometry(2400, 2400, 128, 128); // perf: 128² max (Deep QC)
  geo.rotateX(-Math.PI / 2);
  const uni = {
    uTime: { value: 0 },
    uAmp: { value: 1 },
    uWind: { value: new THREE.Vector2(0, 1) },
    uPlayer: { value: new THREE.Vector2() },
    uCam: { value: new THREE.Vector3() },
    uSun: { value: new THREE.Vector3(-0.4, 0.6, 0.3).normalize() },
    uSunCol: { value: new THREE.Color(0xfff2d0) },
    uSkyTop: { value: new THREE.Color(0x3d7ec2) },
    uSkyHor: { value: new THREE.Color(0xbfd9ee) },
    uDeep: { value: new THREE.Color(0x1a93dc) },
    uShallow: { value: new THREE.Color(0x167fc8) },
    uFog: { value: 0.35 },
    uShadowR: { value: 450 },
    uVis: { value: 750 },
    uGlare: { value: 0.45 }, // sun glare on water (settings slider; was a hot 1.0)
    uIsl: { value: islands.map((i) => new THREE.Vector4(i.x, i.z, i.r, 0)) },
    uL: { value: W.L }, uA: { value: W.A }, uD: { value: W.D.map((d) => d * Math.PI / 180) }, uQ: { value: W.Q },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: uni,
    vertexShader: /*glsl*/`
      uniform float uTime,uAmp; uniform vec2 uWind;
      uniform float uL[6]; uniform float uA[6]; uniform float uD[6]; uniform float uQ[6];
      varying vec3 vW; varying vec3 vN; varying float vH;
      vec3 gerstner(vec2 xz){
        vec3 disp=vec3(0.0);
        float wa=atan(uWind.y,uWind.x);
        for(int i=0;i<6;i++){
          float k=6.28318/uL[i];
          float om=sqrt(9.81*k);
          float dir=wa+uD[i];
          vec2 d=vec2(cos(dir),sin(dir));
          float ph=k*dot(d,xz)-om*uTime;
          float A=uA[i]*uAmp;
          float Q=uQ[i];
          disp.x+=Q*A*d.x*cos(ph);
          disp.z+=Q*A*d.y*cos(ph);
          disp.y+=A*sin(ph);
        }
        return disp;
      }
      void main(){
        vec3 wp=(modelMatrix*vec4(position,1.0)).xyz;
        vec2 xz=wp.xz;
        vec3 d0=gerstner(xz);
        vec3 dx=gerstner(xz+vec2(2.0,0.0));
        vec3 dz=gerstner(xz+vec2(0.0,2.0));
        vec3 p=vec3(xz.x+d0.x, d0.y, xz.y+d0.z);
        vN=normalize(cross(vec3(2.0,dx.y-d0.y,0.0),vec3(0.0,dz.y-d0.y,2.0)));
        vH=d0.y;
        vec4 mv=viewMatrix*vec4(p,1.0);
        vW=p;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: /*glsl*/`
      precision highp float;
      uniform float uTime,uAmp,uFog,uShadowR,uVis,uGlare;
      uniform vec2 uPlayer; uniform vec3 uCam,uSun,uSunCol,uSkyTop,uSkyHor,uDeep,uShallow;
      uniform vec4 uIsl[3];
      varying vec3 vW; varying vec3 vN; varying float vH;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
      vec3 sky(vec3 d){
        float y=clamp(d.y,0.0,1.0);
        vec3 c=mix(uSkyHor,uSkyTop,pow(y,0.6));
        c+=uSunCol*pow(max(dot(d,uSun),0.0),140.0)*0.8*uGlare;
        return c;
      }
      void main(){
        // depth thickness from island fields
        float t=999.0;
        for(int i=0;i<3;i++){
          float d=length(vW.xz-uIsl[i].xy);
          t=min(t,max(0.22,(d-uIsl[i].z)*0.085+0.22));
        }
        // scrolling ripple normals (noise gradient) for fine water detail
        float e=0.4;
        vec2 rp=vW.xz*0.30+uTime*vec2(0.42,0.30);
        float n0=noise(rp);
        float gx=noise(rp+vec2(e*0.30,0.0))-n0;
        float gz=noise(rp+vec2(0.0,e*0.30))-n0;
        vec3 N=normalize(vN+vec3(-gx,0.0,-gz)*(0.9*uAmp));
        vec3 V=normalize(uCam-vW);
        // water body: deep blue -> turquoise by absorption
        vec3 col=mix(uDeep,uShallow,exp(-t*0.09));
        // scatter/sand hint in the very shallow
        col=mix(col,vec3(0.76,0.70,0.50)*0.7,smoothstep(2.0,0.6,t)*0.5);
        // fresnel + sky reflection (Schlick F0=0.02)
        float F=0.02+0.98*pow(1.0-max(dot(N,V),0.0),5.0);
        vec3 Rf=reflect(-V,N);
        col=mix(col,sky(Rf),F);
        // tight sun sparkle on ripple normals (scaled by the glare setting)
        vec3 H=normalize(V+uSun);
        col+=uSunCol*pow(max(dot(N,H),0.0),340.0)*0.8*uGlare;
        col+=uSunCol*pow(max(dot(N,H),0.0),40.0)*0.2*uGlare; // wider lobe so glints don't pop
        // whitecaps only in rough weather. Crest threshold is RELATIVE to the max
        // possible wave height (sum of amplitudes = 1.08*uAmp) — the old absolute
        // uAmp*1.3 was unreachable, clipping whitecaps to ~45% (Deep QC SEA9).
        float cap=smoothstep(1.15,1.6,uAmp);
        float hn=vH/(1.08*max(uAmp,0.001));
        col=mix(col,vec3(0.92),cap*smoothstep(0.45,0.85,hn)*0.30);
        // shore foam
        float sn=noise(vW.xz*0.35+vec2(uTime*0.7,uTime*0.4));
        float shore=smoothstep(1.6,0.35,t)*(0.55+0.45*sn);
        col=mix(col,vec3(0.96,0.98,1.0),shore*0.85);
        // war-fog: round cloud shadow far from player
        float dP=length(vW.xz-uPlayer);
        float ring=smoothstep(uShadowR,uShadowR*1.7,dP);
        col=mix(col,col*vec3(0.45,0.52,0.62),ring*uFog*0.85);
        // distance fog into sky
        col=mix(col,sky(vec3(0.0,0.06,0.0)),smoothstep(uVis*0.55,uVis,dP));
        gl_FragColor=vec4(col,1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return {
    mesh, uni,
    setGlare(v) { uni.uGlare.value = Math.max(0, Math.min(1, v)); },
    update(t, playerX, playerZ, camPos, w) {
      uni.uTime.value = t;
      uni.uPlayer.value.set(playerX, playerZ);
      uni.uCam.value.copy(camPos);
      if (w) {
        uni.uAmp.value = w.amp;
        uni.uWind.value.set(Math.sin(w.wd), Math.cos(w.wd));
        uni.uFog.value = w.fog;
        uni.uShadowR.value = w.shadow;
        uni.uVis.value = w.vis;
        uni.uSunCol.value.setScalar(0.75 + w.sun * 0.45);
      }
      // Deep review: no grid snap — waves/foam are world-space, so continuous
      // follow is seamless; the old 4 m snap re-sampled the wave lattice and popped.
      mesh.position.set(playerX, 0, playerZ);
    },
  };
}

// JS-side wave height (approx, for ship bobbing) — first 4 waves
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
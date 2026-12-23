// Sky + lights + war-fog cloud layer. Clouds: transparent noise, clear hole around player,
// density/shadow radius scale with weather (Deep's table).
import * as THREE from 'three';

export function createWeather(scene) {
  // sky dome
  const skyUni = {
    uTop: { value: new THREE.Color(0x3d7ec2) },
    uHor: { value: new THREE.Color(0xbfd9ee) },
    uSun: { value: new THREE.Vector3(-0.4, 0.6, 0.3).normalize() },
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(3800, 24, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: skyUni,
      vertexShader: `varying vec3 vD; void main(){ vD=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `varying vec3 vD; uniform vec3 uTop,uHor,uSun;
        void main(){ vec3 c=mix(uHor,uTop,pow(clamp(vD.y,0.0,1.0),0.55));
        c+=vec3(1.0,0.93,0.75)*pow(max(dot(vD,uSun),0.0),90.0)*1.6;
        gl_FragColor=vec4(c,1.0); }`,
    })
  );
  scene.add(sky);

  const sun = new THREE.DirectionalLight(0xfff0d6, 2.2);
  sun.position.set(-48, 72, 36);
  const hemi = new THREE.HemisphereLight(0xbfd9ee, 0x2a4a66, 0.9);
  scene.add(sun, hemi);

  // war-fog cloud plane
  const cUni = {
    uTime: { value: 0 },
    uFog: { value: 0.35 },
    uPlayer: { value: new THREE.Vector2() },
    uClear: { value: 260 },
    uFar: { value: 900 },
  };
  const clouds = new THREE.Mesh(
    new THREE.PlaneGeometry(4000, 4000, 1, 1),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: cUni,
      vertexShader: `varying vec3 vW; void main(){ vec4 wp=modelMatrix*vec4(position,1.0); vW=wp.xyz; gl_Position=projectionMatrix*viewMatrix*wp; }`,
      fragmentShader: `precision highp float;
        uniform float uTime,uFog,uClear,uFar; uniform vec2 uPlayer; varying vec3 vW;
        float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
          return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
        float fbm(vec2 p){float a=0.5,s=0.0;for(int i=0;i<4;i++){s+=a*noise(p);p*=2.1;a*=0.5;}return s;}
        void main(){
          float d=length(vW.xz-uPlayer);
          float hole=smoothstep(uClear,uFar,d);           // clear around player
          float n=fbm(vW.xz*0.004+vec2(uTime*0.02,uTime*0.013));
          float a=uFog*hole*smoothstep(0.35,0.75,n);
          gl_FragColor=vec4(vec3(0.82,0.86,0.92),a*0.8);
        }`,
    })
  );
  clouds.rotation.x = -Math.PI / 2;
  clouds.position.y = 150;
  scene.add(clouds);

  const PRESET = {
    CALM:   { top: 0x3d7ec2, hor: 0xbfd9ee, sunI: 2.2, hemiI: 0.95 },
    BREEZE: { top: 0x35729f, hor: 0xaecfe4, sunI: 1.9, hemiI: 0.9 },
    GALE:   { top: 0x2c4a66, hor: 0x8fa8bc, sunI: 1.2, hemiI: 0.7 },
    TEMPEST:{ top: 0x1d2a38, hor: 0x5d707f, sunI: 0.6, hemiI: 0.5 },
  };
  return {
    sun,
    set(w) {
      const p = PRESET[w.state] || PRESET.BREEZE;
      skyUni.uTop.value.set(p.top);
      skyUni.uHor.value.set(p.hor);
      sun.intensity = p.sunI * w.sun;
      hemi.intensity = p.hemiI;
      cUni.uFog.value = w.fog;
      cUni.uFar.value = w.vis;
      cUni.uClear.value = 260 + (1 - w.fog) * 240;
    },
    update(t, px, pz) {
      cUni.uTime.value = t;
      cUni.uPlayer.value.set(px, pz);
      clouds.position.set(px, 150, pz);
      sky.position.set(px, 0, pz);
      sun.position.set(px - 48, 72, pz + 36);
      sun.target.position.set(px, 0, pz);
      sun.target.updateMatrixWorld();
    },
  };
}
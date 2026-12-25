// camera.js — RTS orbit camera for They Drown (rebuilt from zero).
//
// The camera circles the player's ship: hold the RIGHT mouse button and drag to
// swing around the hull (yaw + pitch), scroll the wheel to zoom, press C to glide
// back to the default follow framing. A quick right-click (no drag) is forwarded to
// the game as an inspect. The view offset persists after release (owner request) —
// only C re-centers.
//
// The camera lives in RENDER space (M7B floating origin): the caller passes the
// ship's rebased position (small float32 values) every frame, so the GPU never sees
// the huge absolute map coordinates. Uses the BABYLON global — no module imports —
// matching the rest of the client.

export function createRTSCamera(scene, canvas, opts = {}) {
  const camera = new BABYLON.FreeCamera('cam', new BABYLON.Vector3(0, 30, -80), scene);
  camera.fov = 55 * Math.PI / 180; // vertical fov, same as the Three camera
  camera.minZ = 1;
  camera.maxZ = 6000;
  camera.setTarget(BABYLON.Vector3.Zero());

  // Orbit basis — the defaults reproduce the old follow cam exactly. The old offset
  // (0, 30, -80) is a sphere of radius R sitting behind the hull (-Z), elevated E
  // above the waterline; yaw/pitch offsets rotate that basis around the ship.
  const R0 = opts.radius ?? Math.hypot(30, 80);                 // ≈ 85.4 m
  const E0 = opts.elev ?? Math.asin(30 / Math.hypot(30, 80));   // ≈ 0.359 rad (~20.6°)
  const A0 = Math.PI;                                            // behind the hull (-Z)
  const R_MIN = opts.radiusMin ?? 34;
  const R_MAX = opts.radiusMax ?? 230;

  const st = {
    yaw: 0, pitch: 0, yawT: 0, pitchT: 0,    // orbit offsets (current + target)
    radius: R0, radiusT: R0,                  // zoom distance (current + target)
    active: false, dragged: false, pid: -1,   // right-button drag state
    startX: 0, startY: 0, lastX: 0, lastY: 0,
    shake: 0,                                 // hit-shake energy, decays in update()
  };
  const onQuickClick = opts.onQuickClick || null;
  const shakeOn = opts.shakeEnabled || (() => true);

  // ---- input: right-button drag orbits · quick click inspects · wheel zooms ----
  // Pointer events + setPointerCapture keep the drag alive even if the cursor leaves
  // the canvas, and a held right button registers reliably in every browser.
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 2) return; // left button is the fire button (main.js mousedown)
    st.active = true; st.dragged = false; st.pid = e.pointerId;
    st.startX = st.lastX = e.clientX;
    st.startY = st.lastY = e.clientY;
    try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* window listeners below still track the drag */ }
    e.preventDefault();
  });
  addEventListener('pointermove', (e) => {
    if (!st.active || e.pointerId !== st.pid) return; // only the orbiting pointer drives it
    const dx = e.clientX - st.lastX, dy = e.clientY - st.lastY;
    st.lastX = e.clientX; st.lastY = e.clientY;
    if (Math.abs(e.clientX - st.startX) + Math.abs(e.clientY - st.startY) > 6) st.dragged = true;
    st.yawT -= dx * 0.005;
    st.pitchT = Math.max(-0.75, Math.min(0.5, st.pitchT + dy * 0.004));
  });
  addEventListener('pointerup', (e) => {
    if (!st.active || e.button !== 2 || e.pointerId !== st.pid) return;
    st.active = false; st.pid = -1;
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    if (!st.dragged && onQuickClick) onQuickClick(e); // quick right-click = inspect
    // The view offset PERSISTS after release — press C to re-center on the follow cam.
  });
  // If the browser cancels the pointer (OS gesture, etc.) the drag is over — un-latch
  // so the camera can never stay stuck in orbit mode. The player's offset persists.
  addEventListener('pointercancel', (e) => {
    if (!st.active || e.pointerId !== st.pid) return;
    st.active = false; st.pid = -1;
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    st.radiusT = Math.max(R_MIN, Math.min(R_MAX, st.radiusT * Math.exp(e.deltaY * 0.001)));
  }, { passive: false });

  const _tgt = new BABYLON.Vector3(); // scratch so setTarget never aliases the caller's vector

  return {
    camera,
    /** true while the right button is held (orbiting) — main.js blocks fire with this */
    get dragging() { return st.active; },
    /** C key: glide the free-view offsets back to the default follow framing */
    recenter() { st.yawT = 0; st.pitchT = 0; },
    /** hit feedback: add shake energy (capped, decays automatically in update) */
    addShake(a) { st.shake = Math.min(1, st.shake + a); },
    /**
     * Advance the camera one frame.
     * @param {number} dt     seconds since the last frame
     * @param {BABYLON.Vector3} target  ship position in RENDER space (x, 0, z) — M7B rebased
     */
    update(dt, target) {
      const k = Math.min(1, dt * 10); // smooth glide toward the target offsets
      st.yaw += (st.yawT - st.yaw) * k;
      st.pitch += (st.pitchT - st.pitch) * k;
      st.radius += (st.radiusT - st.radius) * k;
      st.shake = Math.max(0, st.shake - dt * 6);
      const elev = Math.max(0.12, Math.min(1.45, E0 + st.pitch));
      const azim = A0 + st.yaw;
      const r = st.radius;
      const sh = shakeOn() ? st.shake * 1.5 : 0;
      camera.position.set(
        target.x + r * Math.cos(elev) * Math.sin(azim) + (Math.random() - 0.5) * sh, // M7B: render-space camera — small float32 values even at 780 km
        target.y + r * Math.sin(elev),
        target.z + r * Math.cos(elev) * Math.cos(azim) + (Math.random() - 0.5) * sh
      );
      _tgt.copyFrom(target);
      camera.setTarget(_tgt);
    },
  };
}
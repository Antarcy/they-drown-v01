// render.js - all drawing is canvas primitives. No assets, no libs.

const Render = {

  // Ocean: flat base colour + stable speckles (hash grid, parallax with cam).
  water(ctx, cam, w, h) {
    ctx.fillStyle = "#0b2740";
    ctx.fillRect(0, 0, w, h);

    const cell = 90;
    const x0 = Math.floor(cam.x / cell) - 1;
    const x1 = Math.floor((cam.x + w) / cell) + 1;
    const y0 = Math.floor(cam.y / cell) - 1;
    const y1 = Math.floor((cam.y + h) / cell) + 1;
    ctx.fillStyle = "rgba(255,255,255,0.055)";
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const r1 = hash2(gx, gy);
        const r2 = hash2(gx + 1013, gy - 727);
        const px = gx * cell + r1 * cell - cam.x;
        const py = gy * cell + r2 * cell - cam.y;
        const s = 1 + r1 * 2;
        ctx.fillRect(px, py, s, s);
      }
    }
  },

  // Faint rectangle showing the map edge.
  bounds(ctx) {
    const b = World.bounds();
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 4;
    ctx.strokeRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
  },

  // Port Mercy: dock ring + pulsing lighthouse beacon.
  home(ctx, time) {
    const home = World.home();
    ctx.beginPath();
    ctx.arc(home.x, home.y, 70, 0, TAU);
    ctx.strokeStyle = "rgba(255,214,102,0.5)";
    ctx.lineWidth = 3;
    ctx.stroke();

    const pulse = 0.6 + 0.4 * Math.sin(time * 3);
    ctx.beginPath();
    ctx.arc(home.x, home.y, 10 + 8 * pulse, 0, TAU);
    ctx.fillStyle = "rgba(255,214,102," + (0.25 * pulse).toFixed(3) + ")";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(home.x, home.y, 7, 0, TAU);
    ctx.fillStyle = "#ffd666";
    ctx.fill();

    ctx.fillStyle = "rgba(255,230,160,0.9)";
    ctx.font = "13px monospace";
    ctx.textAlign = "center";
    ctx.fillText("PORT MERCY", home.x, home.y - 26);
    ctx.textAlign = "left";
  },

  // Player sloop: hull triangle pointing along heading + sail that swells.
  ship(ctx, ship) {
    ctx.save();
    ctx.translate(ship.pos.x, ship.pos.y);
    ctx.rotate(ship.heading);

    ctx.beginPath();
    ctx.moveTo(22, 0);
    ctx.lineTo(-14, 10);
    ctx.lineTo(-10, 0);
    ctx.lineTo(-14, -10);
    ctx.closePath();
    ctx.fillStyle = "#7a4a2b";
    ctx.fill();
    ctx.strokeStyle = "#3d2314";
    ctx.lineWidth = 2;
    ctx.stroke();

    const swell = 5 + ship.sail * 9;
    ctx.beginPath();
    ctx.moveTo(2, 0);
    ctx.lineTo(-8, swell);
    ctx.lineTo(-2, 0);
    ctx.closePath();
    ctx.fillStyle = "#e8e0d0";
    ctx.fill();

    ctx.restore();
  },

  // Top-left HUD panel (M1 scope: distance, depth tier, sail, speed).
  hud(ctx, w, h, ship) {
    const home = World.home();
    const dist = Math.round(vdist(ship.pos, home));
    const tier = World.depthTier(ship.pos);

    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(12, 12, 264, 84);
    ctx.font = "14px monospace";
    ctx.fillStyle = "#dfe8f0";
    ctx.fillText("Port Mercy: " + dist + " u", 24, 34);
    ctx.fillText("Depth: " + World.tierName(tier), 24, 54);
    ctx.fillText("Sail: " + Math.round(ship.sail * 100) + "%   Speed: " +
                 Math.round(Ship.speed(ship)), 24, 74);

    ctx.fillStyle = "rgba(223,232,240,0.55)";
    ctx.font = "12px monospace";
    ctx.fillText("W/S sail | A/D rudder | P pause | ESC port", 24, h - 18);
    ctx.restore();
  },
};

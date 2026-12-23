// ship.js - player sloop: state + physics. Sprite-less; render.js draws it.

const Ship = {
  // Tuning (M1 baseline; M4 does the balance pass).
  THRUST: 240,     // forward accel at full sail (u/s^2) -> top speed ~300
  BRAKE: 260,      // extra decel when easing sail (S)
  DRAG_FWD: 0.8,   // forward drag rate (exp decay per second)
  DRAG_LAT: 2.6,   // lateral drag - kills sideways slide, keeps drift feel
  TURN: 1.5,       // rad/s at full speed factor
  SAIL_RATE: 0.9,  // sail hoist/ease per second
  RADIUS: 18,      // collision radius

  create() {
    const home = World.home();
    return {
      pos: v(home.x + 140, home.y),
      vel: v(0, 0),
      heading: 0,      // 0 = facing east, away from port into the map
      sail: 0,         // 0..1
      radius: this.RADIUS,
    };
  },

  speed(ship) { return vlen(ship.vel); },

  update(ship, dt, input) {
    // --- Sail control ---
    const th = input.throttle();
    ship.sail = clamp(ship.sail + th * this.SAIL_RATE * dt, 0, 1);
    if (th < 0) {
      // Easing sail also brakes (stronger when the sail is still high).
      const sp = vlen(ship.vel);
      if (sp > 0) {
        const dec = Math.min(sp, this.BRAKE * (1 - ship.sail * 0.5) * dt);
        ship.vel = vmul(vnorm(ship.vel), sp - dec);
      }
    }

    // --- Rudder: needs way on the ship to bite ---
    const speed = vlen(ship.vel);
    const speedFactor = clamp(speed / this.THRUST, 0.15, 1);
    ship.heading += input.rudder() * this.TURN * speedFactor * dt;

    // --- Thrust along heading ---
    const dir = v(Math.cos(ship.heading), Math.sin(ship.heading));
    ship.vel = vadd(ship.vel, vmul(dir, ship.sail * this.THRUST * dt));

    // --- Decompose velocity: keep forward, damp lateral harder -> slight drift ---
    const fwd = vdot(ship.vel, dir);
    const lat = vsub(ship.vel, vmul(dir, fwd));
    const fwdKeep = Math.exp(-this.DRAG_FWD * dt);
    const latKeep = Math.exp(-this.DRAG_LAT * dt);
    ship.vel = vadd(vmul(dir, fwd * fwdKeep), vmul(lat, latKeep));

    ship.pos = vadd(ship.pos, vmul(ship.vel, dt));

    // --- Map edges: clamp and kill outward velocity ---
    const b = World.bounds();
    const m = ship.radius;
    if (ship.pos.x < b.minX + m) { ship.pos.x = b.minX + m; if (ship.vel.x < 0) ship.vel.x = 0; }
    if (ship.pos.x > b.maxX - m) { ship.pos.x = b.maxX - m; if (ship.vel.x > 0) ship.vel.x = 0; }
    if (ship.pos.y < b.minY + m) { ship.pos.y = b.minY + m; if (ship.vel.y < 0) ship.vel.y = 0; }
    if (ship.pos.y > b.maxY - m) { ship.pos.y = b.maxY - m; if (ship.vel.y > 0) ship.vel.y = 0; }
  },
};

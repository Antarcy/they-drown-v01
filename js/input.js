// input.js - keyboard state. Uses e.code so key layout doesn't matter.

const Input = {
  keys: Object.create(null),    // held keys
  pressed: Object.create(null), // edge-triggered keys, cleared every frame

  init() {
    const self = this;
    window.addEventListener("keydown", function (e) {
      if (!self.keys[e.code]) self.pressed[e.code] = true;
      self.keys[e.code] = true;
      // Stop the page scrolling out from under the game.
      if (e.code === "ArrowUp" || e.code === "ArrowDown" ||
          e.code === "ArrowLeft" || e.code === "ArrowRight" ||
          e.code === "Space") {
        e.preventDefault();
      }
    });
    window.addEventListener("keyup", function (e) { self.keys[e.code] = false; });
    // Lost focus -> release everything (no stuck keys).
    window.addEventListener("blur", function () {
      self.keys = Object.create(null);
    });
  },

  down(code) { return !!this.keys[code]; },
  hit(code) { return !!this.pressed[code]; },
  endFrame() { this.pressed = Object.create(null); },

  // Sail: +1 hoist (W/Up), -1 ease/brake (S/Down).
  throttle() {
    let t = 0;
    if (this.down("KeyW") || this.down("ArrowUp")) t += 1;
    if (this.down("KeyS") || this.down("ArrowDown")) t -= 1;
    return t;
  },

  // Rudder: +1 right (D/Right), -1 left (A/Left).
  rudder() {
    let r = 0;
    if (this.down("KeyD") || this.down("ArrowRight")) r += 1;
    if (this.down("KeyA") || this.down("ArrowLeft")) r -= 1;
    return r;
  },
};

// main.js - boot, game loop, state machine.
// M1 scope: PORT stub + EXPEDITION live here; states/ files arrive in M2.

const Game = {
  canvas: null, ctx: null, dpr: 1,
  stateName: "", expedition: null,
  cam: v(0, 0), time: 0,

  boot() {
    this.canvas = document.getElementById("game");
    this.ctx = this.canvas.getContext("2d");
    Input.init();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.setState("PORT");

    let last = performance.now();
    const frame = (now) => {
      // Clamp dt (max 50ms) so a tab-switch can't tunnel physics.
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      this.time += dt;
      States[this.stateName].update(dt, this);
      this.render();
      Input.endFrame();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  },

  resize() {
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.floor(window.innerWidth * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(window.innerHeight * this.dpr));
    this.canvas.style.width = window.innerWidth + "px";
    this.canvas.style.height = window.innerHeight + "px";
  },

  setState(name) {
    const next = States[name];
    if (!next) throw new Error("unknown state: " + name);
    if (this.stateName && States[this.stateName].exit) {
      States[this.stateName].exit(this);
    }
    this.stateName = name;
    if (next.enter) next.enter(this);
  },

  render() {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    States[this.stateName].render(ctx, window.innerWidth, window.innerHeight, this);
  },
};

// ---------------------------------------------------------------- states

const States = {

  PORT: {
    enter() {},

    update(dt, g) {
      if (Input.hit("Enter") || Input.hit("NumpadEnter")) {
        g.setState("EXPEDITION");
      }
    },

    render(ctx, w, h) {
      ctx.fillStyle = "#06121f";
      ctx.fillRect(0, 0, w, h);
      ctx.textAlign = "center";

      ctx.fillStyle = "#e8e0d0";
      ctx.font = "bold 64px monospace";
      ctx.fillText("THEY DROWN", w / 2, h / 2 - 80);

      ctx.font = "18px monospace";
      ctx.fillStyle = "rgba(232,224,208,0.75)";
      ctx.fillText("Sail deep. Get paid. Try to come back.", w / 2, h / 2 - 40);

      ctx.fillStyle = "#ffd666";
      ctx.font = "20px monospace";
      ctx.fillText("Press ENTER to cast off", w / 2, h / 2 + 30);

      ctx.fillStyle = "rgba(223,232,240,0.55)";
      ctx.font = "14px monospace";
      ctx.fillText("W/S - sail      A/D - rudder      P - pause", w / 2, h / 2 + 70);

      ctx.textAlign = "left";
    },
  },

  EXPEDITION: {
    enter(g) {
      const ship = Ship.create();
      g.expedition = { ship: ship, paused: false };
      g.cam = v(ship.pos.x - window.innerWidth / 2,
                ship.pos.y - window.innerHeight / 2);
    },

    update(dt, g) {
      const ex = g.expedition;
      if (Input.hit("KeyP")) ex.paused = !ex.paused;
      if (Input.hit("Escape")) { g.setState("PORT"); return; }
      if (ex.paused) return;

      Ship.update(ex.ship, dt, Input);

      // Smooth camera follow.
      const tx = ex.ship.pos.x - window.innerWidth / 2;
      const ty = ex.ship.pos.y - window.innerHeight / 2;
      g.cam.x = lerp(g.cam.x, tx, damp(6, dt));
      g.cam.y = lerp(g.cam.y, ty, damp(6, dt));
    },

    render(ctx, w, h, g) {
      const ex = g.expedition;

      Render.water(ctx, g.cam, w, h);

      ctx.save();
      ctx.translate(-g.cam.x, -g.cam.y);
      Render.bounds(ctx);
      Render.home(ctx, g.time);
      Render.ship(ctx, ex.ship);
      ctx.restore();

      Render.hud(ctx, w, h, ex.ship);

      if (ex.paused) {
        ctx.fillStyle = "rgba(4,10,18,0.6)";
        ctx.fillRect(0, 0, w, h);
        ctx.textAlign = "center";
        ctx.fillStyle = "#e8e0d0";
        ctx.font = "bold 36px monospace";
        ctx.fillText("PAUSED", w / 2, h / 2);
        ctx.font = "16px monospace";
        ctx.fillText("P to resume | ESC to return to port", w / 2, h / 2 + 34);
        ctx.textAlign = "left";
      }
    },
  },
};

Game.boot();

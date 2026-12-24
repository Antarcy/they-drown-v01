// world.js - map shape, home port, depth tiers.

const World = {
  R: 2400,          // half-size of the square ocean (world units ~ px)
  PORT_MARGIN: 220, // keep Port Mercy inside the map edge

  home() { return v(-this.R + this.PORT_MARGIN, 0); },

  bounds() {
    return { minX: -this.R, maxX: this.R, minY: -this.R, maxY: this.R };
  },

  // Distance from Port Mercy, normalized by map radius.
  depth01(pos) { return vdist(pos, this.home()) / this.R; },

  // 0 = Shallows, 1 = Mid, 2 = Deep.
  depthTier(pos) { return clamp(Math.floor(3 * this.depth01(pos)), 0, 2); },

  tierName(tier) { return ["Shallows", "Mid", "Deep"][tier] || "Deep"; },
};

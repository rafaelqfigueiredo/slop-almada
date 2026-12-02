const SAMPLE_STEP = 2;

function densify(points, step) {
  const dense = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az, abridge = 0] = points[i], [bx, bz, bbridge = 0] = points[i + 1];
    const pieces = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    const bridge = abridge && bbridge ? 1 : 0;
    for (let k = 0; k < pieces; k++) dense.push({ x: ax + (bx - ax) * k / pieces, z: az + (bz - az) * k / pieces, bridge, t: k / pieces, edge: i });
  }
  const last = points[points.length - 1];
  dense.push({ x: last[0], z: last[1], bridge: 0, t: 1, edge: points.length - 2 });
  return dense;
}

function heights(dense, points, heightAt) {
  return dense.map((p) => {
    if (!p.bridge) return heightAt(p.x, p.z);
    const [ax, az] = points[p.edge], [bx, bz] = points[p.edge + 1];
    const ya = heightAt(ax, az), yb = heightAt(bx, bz);
    return ya + (yb - ya) * p.t;
  });
}

class TramTrack {
  constructor(points, heightAt, step = SAMPLE_STEP) {
    const dense = densify(points, step);
    this.xs = Float64Array.from(dense, (p) => p.x);
    this.zs = Float64Array.from(dense, (p) => p.z);
    this.ys = Float64Array.from(heights(dense, points, heightAt));
    this.bridge = Uint8Array.from(dense, (p) => p.bridge);
    this.cumulative = new Float64Array(dense.length);
    for (let i = 1; i < dense.length; i++) {
      this.cumulative[i] = this.cumulative[i - 1] + Math.hypot(this.xs[i] - this.xs[i - 1], this.zs[i] - this.zs[i - 1]);
    }
    this.length = this.cumulative[dense.length - 1];
  }

  segmentAt(s) {
    const last = this.cumulative.length - 2;
    if (s <= 0) return 0;
    if (s >= this.length) return last;
    let lo = 0, hi = last;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cumulative[mid] <= s) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  sample(s, out = {}) {
    const i = this.segmentAt(s);
    const span = this.cumulative[i + 1] - this.cumulative[i] || 1;
    const t = (s - this.cumulative[i]) / span;
    const dx = this.xs[i + 1] - this.xs[i], dz = this.zs[i + 1] - this.zs[i];
    out.x = this.xs[i] + dx * t;
    out.z = this.zs[i] + dz * t;
    out.y = this.ys[i] + (this.ys[i + 1] - this.ys[i]) * Math.min(1, Math.max(0, t));
    out.heading = Math.atan2(dx, dz);
    return out;
  }

  project(x, z) {
    let best = { s: 0, distance: Infinity };
    for (let i = 0; i < this.xs.length - 1; i++) {
      const ax = this.xs[i], az = this.zs[i], dx = this.xs[i + 1] - ax, dz = this.zs[i + 1] - az;
      const lengthSq = dx * dx + dz * dz || 1;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / lengthSq));
      const distance = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
      if (distance < best.distance) best = { s: this.cumulative[i] + Math.sqrt(lengthSq) * t, distance };
    }
    return best;
  }
}

export { TramTrack, SAMPLE_STEP };

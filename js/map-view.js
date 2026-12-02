const COLORS = {
  land: '#14223a',
  water: '#0a1a2e',
  waterLine: 'rgba(120, 170, 210, 0.07)',
  shore: '#2a5176',
  green: '#1a3a38',
  tree: '#2f6b57',
  building: '#26385a',
  buildingEdge: '#3a5282',
  lane: 'rgba(214, 200, 164, 0.62)',
  path: 'rgba(214, 200, 164, 0.34)',
  road: '#e9dcb6',
  main: '#f6ecca',
  casing: '#0d1829',
  gold: '#e6b84a',
  goldSoft: 'rgba(230, 184, 74, 0.55)',
  outside: 'rgba(5, 10, 20, 0.66)',
  tram: '#01a3e1',
  tramStop: '#ffffff'
};

const MAIN_WIDTH = 8;
const ROAD_WIDTH = 6;
const MAX_SCALE = 5;
const PAN_THRESHOLD = 6;
const DOUBLE_TAP_MS = 380;
const DOUBLE_TAP_DISTANCE = 24;
const HILL_CELL = 24;
const FOOTER_RESERVE = 150;
const SCALE_STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000];
const ZOOM_STEP = 1.5;
const PIN_HIT_RADIUS = 15;
const PLACE_FOCUS_SCALE = 1.6;
const LABEL_MIN_SCALE = 0.55;

const PLACE_KINDS = {
  landmark: 'Landmark', heritage: 'Heritage', museum: 'Museum', church: 'Church', park: 'Park', market: 'Market',
  ferry: 'Ferry', viewpoint: 'Viewpoint', theatre: 'Theatre'
};

const tracePolygons = (path, polygons) => {
  for (const ring of polygons) {
    ring.forEach(([x, z], i) => (i ? path.lineTo(x, z) : path.moveTo(x, z)));
    path.closePath();
  }
};

class MapView {
  constructor({ bounds, streets, buildings, trees, water, islands, green, places, popularPlaces = [], tram, player, heightAt, onTravel }) {
    this.bounds = bounds;
    this.streets = streets;
    this.trees = trees;
    this.places = places.filter((p) => p.x >= bounds.minX && p.x <= bounds.maxX && p.z >= bounds.minZ && p.z <= bounds.maxZ);
    this.popularPlaces = popularPlaces.filter((p) => p.x >= bounds.minX && p.x <= bounds.maxX && p.z >= bounds.minZ && p.z <= bounds.maxZ);
    this.selectedPlace = null;
    this.tram = tram;
    this.player = player;
    this.heightAt = heightAt;
    this.onTravel = onTravel;
    this.isOpen = false;
    this.waypoint = null;
    this.view = { x: 0, z: 0, scale: 1 };
    this.pointers = new Map();
    this.lastTap = null;
    this.staticDirty = true;
    this.frame = 0;

    this.root = document.getElementById('map-overlay');
    this.canvas = document.getElementById('map-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.staticLayer = document.createElement('canvas');
    this.travelButton = document.getElementById('map-travel');
    this.waypointText = document.getElementById('map-waypoint-text');
    this.scaleBar = document.getElementById('map-scale-bar');
    this.scaleLabel = document.getElementById('map-scale-label');

    this.paths = this.buildPaths({ buildings, water, islands, green });
    this.placeList = document.getElementById('map-places-list');
    this.placeToggle = document.getElementById('map-places-toggle');
    this.buildPlaceList();
    this.bindControls();
  }

  buildPaths({ buildings, water, islands, green }) {
    const buildingPath = new Path2D();
    for (const building of buildings) {
      for (const polygon of building.polygons) {
        tracePolygons(buildingPath, [polygon.outer.map((p) => [p.x, p.z]), ...polygon.holes.map((h) => h.map((p) => [p.x, p.z]))]);
      }
    }
    const waterPath = new Path2D();
    tracePolygons(waterPath, water);
    const islandPath = new Path2D();
    tracePolygons(islandPath, islands);
    const greenPath = new Path2D();
    tracePolygons(greenPath, green);

    const classed = { main: new Path2D(), road: new Path2D(), lane: new Path2D(), path: new Path2D() };
    for (const street of this.streets) {
      const kind = street.pedestrian ? 'path' : street.width >= MAIN_WIDTH ? 'main' : street.width >= ROAD_WIDTH ? 'road' : 'lane';
      street.points.forEach(([x, z], i) => (i ? classed[kind].lineTo(x, z) : classed[kind].moveTo(x, z)));
    }
    const tramPath = new Path2D();
    for (const rail of this.tram?.rails ?? []) {
      if (rail.service === 'siding') continue;
      rail.points.forEach(([x, z], i) => (i ? tramPath.lineTo(x, z) : tramPath.moveTo(x, z)));
    }
    return { buildingPath, waterPath, islandPath, greenPath, tramPath, ...classed };
  }

  get size() {
    return { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
  }

  fitScale() {
    const { width, height } = this.size;
    const w = this.bounds.maxX - this.bounds.minX, h = this.bounds.maxZ - this.bounds.minZ;
    return Math.min(width / w, (height - FOOTER_RESERVE) / h) * 0.94;
  }

  minScale() {
    return this.fitScale() * 0.6;
  }

  toScreen(x, z) {
    const { width, height } = this.size;
    return [(x - this.view.x) * this.view.scale + width / 2, (z - this.view.z) * this.view.scale + height / 2];
  }

  toWorld(sx, sy) {
    const { width, height } = this.size;
    return { x: (sx - width / 2) / this.view.scale + this.view.x, z: (sy - height / 2) / this.view.scale + this.view.z };
  }

  fitAll() {
    const scale = this.fitScale();
    this.view = {
      x: (this.bounds.minX + this.bounds.maxX) / 2,
      z: (this.bounds.minZ + this.bounds.maxZ) / 2 + FOOTER_RESERVE / 2 / scale,
      scale
    };
    this.staticDirty = true;
  }

  focusPlayer() {
    const p = this.player().position;
    this.view = { x: p.x, z: p.z, scale: Math.max(this.view.scale, Math.min(MAX_SCALE, this.fitScale() * 3)) };
    this.clampView();
    this.staticDirty = true;
  }

  clampView() {
    this.view.scale = Math.max(this.minScale(), Math.min(MAX_SCALE, this.view.scale));
    this.view.x = Math.max(this.bounds.minX, Math.min(this.bounds.maxX, this.view.x));
    this.view.z = Math.max(this.bounds.minZ, Math.min(this.bounds.maxZ, this.view.z));
  }

  zoomAt(sx, sy, factor) {
    const before = this.toWorld(sx, sy);
    this.view.scale *= factor;
    this.view.scale = Math.max(this.minScale(), Math.min(MAX_SCALE, this.view.scale));
    const { width, height } = this.size;
    this.view.x = before.x - (sx - width / 2) / this.view.scale;
    this.view.z = before.z - (sy - height / 2) / this.view.scale;
    this.clampView();
    this.staticDirty = true;
  }

  zoomCentered(factor) {
    const { width, height } = this.size;
    this.zoomAt(width / 2, height / 2, factor);
  }

  setWaypoint(point) {
    if (!this.selectedPlace || !point || point.x !== this.selectedPlace.x || point.z !== this.selectedPlace.z) this.selectedPlace = null;
    this.waypoint = point ? { x: Math.max(this.bounds.minX, Math.min(this.bounds.maxX, point.x)), z: Math.max(this.bounds.minZ, Math.min(this.bounds.maxZ, point.z)) } : null;
    this.updateWaypointCard();
  }

  updateWaypointCard() {
    const has = this.waypoint !== null;
    this.travelButton.disabled = !has;
    this.root.classList.toggle('has-waypoint', has);
    if (!has) {
      this.waypointText.textContent = 'Click the map to set a waypoint';
      this.markSelectedInList();
      return;
    }
    const p = this.player().position;
    const metres = Math.hypot(this.waypoint.x - p.x, this.waypoint.z - p.z);
    const away = `${metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres / 10) * 10} m`} away`;
    this.waypointText.textContent = this.selectedPlace ? `${this.selectedPlace.name}, ${away}` : `Waypoint set, ${away}`;
    this.markSelectedInList();
  }

  selectPlace(place, { focus = false } = {}) {
    this.selectedPlace = place;
    this.setWaypoint({ x: place.x, z: place.z });
    if (focus) {
      this.view = { x: place.x, z: place.z, scale: Math.max(this.view.scale, this.fitScale() * PLACE_FOCUS_SCALE) };
      this.clampView();
      this.staticDirty = true;
    }
  }

  placeAt(sx, sy) {
    let best = null, bestDistance = PIN_HIT_RADIUS;
    for (const place of this.popularPlaces) {
      const [px, py] = this.toScreen(place.x, place.z);
      const distance = Math.hypot(px - sx, py - sy);
      if (distance <= bestDistance) { best = place; bestDistance = distance; }
    }
    return best;
  }

  buildPlaceList() {
    if (!this.placeList) return;
    this.placeItems = new Map();
    for (const place of this.popularPlaces) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'map-place';
      button.classList.toggle('is-top', place.top);
      const rank = document.createElement('span');
      rank.className = 'map-place-rank';
      rank.textContent = String(place.rank);
      const name = document.createElement('span');
      name.className = 'map-place-name';
      name.textContent = place.name;
      const kind = document.createElement('span');
      kind.className = 'map-place-kind';
      kind.textContent = PLACE_KINDS[place.kind] ?? '';
      button.append(rank, name, kind);
      button.addEventListener('click', () => this.selectPlace(place, { focus: true }));
      button.addEventListener('dblclick', () => this.travel());
      item.append(button);
      this.placeList.append(item);
      this.placeItems.set(place, button);
    }
    document.getElementById('map-places-count').textContent = String(this.popularPlaces.length);
    if (window.matchMedia('(max-width: 820px)').matches) {
      this.placeToggle.setAttribute('aria-expanded', 'false');
      this.placeList.parentElement.classList.add('is-collapsed');
    }
    this.placeToggle?.addEventListener('click', () => {
      const open = this.placeToggle.getAttribute('aria-expanded') !== 'true';
      this.placeToggle.setAttribute('aria-expanded', String(open));
      this.placeList.parentElement.classList.toggle('is-collapsed', !open);
    });
  }

  markSelectedInList() {
    if (!this.placeItems) return;
    for (const [place, button] of this.placeItems) {
      const selected = place === this.selectedPlace;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-current', String(selected));
      if (selected) button.scrollIntoView({ block: 'nearest' });
    }
  }

  travel() {
    if (!this.waypoint) return;
    this.onTravel(this.waypoint);
  }

  open() {
    if (this.isOpen) return;
    this.isOpen = true;
    this.root.hidden = false;
    requestAnimationFrame(() => this.root.classList.add('is-open'));
    this.resize();
    this.fitAll();
    this.updateWaypointCard();
    this.heightLayer = this.buildHeightLayer();
    this.loop();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.root.classList.remove('is-open');
    this.root.hidden = true;
    this.pointers.clear();
    cancelAnimationFrame(this.frame);
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  resize() {
    const ratio = window.devicePixelRatio || 1;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    for (const c of [this.canvas, this.staticLayer]) {
      c.width = Math.round(w * ratio);
      c.height = Math.round(h * ratio);
    }
    this.ratio = ratio;
    this.staticDirty = true;
  }

  bindControls() {
    const canvas = this.canvas;
    window.addEventListener('resize', () => {
      if (!this.isOpen) return;
      this.resize();
      this.clampView();
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      this.zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    }, { passive: false });

    canvas.addEventListener('pointerdown', (e) => {
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, moved: false });
      this.gesture = null;
      if (this.pointers.size === 2) this.gesture = this.pinchState();
    });

    canvas.addEventListener('pointermove', (e) => {
      const pointer = this.pointers.get(e.pointerId);
      if (!pointer) return;
      const dx = e.clientX - pointer.x, dy = e.clientY - pointer.y;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (Math.hypot(e.clientX - pointer.startX, e.clientY - pointer.startY) > PAN_THRESHOLD) pointer.moved = true;
      if (this.pointers.size === 1 && pointer.moved) {
        this.view.x -= dx / this.view.scale;
        this.view.z -= dy / this.view.scale;
        this.clampView();
        this.staticDirty = true;
        canvas.classList.add('is-panning');
      } else if (this.pointers.size === 2 && this.gesture) {
        const now = this.pinchState();
        const rect = canvas.getBoundingClientRect();
        this.zoomAt(now.cx - rect.left, now.cy - rect.top, now.distance / this.gesture.distance);
        this.view.x -= (now.cx - this.gesture.cx) / this.view.scale;
        this.view.z -= (now.cy - this.gesture.cy) / this.view.scale;
        this.clampView();
        this.gesture = now;
        for (const p of this.pointers.values()) p.moved = true;
      }
    });

    const finish = (e) => {
      const pointer = this.pointers.get(e.pointerId);
      if (!pointer) return;
      const wasSingle = this.pointers.size === 1;
      this.pointers.delete(e.pointerId);
      canvas.classList.remove('is-panning');
      this.gesture = null;
      if (e.type === 'pointerup' && wasSingle && !pointer.moved) this.tap(e);
    };
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);

    canvas.addEventListener('dblclick', (e) => {
      const rect = canvas.getBoundingClientRect();
      const place = this.placeAt(e.clientX - rect.left, e.clientY - rect.top);
      if (place) this.selectPlace(place);
      else this.setWaypoint(this.toWorld(e.clientX - rect.left, e.clientY - rect.top));
      this.travel();
    });

    document.getElementById('map-zoom-in').addEventListener('click', () => this.zoomCentered(ZOOM_STEP));
    document.getElementById('map-zoom-out').addEventListener('click', () => this.zoomCentered(1 / ZOOM_STEP));
    document.getElementById('map-locate').addEventListener('click', () => this.focusPlayer());
    document.getElementById('map-close').addEventListener('click', () => this.close());
    this.travelButton.addEventListener('click', () => this.travel());

    window.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      e.stopImmediatePropagation();
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'KeyM' || e.code === 'Escape') this.close();
      else if (e.code === 'KeyT') this.travel();
      else if (e.code === 'Equal' || e.code === 'NumpadAdd') this.zoomCentered(ZOOM_STEP);
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract') this.zoomCentered(1 / ZOOM_STEP);
      else if (e.code === 'KeyL') this.focusPlayer();
    }, true);
    window.addEventListener('keyup', (e) => {
      if (this.isOpen) e.stopImmediatePropagation();
    }, true);
  }

  pinchState() {
    const [a, b] = [...this.pointers.values()];
    return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  }

  tap(e) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const now = performance.now();
    const last = this.lastTap;
    this.lastTap = { sx, sy, at: now };
    const place = this.placeAt(sx, sy);
    const point = place ? { x: place.x, z: place.z } : this.toWorld(sx, sy);
    if (place) this.selectPlace(place);
    else this.setWaypoint(point);
    const doubleTap = e.pointerType === 'touch' && last && now - last.at < DOUBLE_TAP_MS && Math.hypot(sx - last.sx, sy - last.sy) < DOUBLE_TAP_DISTANCE;
    if (doubleTap) this.travel();
  }

  buildHeightLayer() {
    if (!this.heightAt) return null;
    const { minX, maxX, minZ, maxZ } = this.bounds;
    const cols = Math.ceil((maxX - minX) / HILL_CELL), rows = Math.ceil((maxZ - minZ) / HILL_CELL);
    const height = (c, r) => this.heightAt(minX + c * HILL_CELL, minZ + r * HILL_CELL);
    const grid = new Float32Array((cols + 1) * (rows + 1));
    let low = Infinity, high = -Infinity;
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const h = height(c, r);
        grid[r * (cols + 1) + c] = h;
        low = Math.min(low, h);
        high = Math.max(high, h);
      }
    }
    if (!(high - low > 0.5)) return null;
    const layer = document.createElement('canvas');
    layer.width = cols;
    layer.height = rows;
    const image = layer.getContext('2d').createImageData(cols, rows);
    const at = (c, r) => grid[Math.min(rows, Math.max(0, r)) * (cols + 1) + Math.min(cols, Math.max(0, c))];
    const light = [-0.5, 0.8, -0.5];
    const lightLength = Math.hypot(...light);
    const flat = light[1] / lightLength;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const dx = (at(c + 1, r) - at(c - 1, r)) / (2 * HILL_CELL);
        const dz = (at(c, r + 1) - at(c, r - 1)) / (2 * HILL_CELL);
        const length = Math.hypot(dx, 1, dz);
        const shade = (-dx * light[0] + light[1] - dz * light[2]) / (length * lightLength) - flat;
        const i = (r * cols + c) * 4;
        const lit = shade > 0;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = lit ? 255 : 0;
        image.data[i + 3] = Math.min(110, Math.abs(shade) * 520);
      }
    }
    layer.getContext('2d').putImageData(image, 0, 0);
    return layer;
  }

  drawStatic() {
    const ctx = this.staticLayer.getContext('2d');
    const { width, height } = this.size;
    const { scale } = this.view;
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.fillStyle = COLORS.land;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.translate(width / 2 - this.view.x * scale, height / 2 - this.view.z * scale);
    ctx.scale(scale, scale);

    ctx.fillStyle = COLORS.water;
    ctx.fill(this.paths.waterPath);
    ctx.save();
    ctx.clip(this.paths.waterPath);
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.strokeStyle = COLORS.waterLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = -(height % 16); y < height; y += 16) {
      for (let x = 0; x < width; x += 40) {
        ctx.moveTo(x + ((y / 16) % 2) * 20, y);
        ctx.quadraticCurveTo(x + 5 + ((y / 16) % 2) * 20, y - 3, x + 10 + ((y / 16) % 2) * 20, y);
      }
    }
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = COLORS.land;
    ctx.fill(this.paths.islandPath);
    ctx.strokeStyle = COLORS.shore;
    ctx.lineWidth = 1.5 / scale;
    ctx.lineJoin = 'round';
    ctx.stroke(this.paths.waterPath);
    ctx.stroke(this.paths.islandPath);

    ctx.fillStyle = COLORS.green;
    ctx.fill(this.paths.greenPath);

    if (this.heightLayer) {
      ctx.drawImage(this.heightLayer, this.bounds.minX, this.bounds.minZ, this.heightLayer.width * HILL_CELL, this.heightLayer.height * HILL_CELL);
    }

    ctx.fillStyle = COLORS.building;
    ctx.fill(this.paths.buildingPath, 'evenodd');
    if (scale > 0.9) {
      ctx.strokeStyle = COLORS.buildingEdge;
      ctx.lineWidth = 0.8 / scale;
      ctx.stroke(this.paths.buildingPath);
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const stroke = (path, width, color, casing) => {
      const px = Math.max(width * scale, casing ? 1.6 : 1) / scale;
      if (casing) {
        ctx.strokeStyle = COLORS.casing;
        ctx.lineWidth = px + 2.4 / scale;
        ctx.stroke(path);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = px;
      ctx.stroke(path);
    };
    ctx.setLineDash([]);
    stroke(this.paths.path, 2, COLORS.path, false);
    stroke(this.paths.lane, 4, COLORS.lane, true);
    stroke(this.paths.road, 6, COLORS.road, true);
    stroke(this.paths.main, 9, COLORS.main, true);
    stroke(this.paths.tramPath, 3.2, COLORS.tram, true);
    ctx.setLineDash([2 / scale, 5 / scale]);
    ctx.strokeStyle = COLORS.tramStop;
    ctx.lineWidth = 1 / scale;
    ctx.stroke(this.paths.tramPath);
    ctx.setLineDash([]);
    ctx.restore();

    const treeSize = Math.max(1.6, Math.min(4.5, 3.2 * scale));
    ctx.fillStyle = COLORS.tree;
    ctx.globalAlpha = 0.85;
    for (let i = 0; i < this.trees.length; i += 2) {
      const [sx, sy] = this.toScreen(this.trees[i], this.trees[i + 1]);
      if (sx < -4 || sy < -4 || sx > width + 4 || sy > height + 4) continue;
      ctx.beginPath();
      ctx.arc(sx, sy, treeSize / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    this.drawOutside(ctx, width, height);
    this.staticDirty = false;
  }

  drawOutside(ctx, width, height) {
    const [x0, y0] = this.toScreen(this.bounds.minX, this.bounds.minZ);
    const [x1, y1] = this.toScreen(this.bounds.maxX, this.bounds.maxZ);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.fillStyle = COLORS.outside;
    ctx.fill('evenodd');
    ctx.strokeStyle = COLORS.goldSoft;
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 5]);
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
    ctx.restore();
  }

  drawPlaces(ctx) {
    ctx.save();
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const place of this.places) {
      const [sx, sy] = this.toScreen(place.x, place.z);
      ctx.fillStyle = COLORS.gold;
      ctx.strokeStyle = COLORS.casing;
      ctx.lineWidth = 2.5;
      if (place.kind !== 'district') {
        ctx.beginPath();
        ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fill();
      }
      const label = place.kind === 'district' ? place.name.toUpperCase() : place.name;
      ctx.letterSpacing = place.kind === 'district' ? '2.4px' : '0.4px';
      ctx.textAlign = place.kind === 'district' ? 'center' : 'left';
      const lx = place.kind === 'district' ? sx : sx + 9;
      ctx.lineWidth = 3.5;
      ctx.strokeText(label, lx, sy);
      ctx.fillStyle = place.kind === 'district' ? 'rgba(230, 184, 74, 0.9)' : '#f6ecca';
      ctx.fillText(label, lx, sy);
    }
    ctx.restore();
  }

  drawPopularPlaces(ctx) {
    const { width, height } = this.size;
    const visible = this.popularPlaces.map((place) => ({ place, at: this.toScreen(place.x, place.z) }))
      .filter(({ at }) => at[0] > -20 && at[1] > -20 && at[0] < width + 20 && at[1] < height + 20);
    ctx.save();
    ctx.lineJoin = 'round';
    for (const { place, at: [sx, sy] } of [...visible].reverse()) {
      const selected = place === this.selectedPlace;
      const radius = selected ? 6.5 : place.top ? 5.2 : 3.8;
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = COLORS.casing;
      ctx.fillStyle = place.top || selected ? COLORS.gold : '#d9cfb2';
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fill();
      if (place.top || selected) {
        ctx.strokeStyle = selected ? '#fff6dc' : COLORS.goldSoft;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(sx, sy, radius + 3.4, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.textBaseline = 'middle';
    ctx.letterSpacing = '0.3px';
    const taken = [];
    const labelled = visible.filter(({ place }) => place === this.selectedPlace || place.top || this.view.scale >= LABEL_MIN_SCALE);
    labelled.sort((a, b) => (b.place === this.selectedPlace) - (a.place === this.selectedPlace) || a.place.rank - b.place.rank);
    for (const { place, at: [sx, sy] } of labelled) {
      const selected = place === this.selectedPlace;
      ctx.font = `${selected || place.top ? 700 : 600} 11.5px Inter, system-ui, sans-serif`;
      const textWidth = ctx.measureText(place.name).width;
      const rect = { x0: sx + 11, x1: sx + 11 + textWidth, y0: sy - 8, y1: sy + 8 };
      if (!selected && taken.some((t) => rect.x0 < t.x1 + 4 && rect.x1 > t.x0 - 4 && rect.y0 < t.y1 && rect.y1 > t.y0)) continue;
      taken.push(rect);
      ctx.textAlign = 'left';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = COLORS.casing;
      ctx.strokeText(place.name, rect.x0, sy);
      ctx.fillStyle = selected || place.top ? '#fff1c7' : '#f6ecca';
      ctx.fillText(place.name, rect.x0, sy);
    }
    ctx.restore();
  }

  drawTram(ctx) {
    if (!this.tram) return;
    ctx.save();
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.letterSpacing = '0.4px';
    for (const stop of this.tram.stops) {
      const [sx, sy] = this.toScreen(stop.x, stop.z);
      ctx.fillStyle = COLORS.tramStop;
      ctx.strokeStyle = COLORS.tram;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(sx, sy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = COLORS.casing;
      ctx.lineWidth = 3.5;
      ctx.strokeText(stop.name, sx + 10, sy);
      ctx.fillStyle = '#bfe9fa';
      ctx.fillText(stop.name, sx + 10, sy);
    }
    for (const position of this.tram.trams()) {
      const [sx, sy] = this.toScreen(position.x, position.z);
      ctx.fillStyle = COLORS.tram;
      ctx.strokeStyle = COLORS.tramStop;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(sx - 3.5, sy - 3.5, 7, 7, 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  drawWaypoint(ctx, time) {
    if (!this.waypoint) return;
    const [wx, wy] = this.toScreen(this.waypoint.x, this.waypoint.z);
    const [px, py] = this.toScreen(this.player().position.x, this.player().position.z);
    ctx.save();
    ctx.strokeStyle = COLORS.goldSoft;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([2, 6]);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(wx, wy);
    ctx.stroke();
    ctx.setLineDash([]);

    const pulse = (time / 1400) % 1;
    ctx.strokeStyle = `rgba(230, 184, 74, ${0.5 * (1 - pulse)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(wx, wy, 6 + pulse * 18, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = COLORS.gold;
    ctx.strokeStyle = '#0d1829';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(wx, wy);
    ctx.bezierCurveTo(wx - 4, wy - 9, wx - 10, wy - 13, wx - 10, wy - 20);
    ctx.arc(wx, wy - 20, 10, Math.PI, 0);
    ctx.bezierCurveTo(wx + 10, wy - 13, wx + 4, wy - 9, wx, wy);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.fillStyle = '#0d1829';
    ctx.beginPath();
    ctx.arc(wx, wy - 20, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawPlayer(ctx, time) {
    const player = this.player();
    const [sx, sy] = this.toScreen(player.position.x, player.position.z);
    const pulse = (time / 1800) % 1;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.fillStyle = `rgba(230, 184, 74, ${0.28 * (1 - pulse)})`;
    ctx.beginPath();
    ctx.arc(0, 0, 8 + pulse * 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(-player.heading);
    ctx.fillStyle = COLORS.gold;
    ctx.strokeStyle = '#0d1829';
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 10);
    ctx.lineTo(7, -7);
    ctx.lineTo(0, -3);
    ctx.lineTo(-7, -7);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }

  updateScaleBar() {
    const target = 110 / this.view.scale;
    const metres = SCALE_STEPS.filter((s) => s <= target).pop() ?? SCALE_STEPS[0];
    const width = `${Math.round(metres * this.view.scale)}px`;
    const label = metres >= 1000 ? `${metres / 1000} km` : `${metres} m`;
    if (this.scaleBar.style.width !== width) this.scaleBar.style.width = width;
    if (this.scaleLabel.textContent !== label) this.scaleLabel.textContent = label;
  }

  loop = (time = performance.now()) => {
    if (!this.isOpen) return;
    if (this.staticDirty) this.drawStatic();
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.staticLayer, 0, 0);
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.drawPlaces(ctx);
    this.drawPopularPlaces(ctx);
    this.drawTram(ctx);
    this.drawWaypoint(ctx, time);
    this.drawPlayer(ctx, time);
    this.updateScaleBar();
    this.frame = requestAnimationFrame(this.loop);
  };
}

export { MapView };

import * as THREE from 'three/webgpu';
import { groundHeight } from './terrain.js';

const HOVER = { top: 30, other: 22 };
const RANGE = { top: 900, other: 340 };
const NEAR_FADE = [18, 46];
const SCREEN_HEIGHT = 0.056;
const FADE_SPEED = 6;
const PAD = 8;
const FONT = '600 34px Inter, system-ui, sans-serif';
const MAX_LINE = 560;
const INK = { cream: '#f6ecca', gold: '#f0c85a', panel: 'rgba(4, 9, 18, 0.92)' };

const smoothstep = (edge0, edge1, x) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export function wrapName(name, measure, maxWidth) {
  if (measure(name) <= maxWidth || !name.includes(' ')) return [name];
  const words = name.split(' ');
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const width = Math.max(measure(lines[0]), measure(lines[1]));
    if (!best || width < best.width) best = { lines, width };
  }
  return best.lines;
}

function drawLabel(place) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = FONT;
  const lines = wrapName(place.name, (text) => ctx.measureText(text).width, MAX_LINE);
  const textWidth = Math.min(MAX_LINE, Math.max(...lines.map((line) => ctx.measureText(line).width)));
  const lineHeight = 42, dot = 16, padX = 26, padY = 16, tail = 16;
  const width = Math.ceil(textWidth + padX * 2 + dot + 12), bodyHeight = lines.length * lineHeight + padY * 2;
  canvas.width = width + 6;
  canvas.height = bodyHeight + tail + 6;
  const accent = place.top ? INK.gold : INK.cream;
  ctx.translate(3, 3);
  ctx.beginPath();
  ctx.roundRect(0, 0, width, bodyHeight, bodyHeight / 2 > 34 ? 26 : bodyHeight / 2);
  ctx.moveTo(width / 2 - 12, bodyHeight - 1);
  ctx.lineTo(width / 2, bodyHeight + tail);
  ctx.lineTo(width / 2 + 12, bodyHeight - 1);
  ctx.fillStyle = INK.panel;
  ctx.fill();
  ctx.lineWidth = place.top ? 3 : 1.5;
  ctx.strokeStyle = place.top ? INK.gold : 'rgba(246, 236, 202, 0.45)';
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(padX + dot / 2, bodyHeight / 2, place.top ? dot / 2 : dot / 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = FONT;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = place.top ? '#fff6dc' : INK.cream;
  lines.forEach((line, i) => ctx.fillText(line, padX + dot + 12, padY + lineHeight * (i + 0.5) + 1, MAX_LINE));
  return canvas;
}

export function createPlaceMarkers({ scene, camera, places }) {
  const group = new THREE.Group();
  group.name = 'PlaceMarkers';
  scene.add(group);
  const markers = places.map((place) => {
    const canvas = drawLabel(place);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, fog: false });
    const sprite = new THREE.Sprite(material);
    sprite.center.set(0.5, 0);
    sprite.renderOrder = 1000 - place.rank;
    sprite.frustumCulled = false;
    sprite.visible = false;
    group.add(sprite);
    const hover = place.top ? HOVER.top : HOVER.other;
    sprite.position.set(place.x, groundHeight(place.x, place.z) + hover, place.z);
    sprite.matrixAutoUpdate = true;
    return { place, sprite, aspect: canvas.width / canvas.height, shown: 0, range: place.top ? RANGE.top : RANGE.other };
  }).sort((a, b) => a.place.rank - b.place.rank);

  const projected = new THREE.Vector3();
  const kept = [];

  function update(dt, brightness = 1) {
    const viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const aspect = camera.aspect;
    kept.length = 0;
    for (const marker of markers) {
      const { sprite, place } = marker;
      const distance = camera.position.distanceTo(sprite.position);
      let target = (1 - smoothstep(marker.range * 0.7, marker.range, distance)) * smoothstep(NEAR_FADE[0], NEAR_FADE[1], distance);
      if (target > 0) {
        projected.copy(sprite.position).project(camera);
        const height = Math.min(Math.max(distance * viewHeight * SCREEN_HEIGHT, 1.4), place.top ? 60 : 36);
        const halfWidth = (height * marker.aspect) / (distance * viewHeight * aspect);
        const halfHeight = height / (distance * viewHeight);
        const rect = { x0: projected.x - halfWidth - PAD / 400, x1: projected.x + halfWidth + PAD / 400, y0: projected.y, y1: projected.y + halfHeight * 2 + PAD / 400 };
        const behind = projected.z > 1 || projected.z < -1;
        const offscreen = rect.x1 < -1 || rect.x0 > 1 || rect.y1 < -1 || rect.y0 > 1;
        const covered = kept.some((k) => rect.x0 < k.x1 && rect.x1 > k.x0 && rect.y0 < k.y1 && rect.y1 > k.y0);
        if (behind || offscreen || covered) target = 0;
        else if (target > 0.02) kept.push(rect);
        sprite.scale.set(height * marker.aspect, height, 1);
      }
      marker.shown += (target - marker.shown) * Math.min(1, dt * FADE_SPEED);
      if (Math.abs(marker.shown - target) < 0.002) marker.shown = target;
      sprite.visible = marker.shown > 0.01;
      if (sprite.visible) sprite.updateMatrixWorld();
      sprite.material.opacity = marker.shown * (place.top ? 1 : 0.92);
      sprite.material.color.setScalar(brightness);
    }
  }

  return { update, group };
}

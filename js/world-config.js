// World frame: metres, x east, z south, origin at lat 38.6836, lon -9.1535 (tools/build-osm.mjs, bearing 0). The bounds are the terrain grid (tools/build-terrain.mjs).
const WORLD_BOUNDS = { minX: -2176, maxX: 1224, minZ: -1216, maxZ: 1792 };

const SPAWN = { x: -88, z: 524, heading: 2.12 };

function isTypingInField(e) {
  return e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT');
}

export { WORLD_BOUNDS, SPAWN, isTypingInField };

// World frame: metres, x east, z south, origin at lat 38.6836, lon -9.1535 (tools/build-osm.mjs, bearing 0).
const WORLD_BOUNDS = { minX: -760, maxX: 760, minZ: -720, maxZ: 920 };

const SPAWN = { x: -184.7, z: 462, heading: 0.239 };

function isTypingInField(e) {
  return e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT');
}

export { WORLD_BOUNDS, SPAWN, isTypingInField };

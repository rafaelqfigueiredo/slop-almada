// Street ways that run high on a bridge deck, such as the motorway over the Ponte 25 de Abril and
// its approach viaducts, are not ground streets: drawn on the terrain they would lie on the river
// and traffic would drive on the water. landmarks.js draws that deck. Removed in place, once, before
// anything reads the streets (terrain.js).

function inRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// outlines: bridge deck rings. A way is on the deck when most of its points lie inside one.
function dropElevatedStreets(streets, outlines) {
  if (!outlines.length) return 0;
  let removed = 0;
  for (let i = streets.length - 1; i >= 0; i--) {
    const points = streets[i].points;
    const inside = points.filter(([x, z]) => outlines.some((ring) => inRing(x, z, ring))).length;
    if (inside >= Math.max(2, points.length * 0.6)) {
      streets.splice(i, 1);
      removed++;
    }
  }
  return removed;
}

export { dropElevatedStreets };

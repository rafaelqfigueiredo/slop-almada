# Almada

A walk through Almada Velha and Cacilhas, Portugal, among real OpenStreetMap buildings and trees.
Built with three.js (WebGPU and TSL), in daylight, on foot.

## Run

The game is a static site with no build step.
It needs a browser with WebGPU, such as a recent Chrome.

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Controls

- Keyboard: W and S walk, A and D turn, Space jumps, drag to orbit the camera.
- Touch: on-screen stick and jump button.
- Gamepad: left stick walks, button A jumps, button Y cycles the camera.
- Keys 1 to 3 or V change camera, N toggles sound, H hides the HUD.
- M opens the full-screen map (also the Map button), and M or Esc closes it.
  Drag to pan, scroll or pinch to zoom, click or tap to set a waypoint, then press T, use the Travel here button, or double-click to travel there.
  A waypoint inside a building or in the water moves to the nearest street.
  T also travels to the current waypoint when the map is closed.

## The ground

The game walks on real terrain.
`js/terrain.js` is the one place that knows the ground: `groundHeight(x, z)` gives the height in metres above sea level, and `isWater(x, z)`, `isWalkable(x, z)`, `groundSlope(x, z)` and `lowestGroundUnder(polygons)` answer the rest.
The terrain mesh, the street ribbons, the buildings, the trees, the camera and the player all read it.
Buildings stand on the ground without digging it: `js/building-foundations.js` cuts each wall into runs that start their storeys on their own ground (shop fronts on the pavement), with a foundation skirt reaching down to the lowest ground under the run.
Land at sea level is the Tagus, drawn as a water plane, and the shoreline and slopes steeper than about 24 degrees stop the player.

## Pigeons

`js/pigeons.js` puts up to 64 flocks of 5 to 12 city pigeons on open ground near the streets: squares, the waterfront and pedestrian streets.
`js/pigeon-placement.js` chooses the spots from the street and building data, never inside or near buildings and never in water, and the birds stand on `groundHeight(x, z)`.
`js/pigeon-flock.js` is the state machine: idle pecking and shuffling, a scatter when the player comes within 8 m (further when walking fast), a low circle inside the open space around the flock, a flight to another spot that is clear of buildings, and settling.
One instanced mesh draws all birds, with the wing flap and head bobs done in the vertex shader (`js/pigeon-model.js`), and flocks beyond about 170 m are not simulated or drawn.
The sound is a quiet cooing near an idle flock and a wing flutter when one scatters, both in the audio modules and muted with the rest of the sound.

## Regenerating the data

The generators need Node 18 or newer.
The area is the bbox `38.668,-9.178,38.694,-9.140`, about 3 km by 3 km.

```sh
node tools/build-osm.mjs --bbox 38.668,-9.178,38.694,-9.140 --origin 38.6836,-9.1535 --bearing 0
node tools/build-osm-streets.mjs --bbox 38.668,-9.178,38.694,-9.140 --origin 38.6836,-9.1535 --bearing 0
node tools/build-terrain.mjs --bbox 38.6675,-9.1785,38.6945,-9.1395 --origin 38.6836,-9.1535 --bearing 0 --step 8
node tools/build-osm-map.mjs --bbox 38.662,-9.182,38.706,-9.125 --origin 38.6836,-9.1535 --bearing 0
```

The first writes `js/building-geodata.*` and `js/tree-geodata.*`.
The second writes `js/street-geodata.*`.
The third writes `js/terrain-geodata.*`, a height grid every 8 m, padded by about 50 m so no building hangs over its edge.
The fourth writes `js/map-geodata.js`, the shoreline, green areas and place labels the map draws, over a wider box than the playable area.
Facade colours, azulejo tiling and details are chosen per building from its position, not from its construction year.

The OpenStreetMap downloads are split into tiles of about 1.5 km, and every raw response is cached in `~/.cache/slop-almada`, along with the elevation tiles, so reruns work offline.
Set `SLOP_ALMADA_CACHE` to use another directory.

## Credits

- Based on [mrdoob/slop-newyork](https://github.com/mrdoob/slop-newyork), MIT licensed.
- [three.js](https://threejs.org).
- Map data (c) OpenStreetMap contributors, available under the ODbL.
- Elevation from [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) (Terrarium encoding), which combine SRTM, NASADEM and national datasets, see the [attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).

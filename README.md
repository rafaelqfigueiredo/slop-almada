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

## Regenerating the data

The generators need Node 18 or newer and download from the Overpass API.

```sh
node tools/build-osm.mjs --bbox 38.676,-9.162,38.690,-9.145 --origin 38.6836,-9.1535 --bearing 0 --default-year 1930 --save /tmp/almada.json
node tools/build-osm-streets.mjs --bbox 38.676,-9.162,38.690,-9.145 --origin 38.6836,-9.1535 --bearing 0
node tools/build-osm-map.mjs --bbox 38.662,-9.182,38.706,-9.125 --origin 38.6836,-9.1535 --bearing 0
```

The first writes `js/building-geodata.*` and `js/tree-geodata.*`.
The second writes `js/street-geodata.js`.
The third writes `js/map-geodata.js`, the shoreline, green areas and place labels the map draws, over a wider box than the playable area so the map keeps working when that grows.
Facade styles follow construction year, and buildings without a year use `--default-year`.
1930 gives the old town masonry facades.

## Credits

- Based on [mrdoob/slop-newyork](https://github.com/mrdoob/slop-newyork), MIT licensed.
- [three.js](https://threejs.org).
- Map data (c) OpenStreetMap contributors, available under the ODbL.

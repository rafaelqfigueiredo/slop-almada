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

## Regenerating the data

Both generators need Node 18 or newer and download from the Overpass API.

```sh
node tools/build-osm.mjs --bbox 38.676,-9.162,38.690,-9.145 --origin 38.6836,-9.1535 --bearing 0 --default-year 1930 --save /tmp/almada.json
node tools/build-osm-streets.mjs --bbox 38.676,-9.162,38.690,-9.145 --origin 38.6836,-9.1535 --bearing 0
```

The first writes `js/building-geodata.*` and `js/tree-geodata.*`.
The second writes `js/street-geodata.js`.
Facade styles follow construction year, and buildings without a year use `--default-year`.
1930 gives the old town masonry facades.

## Credits

- Based on [mrdoob/slop-newyork](https://github.com/mrdoob/slop-newyork), MIT licensed.
- [three.js](https://threejs.org).
- Map data (c) OpenStreetMap contributors, available under the ODbL.

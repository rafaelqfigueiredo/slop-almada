# Almada

Walk and drive through Almada and Cacilhas, Portugal, built from real OpenStreetMap and LiDAR data with three.js (WebGPU and TSL).

**Play:** https://rafaelqfigueiredo.github.io/slop-almada/ (needs a browser with WebGPU, such as a recent Chrome).

| | |
|:-:|:-:|
| ![Walking down Rua Cândido dos Reis](docs/media/walk.webp) | ![Taking a car down the avenue](docs/media/drive.webp) |
| **Walk** the real streets, past esplanadas full at lunchtime | **Drive** any car, parked or in traffic |
| ![Knocking over an esplanada](docs/media/smash.webp) | ![The map and fast travel](docs/media/map.webp) |
| **Crash** into tables, bins, trees and people (they get up again) | **Map:** pick a place and travel there |
| ![Tram and bus at São João Baptista](docs/media/tram.webp) | ![Afternoon to night](docs/media/daynight.webp) |
| **Trams and buses** call at the real stops; people wait and board | **Day and night:** windows light up, shops close by their real hours |
| ![Umbrellas in the rain](docs/media/rain.webp) | ![The river at Cacilhas](docs/media/river.webp) |
| **Weather**, including live weather from IPMA | **The Tagus:** ferries, gulls, sailboats and a cargo ship |

## Run locally

It is a static site with no build step:

```sh
python3 -m http.server 8000   # then open http://localhost:8000
node --test tests/*.test.cjs tests/*.test.mjs
```

## Controls

| | |
|---|---|
| Walk | W / S, turn A / D, Space jumps, drag to orbit |
| Drive | F near any car to get in or out; W / S, A / D, Space handbrake, G horn, R back on the road |
| Games | J taxi job, K time trials; drifting scores a combo |
| Map | M opens it; click a place or a spot, then T to travel there |
| View | V or 1–3 camera, N sound, H hide the HUD |
| Sky | time and weather buttons; **Now** follows the Lisbon clock and **Live** uses today's IPMA forecast |

Touch and gamepad work too.
URL parameters: `?time=now|8:30|midday|…`, `?weather=live|rain|…`, `?cycle=<minutes per day>`, `?at=x,z`.

## What is real

- **Ground and buildings:** the 2 m LiDAR terrain and building heights (DGT), and OpenStreetMap footprints and storey counts.
- **Streets:**
  - street names on the corner plaques, door numbers and named buildings;
  - one-ways, speed limits, cobbles, zebra crossings and traffic lights.
- **Places:**
  - shops, cafés and services with their real names and opening hours;
  - esplanadas, bus stops, ecopontos, car parks, pitches, playgrounds and artworks.
- **Transport and landmarks:**
  - the MTS tram line and stops, and the Cacilhas ferry route;
  - the 25 de Abril bridge, Cristo Rei, the frigate D. Fernando II e Glória, the castle and the Lisnave gantry.

Names are shown only when the data has them; nothing is invented.
Shapes are generic, not likenesses; buses do not follow real routes.

## A living city

- **People:**
  - they sit at esplanadas while the café is open, use benches, playgrounds, pitches and school gates;
  - they wait at stops and board buses, trams and ferries, go in and out of open shops, and cross at the mapped crossings.
- **Rhythm:** crowds and traffic follow the hour (rush hours, lunch, empty small hours, quiet Sundays), markets are busy on weekday mornings, and church bells strike the hour.
- **Vehicles:** morning delivery vans double-park with hazards on, a rubbish truck does the ecopontos at night, an ambulance sometimes heads to hospital, and a bad crash brings the police.
- **Details:** laundry on the balconies, cats, dogs, gulls, and rain with umbrellas.
- **Sounds:** synthesised, with no audio files.

## Code map

| Area | Modules |
|---|---|
| Ground and world | `terrain.js` (`groundHeight`, `isWater`, …), `buildings.js`, `landmarks.js`, `trees.js`, `sidewalks.js` |
| People | `crowd.js`, `crowd-activities.js`, `pedestrians.js` (rig and poses) |
| Traffic | `traffic-lanes.js`, `traffic.js`, `traffic-signals.js`, `parked-cars.js`, `bus-stops.js`, `tram.js`, `ferries.js` |
| Player | `controllers.js`, `player-car.js`, `drive-games.js`, `map-view.js` |
| Life and sky | `city-life.js`, `lighting.js`, `live-sky.js`, `audio-*.js` |
| Data (generated) | `*-geodata.js`, written by `tools/build-*.mjs` |

## Regenerating the data

Needs Node 18+.
Every download is cached in `~/.cache/slop-almada` (or `SLOP_ALMADA_CACHE`), so reruns work offline.

```sh
run() { node "tools/$1" --bbox 38.668,-9.178,38.694,-9.140 --origin 38.6836,-9.1535 --bearing 0 "${@:2}"; }
run build-osm.mjs --surface ~/.cache/slop-almada/dgt-mdt-2m   # buildings, trees (+ LiDAR roofs and canopy)
run build-osm-streets.mjs                                      # streets, paved areas, stairs
node tools/build-terrain.mjs --bbox 38.6675,-9.1785,38.6945,-9.1395 --origin 38.6836,-9.1535 --bearing 0 --step 4
node tools/build-osm-map.mjs --bbox 38.662,-9.182,38.706,-9.125 --origin 38.6836,-9.1535 --bearing 0
run build-places.mjs        # popular places, ranked by Wikidata sitelinks
run build-shops.mjs         # shop names
run build-osm-tram.mjs      # tram tracks and stops
run build-amenities.mjs     # parks, fountains, benches, landmark outlines
run build-city-data.mjs     # addresses, signals, bus stops, hours, esplanadas, …
```

The LiDAR tiles (`MDT-2m` terrain and `MDS-2m` surface, 2024) come from the DGT portal (https://cdd.dgterritorio.gov.pt, free account) and are not in the repository.

## Credits

- Based on [mrdoob/slop-newyork](https://github.com/mrdoob/slop-newyork), MIT licensed; built with [three.js](https://threejs.org).
- Map data © OpenStreetMap contributors, ODbL. Place ranking from [Wikidata](https://www.wikidata.org), CC0. Live weather from [IPMA](https://api.ipma.pt) open data.
- Elevation, building heights and tree crowns from the MDT and MDS LiDAR models of mainland Portugal 2024–2025, © Direção-Geral do Território, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

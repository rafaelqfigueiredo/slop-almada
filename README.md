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
- Driving: walk up to any car, parked or moving in traffic, and press F (or the Drive button, or gamepad X) to take it.
  W accelerates, S brakes and then reverses, A and D steer, Space is the handbrake, and F gets out.
  A car taken from traffic stays where you leave it until you move far away.
- While driving: G sounds the horn (gamepad B), J starts or quits a taxi job, K opens the time trials, and R puts the car back on the nearest lane.
  The panel at the bottom left shows the speed, the drift score and the current job, with an arrow toward its beacon.
- Touch: on-screen stick and jump button.
- Gamepad: left stick walks, button A jumps, button Y cycles the camera.
- Keys 1 to 3 or V change camera, N toggles sound, H hides the HUD.
- The clock button (Now) follows the real time in Lisbon, and the Live button takes today's weather and wind from IPMA.
  As URL parameters: `?time=now&weather=live` (or `?time=8:30&weather=rain`).
- M opens the full-screen map (also the Map button), and M or Esc closes it.
  Drag to pan, scroll or pinch to zoom, click or tap to set a waypoint, then press T, use the Travel here button, or double-click to travel there.
  A waypoint inside a building or in the water moves to the nearest street.
  T also travels to the current waypoint when the map is closed.
  The Popular places list on the map (and the pins on it) picks a well-known place as the waypoint, ready to travel to.

## Popular places and shop names

The well-known places are the destinations of the taxi jobs and time trials and the labels of the map.
`js/places-geodata.js` ranks them by the number of Wikipedia languages that have an article on them (Wikidata sitelinks).
They are OpenStreetMap features with a `wikidata` or `wikipedia` tag (attractions, museums, viewpoints, historic sites, churches, markets, ferry terminals, parks), plus a hand-picked list of Almada landmarks in `tools/build-places.mjs`.
The sitelink counts are fetched once at bake time from the Wikidata API and committed, the game never calls it.

The shop signs and awnings carry the real names of the OpenStreetMap shops, cafes, restaurants and services in `js/shop-geodata.js`.
Each name goes to the nearest storefront of the building it lies in (`js/shop-assignment.js`), long names are shortened or wrapped to fit (`js/name-fit.js`), and storefronts without a real name keep a generic sign.
A building with a real shop or service in it always has storefronts, and the sign atlases hold 2048 names, so nearly every named shop shows on its building.
Storefronts without a real name have a blank sign: no name is ever made up.
Shops with OpenStreetMap opening hours (`js/opening-hours.js`, read for today's weekday) are lit with their gate up while they are open by the game's clock, and pull the gate down while closed; the others close at their own moment of the evening.

## Real streets and addresses

`tools/build-city-data.mjs` writes `js/city-geodata.js`, the finer OpenStreetMap facts, and the game puts each where it is mapped:

- Street names, one-way directions, speed limits and cobbled surfaces are matched onto the street ways (`js/street-attributes.js`).
  The street you are on shows at the top left, with its speed limit while driving; traffic follows the real one-ways (other streets are two-way, as OSM means them), one-way streets have no centre line, and roads paved in setts are grey granite cobbles.
- Street-name plaques (white tile, blue capitals) stand on the corner walls at both ends of every named street, door numbers on the wall each address faces, and name plates on the named buildings, schools, hospitals and clinics (`js/city-signs.js`).
- Zebra crossings are painted at the mapped crossings (`js/road-paint.js`), and the mapped traffic signals run a cycle per junction that the traffic stops for (`js/traffic-signals.js`).
- Bus stops stand at their kerb with a shelter where the pavement allows and their real name on the pole and the shelter (`js/bus-stops.js`); yellow buses in the traffic pull in at the stops on their lane and wait.
  The buses do not follow the real route numbers.
- Ferries sail the Cacilhas – Cais do Sodré route as far as the world reaches, and berth at Cacilhas (`js/ferries.js`).
- Ecopontos stand at the mapped recycling points, esplanadas (tables, chairs and parasols) outside the cafes and bars marked with outdoor seating, and the car parks have their bays painted and mostly taken (`js/street-props.js`, `js/city-features.js`).
- Sports pitches with their lines and goals or hoops, playgrounds, artworks, statues and memorials, and drinking fountains stand at their spots (`js/city-features.js`); the shapes are generic, not likenesses.
- Buildings with a mapped storey count get exactly that many storeys over their measured height (`js/building-levels.js`).
- Taxi jobs also run to and from the named schools, hospitals and clinics.

## Landmarks

`js/landmarks.js` models Almada's landmarks from their OpenStreetMap outlines, in place of the plain boxes OpenStreetMap draws for some of them:
- **Ponte 25 de Abril:** red X-braced towers 190.5 m tall on Pilar Sul and Pilar Norte, main cables between the anchorages, suspenders, a deck 70 m up with its truss, and the approach piers.
- **Cristo Rei:** the statue, arms open toward Lisbon, on its portal pedestal (103 m in all).
- **At Cacilhas:** the frigate D. Fernando II e Glória (black hull, white gunport band, three masts), the submarine Barracuda and the red cast-iron Farol de Cacilhas.
- **Elsewhere:** the Elevador da Boca do Vento with its footbridge to the clifftop, the crenellated walls and towers of the Castelo de Almada (with gaps where streets pass), and the red Lisnave gantry crane with its name.

Sizes come from the outlines and OSM height tags; the statue's proportions, the gantry's height (about 65 m) and the ships' rigging are approximate.
The street ways on the bridge deck are taken out of the ground streets (`js/elevated-streets.js`), so neither the motorway nor its traffic lies on the river.

## Parks, fountains and benches

`js/amenity-geodata.js` holds the OpenStreetMap parks, gardens, lawns, meadows, woods and scrub, fountains and benches.
Green areas are drawn on the terrain in grass (mown turf for parks and gardens, rougher grass for meadows, scrub and woods).
Fountains are stone basins with water and a jet, the small ones wall fountains with a trough.
Surveyed benches stand where they are mapped, more line the paths through parks and the pedestrian streets, and the car knocks them over like the bins.

## Things to do behind the wheel

`js/drive-games.js` holds the driving games, as plain state that `js/main.js` feeds the car every frame.
Every popular place is moved onto the nearest traffic lane, and places no lane reaches are left out.

- Taxi jobs: drive to the yellow beacon and stop to pick up the passenger, then stop at the green beacon before the meter runs out.
  The fare grows with the distance, the tip with the time to spare, and every crash with a passenger aboard cuts the tip.
- Time trials: four fixed routes between popular places, finished at the pink beacon.
  The clock starts when the car first moves.
- Drift score: sliding sideways at speed builds a combo, which banks after a moment of grip and is lost in a crash.

Moving cars you crash into stop and honk.
People hit by the car are thrown as ragdolls, lie still a moment and get back up (`js/crowd.js`); walkers who see the car coming try to dive out of the way.
Litter bins, ecopontos, benches and esplanada tables (`js/street-props.js`) go tumbling when hit.
Trees stop a slow car and fall over when hit at more than about 30 km/h.
The best drift, the best time on each route and the taxi earnings are kept in the browser's local storage.

## The ground

The game walks on real terrain.
`js/terrain.js` is the one place that knows the ground: `groundHeight(x, z)` gives the height in metres above sea level, and `isWater(x, z)`, `isWalkable(x, z)`, `groundSlope(x, z)` and `lowestGroundUnder(polygons)` answer the rest.
The terrain mesh, the street ribbons, the buildings, the trees, the camera and the player all read it.
Buildings stand on the ground without digging it: `js/building-foundations.js` cuts each wall into runs that start their storeys on their own ground (shop fronts on the pavement), with a foundation skirt reaching down to the lowest ground under the run.
Land at sea level is the Tagus, drawn as a water plane, and the shoreline and slopes steeper than about 24 degrees stop the player, except on stairs.

The source elevation is the 2 m LiDAR ground model resampled to a 4 m grid, so the Cacilhas quay is a flat strip about 3.8 m above the river and the escarpment above it is a real cliff.
Retaining walls and kerbs still tilt the ground beside the streets, so `js/terrain-conditioning.js` levels the ground under the streets once, before anything reads it.
Each street way is sampled every 4 m, its height profile is smoothed over about 52 m, and the grid nodes within half the street width plus 2 m are pulled fully to that profile, fading out over 10 m.
That cuts the sideways tilt of the streets to a third and leaves the ground under buildings alone.
Add `?raw` to the address to see the unconditioned ground.

## Paving and stairs

Roads 5.5 to 16 m wide have raised calcada pavements on both sides, behind a granite kerb (`js/sidewalks.js`); they are cut at junctions and stop at paved squares.
Where a building stands a little back from the pavement (up to 6.5 m from the kerb), the pavement runs on to its facade.
Walkers keep to the pavements and never walk along the tram tracks, and no bins stand on them.
The kerb height is part of `groundHeight`, so walkers, cars and props stand on the pavement, and a car hops up a kerb instead of stopping against it.
Two-way roads have a dashed white centre line, solid near junctions, broken for the zebra crossings (passadeiras) painted where OpenStreetMap maps them (`js/road-paint.js`).
Litter bins (papeleiras) stand along the kerbs and pedestrian streets, and ecopontos (blue, yellow and green recycling bells and a red pilhao for batteries) at the recycling points OpenStreetMap maps.

The street ribbons, the paved areas and the stairs come from `js/street-geodata.js`.
Streets that are `highway=pedestrian` are laid in plain calcada portuguesa (small limestone setts), and ordinary roads keep asphalt.
Paved areas from OpenStreetMap (`highway=pedestrian` areas, `place=square`, `area:highway`, promenades, piers and quays) are drawn on the ground as calcada in procedural TSL, with no image textures: a geometric mosaic with a border on squares, small setts on small pedestrian areas, and the wave pattern (ondas) on anything within about 18 m of the shore, such as the Cacilhas waterfront.
Every pattern settles to its average colour at a distance.
`highway=steps` ways become real stairs with treads and risers that follow the ground slope, and the player can climb them past the usual slope limit.
Cars treat only flights with a real rise as walls: a step or two in the road is driven over.

## Pigeons

`js/pigeons.js` puts up to 170 flocks of 6 to 17 city pigeons on open ground near the streets: squares, the waterfront and pedestrian streets.
`js/pigeon-placement.js` chooses the spots from the street and building data, never inside or near buildings and never in water, and the birds stand on `groundHeight(x, z)`.
`js/pigeon-flock.js` is the state machine: idle pecking and shuffling, a scatter when the player comes within 8 m (further when walking fast), a low circle inside the open space around the flock, a flight to another spot that is clear of buildings, and settling.
One instanced mesh draws all birds, with the wing flap and head bobs done in the vertex shader (`js/pigeon-model.js`), and flocks beyond about 170 m are not simulated or drawn.
The sound is a quiet cooing near an idle flock and a wing flutter when one scatters, both in the audio modules and muted with the rest of the sound.

## The tram

The Metro Transportes do Sul surface tram runs from Cacilhas along the main avenue through 25 de Abril, Gil Vicente, Sao Joao Baptista and Almada to Bento Goncalves and Ramalha, and on over the viaduct west of Ramalha towards the Universidade at the western edge of the world.
Four articulated trams (two per direction) run the line back and forth at up to 43 km/h, brake into every stop, wait there and ring a bell when they leave.
At the end of the line a tram waits out of sight before it comes back.
`js/tram.js` runs them, `js/tram-schedule.js` is the timetable state machine, `js/tram-track.js` samples a route over the ground, and `js/tram-infrastructure.js`, `js/tram-stops.js` and `js/tram-vehicle.js` build the trackbed, platforms and trams.
Stops have a 30 cm platform for level boarding on the low-floor trams, following the slope of the street with the shelter and machines on it, with ramps at both ends, a tactile strip and safety line at the edge, a glass-roofed canopy with benches, a ticket machine and validators.
The stop layout is a generic light-rail design, not surveyed from the real stops.
A tram is a solid body: the player cannot walk through it, and a tram brakes when the player stands on the track ahead.
The full-screen map draws the line, the stops with their names, and the trams as they run.

## Cars

Cars drive on the real streets, on the right, and park along the kerbs.
`js/traffic-lanes.js` reads the street class off the OSM width (12 motorway, 9 primary, 8 secondary, 7 tertiary, 6 residential, 5 living street) and builds a directed lane graph: streets OpenStreetMap tags one-way get one lane that way and the rest are two-way, every lane keeps clear of the tram corridor, and the class sets the speed, from 50 km/h on the bridge approach down to walking pace in the lanes of Almada Velha.
`js/traffic.js` drives a small pool of cars near the camera over that graph: they ease through every corner on a short curve, keep a gap to the car ahead, cross a junction one at a time, brake for the player, the crowd and the tram, and stop at red lights.
`js/parking.js` plans deterministic parallel-parking spots where the width allows them, away from junctions, trees, buildings and the tram, and `js/parked-cars.js` plants those and the cars in the mapped car parks, about 3300 parked cars, as static instanced meshes with the buildings' own colliders, so nobody walks through them.
The bodies (`js/car-model.js`) are a hatchback, a sedan, a small van and a city bus in the tram's box-built style, painted per instance from an everyday Portuguese palette; headlights and taillights come on with the night on the cars being driven.

## A living city

The crowd uses the places the data maps (`js/crowd-activities.js`, run by `js/crowd.js`):

- **Places:** people sit at the esplanada tables while the café is open (by its real opening hours where OpenStreetMap has them) and on the benches.
- **Stops:** they wait at the bus stops, the tram platforms and the Cacilhas ferry terminal, and board when a bus, tram or ferry calls, while others get off.
- **Children and players:** children play in the playgrounds, there are games on the pitches in the evening, and parents gather at the school gates at drop-off and pick-up.
- **Shops:** people go in and out of the open shops.
- **Crossings:** walkers cross the road at the mapped crossings, after a gap in the traffic, or on the cars' red at a signalled junction.

The day has a rhythm:

- **By the hour:** crowd and traffic follow the time of day (`hourDensity` in `js/crowd-zones.js`): rush hours at 8 and 18, a busy lunch, near-empty streets at 3:00, and calmer Sundays.
- **Markets:** the mapped markets fill their streets on weekday mornings.
- **Bells:** the mapped churches strike the hour from 8:00 to 22:00.
- **Special vehicles** (`js/traffic.js`):
  - morning delivery vans stop in the lane with their hazards on;
  - a rubbish truck goes round the mapped ecopontos at night;
  - now and then an ambulance with its siren heads for one of the mapped hospitals;
  - a bad crash brings a police car.
- **Rain:** in rain, fewer people are out, most open umbrellas, the stops fill up, and the esplanadas, benches, playgrounds and pitches empty.

`js/city-life.js` adds the small life:

- gulls over the river by Cacilhas;
- sailboats and a cargo ship on the Tagus;
- laundry drying on house fronts all over town (most in Almada Velha), on lines held out from the wall below an upper-floor window, swinging in the wind;
- cats in Almada Velha's streets, and dogs (and barking) in the mapped parks.

Sounds are synthesised in `js/audio-events.js`: the bells, gulls, the ferry's horn as it leaves, bus doors, sirens, café chatter and children playing.
None of these people, animals or vehicles has a name.

## Regenerating the data

The generators need Node 18 or newer.
The area is the bbox `38.668,-9.178,38.694,-9.140`, about 3 km by 3 km.

```sh
node tools/build-osm.mjs --bbox 38.668,-9.178,38.694,-9.140 --origin 38.6836,-9.1535 --bearing 0 --surface ~/.cache/slop-almada/dgt-mdt-2m
node tools/build-osm-streets.mjs --bbox 38.668,-9.178,38.694,-9.140 --origin 38.6836,-9.1535 --bearing 0
node tools/build-terrain.mjs --bbox 38.6675,-9.1785,38.6945,-9.1395 --origin 38.6836,-9.1535 --bearing 0 --step 4
node tools/build-osm-map.mjs --bbox 38.662,-9.182,38.706,-9.125 --origin 38.6836,-9.1535 --bearing 0
node tools/build-places.mjs --bbox 38.668,-9.178,38.694,-9.140 --origin 38.6836,-9.1535 --bearing 0
node tools/build-shops.mjs --bbox 38.668,-9.178,38.694,-9.140 --origin 38.6836,-9.1535 --bearing 0
node tools/build-osm-tram.mjs --bbox 38.668,-9.178,38.694,-9.140 --origin 38.6836,-9.1535 --bearing 0
node tools/build-amenities.mjs --bbox 38.668,-9.178,38.694,-9.140 --origin 38.6836,-9.1535 --bearing 0
node tools/build-city-data.mjs --bbox 38.668,-9.178,38.694,-9.140 --origin 38.6836,-9.1535 --bearing 0
```

`tools/build-amenities.mjs` writes `js/amenity-geodata.js`: the green areas, fountains and benches, and the landmark outlines (the bridge query reaches north over the river).
`tools/build-city-data.mjs` writes `js/city-geodata.js`: addresses, street names, one-ways, speed limits, cobbled streets, bus stops, the ferry route, traffic signals, crossings, opening hours, outdoor seating, storey counts, named buildings and institutions, recycling points, car parks, artworks and memorials, pitches, playgrounds and drinking fountains (its query reaches north over the river for the ferry).

The first writes `js/building-geodata.*` and `js/tree-geodata.*`.
With `--surface <dir>` it also reads the LiDAR surface tiles (`MDS-2m-<XXX><YYY>-07-2024_v01.tif`, collection "MDS-2m", same portal, grid and cache directory as the terrain tiles below): each building then gets its measured roof height (the eroded 75th percentile of the surface over its footprint, above the lowest ground under its outline, vegetation masked), an explicit OSM `height` tag within 3 m of the measurement is kept, and buildings the flight missed keep their OSM height.
The canopy outside the footprints becomes trees: local maxima of the smoothed surface-minus-ground at least 2.5 m up, clear of walls, streets and water, merged with the surveyed OpenStreetMap trees, each with its crown height and radius.
The second writes `js/street-geodata.*`: the street ways with their pedestrian, steps and calcada flags, and the paved areas with their paving.
It runs a second Overpass query for the paved areas and the shoreline, cached next to the others.
The third writes `js/terrain-geodata.*`, a height grid every 4 m, padded by about 50 m so no building hangs over its edge.
It reads the 2 m LiDAR terrain tiles (`MDT-2m-<XXX><YYY>-07-2024_v01.tif`, XXX 109 to 112 and YYY 190 to 193) from `~/.cache/slop-almada/dgt-mdt-2m/` or from `--tiles <dir>`.
The tiles come from the DGT download portal (https://cdd.dgterritorio.gov.pt, free account, collection "MDT-2m") and never enter the repository.
Ground at or below the river level becomes the Tagus at -1 m.
The fourth writes `js/map-geodata.js`, the shoreline, green areas and place labels the map draws, over a wider box than the playable area.
The fifth writes `js/places-geodata.js`, the ranked popular places, the sixth `js/shop-geodata.js`, the shop names, and the seventh `js/tram-geodata.js`: the light rail tracks, the stations with their platforms, and the two service routes between Cacilhas and the western edge of the world, planned over the track network.
Facade colours, azulejo tiling and details are chosen per building from its position, not from its construction year.

The OpenStreetMap downloads are split into tiles of about 1.5 km, and every raw response is cached in `~/.cache/slop-almada`, along with the Wikidata answers, so reruns work offline.
Set `SLOP_ALMADA_CACHE` to use another directory.

## Credits

- Based on [mrdoob/slop-newyork](https://github.com/mrdoob/slop-newyork), MIT licensed.
- [three.js](https://threejs.org).
- Map data (c) OpenStreetMap contributors, available under the ODbL.
- Sitelink counts for ranking the popular places from [Wikidata](https://www.wikidata.org), available under CC0.
- Elevation, building heights and tree crowns from the LiDAR terrain and surface models (MDT, MDS) of mainland Portugal 2024-2025, (c) Direção-Geral do Território, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Resampled and quantised into a height grid, per-building heights and canopy crowns for this game.

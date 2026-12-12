# Private garage production brief

Target: a playable private vehicle estate added as a new map in the existing
Three.js/WebGPU/Rapier game. Art direction continues the natural-light PBR look
of Baegun Circuit, with a carefully lit automotive gallery and adjoining hangar.

Collection: two original supercars, two original superbikes, a compact personal
jet and a high-wing turboprop. Shapes are guided by real vehicle photographs,
not copied external meshes or official manufacturer branding.

Blender budgets: cars under 90k triangles each, bikes under 45k, aircraft under
55k, architecture under 100k. GLB/PBR exports plus compressed editable Blender
sources; new models together under 25MB if possible. Existing CC0 2K surfaces
and photographic HDRI are reused. No new texture or engine installation needed.

Layout, metres, +Y up/+Z forward: showroom centred (0,0,0), width 48/depth 28,
front at +Z14; four road vehicle bays at x=-17,-6,6,17, z=0. Aircraft hangar
centred (46,0,0), width 38/depth 36, front at +Z18; aircraft centres x=38/54,
z=-1. Ground/floor top Y=0. Large open apron extends south (+Z) into a
1.3km runway at X=46. A separate paved loop supports car/bike testing.

Functional scope: walk and inspect, select/enter vehicles, drive/ride/taxi/fly,
chase/cockpit camera, garage door controls, recovery and returning the vehicles
to their bays. Garage name, preferred vehicle and paint are saved locally with
graceful behavior if storage is blocked. Supercars can also enter Baegun Circuit.

Pipeline: proportions/layout → original geometry → material separation/UVs →
animated pivots → GLB import/bounds tests → runtime physics/lighting → browser
inspection and refinements → build and meaningful drive/flight/collection checks.

Active skills: blender-director for pipeline, blender-modeler for geometry and
export, prop-artist for garage details. Independent vehicle and architecture
work is delegated; aircraft, flight, collection and runtime integration stay local.

# Baegun Circuit production brief

Target: a playable circuit destination inside the existing WebGPU/Rapier game.
Art direction: photographic GT track day, natural late-afternoon light, credible
vehicle proportions, restrained grading, scanned surfaces and constructed paddock.
This is a fictional circuit inspired by reference tracks, not a surveyed replica.

Production tools: installed Blender 5.3, headless Python export and the existing
Three.js game runtime. Blender MCP is not available in this session, so reproducible
Blender scripts drive asset production. Unity is not required by this runtime.

## Asset brief

- Hero vehicle: original project berlinetta with Blender-built track equipment,
  guided by Ferrari GT photography, wheels/interior/material separation; about 110k
  triangles. Animated wheels/steering pivots, meter scale, floor-centered origin.
- Track: roughly 2 km closed course, elevation, racing curbs, runoffs, guardrails,
  safety fence, start grid and pit lane; shared visual/physics road profile.
- Environment kit: pit building, grandstand, gantry, marshal post, tires and
  distance boards; shared materials, bevels, glass and roof hardware; 150k triangles.
- Materials: 2K albedo/normal/roughness asphalt, grass, gravel and concrete;
  2K HDR sky/environment. Repeated assets instance geometry. Export GLB + editable
  Blender sources with COL_/SM_/MAT_ naming and bounds/triangle validation.
- Race: player plus five physical AI cars, three laps, ordered timing sectors,
  countdown, standings, lap and best times, reset/restart and results.

## Visual references

- Fuji Speedway: pit building proportions, long straight, painted curb and runoff
  transitions. [Official circuit map](https://www.gt-world-challenge-asia.com/documents/notice/1025/Fuji%2BSpeedway%2BTrack%2BMap.pdf).
- GT paddock video: [SUPER GT Fuji pit lane report](https://www.youtube.com/watch?v=Ypq6cwbkGLo).
- Ferrari aero proportions: [458 GT3 photography](https://rmsothebys.com/auctions/lf19/lots/r0065-2011-ferrari-458-gt3/).
- Mesh reference: [three.js official Ferrari example](https://threejs.org/examples/webgl_materials_car.html),
  [vicent091036 original](https://sketchfab.com/models/57bf6cc56931426e87494f554df1dab6).
  This external mesh was investigated but is not redistributed or adapted: its
  original license could not be verified from the now-unavailable source page.
- Natural light: [Kloppenheim 06 Pure Sky](https://polyhaven.com/a/kloppenheim_06_puresky),
  Greg Zaal / Jarod Guest, [CC0](https://polyhaven.com/license).

Reference photos/videos guide construction and are not copied into game textures.
Downloaded source meshes and surface assets have a separate attribution manifest.

## Pipeline

Reference/scale → track silhouette and topology → Blender kit and car equipment →
UV/PBR material setup → environment lighting → physical race integration →
browser screenshot review and refinement → race/physics/performance verification.

Active skills: blender-director (pipeline), blender-modeler (geometry and exports),
prop-artist (paddock assets). Race logic and the environment kit are delegated as
independent work; track, vehicle treatment, lighting and integration remain local.

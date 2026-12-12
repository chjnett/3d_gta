// Rebuild the editable Blender input from the same geometry used in the game.
import fs from 'node:fs';
import {createCircuitTrack} from '../src/world/circuit/track.js';
const track=createCircuitTrack(),surfaces=[{name:'SM_Track_Asphalt',geometry:track.ribbon()}];
for(const side of [-1,1])surfaces.push({name:'SM_Track_Runoff_'+side,geometry:track.ribbon({offset:side*(track.width/2+4.3),width:8.4,raise:-.035})});
fs.mkdirSync('data/circuit',{recursive:true});
fs.writeFileSync('data/circuit/layout.json',JSON.stringify({length:track.length,width:track.width,points:track.samples.filter((p,i)=>i%4===0),surfaces:surfaces.map(s=>({name:s.name,positions:Array.from(s.geometry.attributes.position.array),uv:Array.from(s.geometry.attributes.uv.array),indices:Array.from(s.geometry.index.array)}))}));
console.log('Exported track profile for Blender:',track.length.toFixed(2),'m');

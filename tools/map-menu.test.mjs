import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MAPS,mapHref,mapForParams,shouldShowMapMenu,rememberMap,recentMap} from '../src/ui/mapCatalog.js';
import {buildDrivingNetwork} from '../src/world/real/roadNetwork.js';

test('all ten destinations including the garage and circuit have unique URLs that resolve to the same map',()=>{
  assert.equal(MAPS.length,10);assert.equal(new Set(MAPS.map(mapHref)).size,10);
  for(const map of MAPS)assert.equal(mapForParams(new URLSearchParams(mapHref(map).slice(1))),map);
  const data=JSON.parse(readFileSync(new URL('../src/public/gis/han.json',import.meta.url)));
  assert.deepEqual(MAPS.filter(m=>m.bridge).map(m=>m.bridge).sort(),Object.keys(data.report.bridges).sort());
});
test('bare entry and menu override show the selector while explicit destinations and old gameplay links work',()=>{
  for(const q of ['', 'menu=1&world=han', 'world=unknown', 'utm_source=test'])assert.equal(shouldShowMapMenu(new URLSearchParams(q)),true);
  for(const q of ['world=garage','world=circuit','world=classic','world=han&bridge=원효대교','start=foot&traffic=12','hud=0&car=2','time=15','weather=rain','peds=3&buses=0'])assert.equal(shouldShowMapMenu(new URLSearchParams(q)),false);
  assert.equal(mapForParams(new URLSearchParams('world=han')).id,'wonhyo');
});
test('bridge choices start on their named bridge instead of a similarly named overpass',()=>{
  const data=JSON.parse(readFileSync(new URL('../src/public/gis/han.json',import.meta.url))),network=buildDrivingNetwork(data);
  for(const map of MAPS.filter(m=>m.bridge))assert.equal(network.spawn(map.bridge).road.bridgeName,map.bridge);
});
test('storage failure does not stop selecting or playing a map',()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw new Error('Storage disabled');}});
  try{assert.doesNotThrow(()=>rememberMap('classic'));assert.equal(recentMap(),null);}finally{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else delete globalThis.localStorage;}
});

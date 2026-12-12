const car={mass:1450,half:[.95,.28,2.18],cy:.54,com:.32,wheelZ:1.4,track:.86,radius:.35,engine:13500,brake:100,grip:4,top:85,steer:.48,aero:2,armor:1.2};
const bike={mass:245,half:[.22,.38,.88],cy:.62,com:.35,wheelZ:.74,track:.10,radius:.33,engine:3600,brake:24,grip:3.5,top:76,steer:.45,upright:55,aero:.3,moto:'bike'};
export const COLLECTION=[
  {id:'astra',name:'ASTRA V12',kind:'car',label:'슈퍼카',detail:'자연흡기 V12 · 후륜구동',color:'#d4a33b',bay:{x:-17,y:.16,z:0,yaw:0},eye:{x:-.4,y:1.03,z:.15},spec:{...car,name:'Astra V12'}},
  {id:'vela',name:'VELA E',kind:'car',label:'하이퍼카',detail:'전기 구동 · 투어링 콕핏',color:'#9caeb0',bay:{x:-6,y:.16,z:0,yaw:0},eye:{x:-.4,y:1.02,z:.12},spec:{...car,name:'Vela E',mass:1750,engine:16500,top:88}},
  {id:'strada',name:'STRADA R',kind:'bike',label:'슈퍼바이크',detail:'풀 페어링 · 트랙 포지션',color:'#c8231b',bay:{x:6,y:.16,z:0,yaw:0},eye:{x:0,y:1.43,z:.32},spec:{...bike,name:'Strada R'}},
  {id:'tempest',name:'TEMPEST RR',kind:'bike',label:'슈퍼바이크',detail:'카본 에어로 · 고속 크루즈',color:'#285782',bay:{x:17,y:.16,z:0,yaw:0},eye:{x:0,y:1.43,z:.32},spec:{...bike,name:'Tempest RR',engine:3900}},
  {id:'aero',name:'AERO S1',kind:'plane',label:'개인 제트',detail:'소형 제트 · 전용 활주로',color:'#c6ced2',bay:{x:38,y:.08,z:-1,yaw:0},eye:{x:-.32,y:2.12,z:1.05},spec:{mass:2200,thrust:11500,wingArea:23,maxSpeed:125}},
  {id:'sora',name:'SORA T6',kind:'plane',label:'터보프롭',detail:'고익기 · 5엽 프로펠러',color:'#234d65',bay:{x:54,y:.08,z:-1,yaw:0},eye:{x:-.32,y:2.12,z:1.05},spec:{mass:1550,thrust:8500,wingArea:23,maxSpeed:100}},
];
export const vehicleById=id=>COLLECTION.find(v=>v.id===id);
// The shared S input also reverses; parked vehicles use only the parking brake.
export const PARKED_ROAD_INPUT=Object.freeze({throttle:0,brake:0,steer:0,handbrake:1});
export const STORAGE_KEY='seoul.privateGarage.v1';
export function cleanSettings(value={}){
  if(!value||typeof value!=='object')value={};
  const colors={};for(const v of COLLECTION)colors[v.id]=/^#[0-9a-f]{6}$/i.test(value.colors?.[v.id])?value.colors[v.id]:v.color;
  return {name:typeof value.name==='string'&&value.name.trim()?value.name.trim().slice(0,24):'나의 차고',selected:vehicleById(value.selected)?.id||'astra',colors};
}
export function readSettings(storage){try{return cleanSettings(JSON.parse((storage||globalThis.localStorage).getItem(STORAGE_KEY)||'{}'));}catch{return cleanSettings();}}
export function saveSettings(value,storage){const clean=cleanSettings(value);try{(storage||globalThis.localStorage).setItem(STORAGE_KEY,JSON.stringify(clean));}catch{}return clean;}
export const circuitHref=id=>vehicleById(id)?.kind==='car'?`?world=circuit&garageCar=${id}`:null;

export const MAPS=[
  {id:'garage',name:'나의 차고',region:'프라이빗 모터 에스테이트',type:'컬렉션',world:'garage',description:'슈퍼카 2대, 슈퍼바이크 2대, 비행기 2대가 있는 개인 차고입니다. 시험 도로와 활주로에서 직접 타고 달리거나 비행하세요.',image:'garage',alt:'개인 차고 안에 전시된 슈퍼카와 슈퍼바이크 컬렉션 게임 화면'},
  {id:'circuit',name:'백운 서킷',region:'모터스포츠 파크',type:'레이스',world:'circuit',description:'2.60 km 산악 서킷에서 AI 드라이버 5명과 3랩 스프린트를 펼칩니다. 레이스 사양 GT 차량과 실사 PBR 노면을 적용했습니다.',image:'circuit',alt:'백운 서킷의 GT 레이스 차량과 피트, 실사 재질의 서킷 게임 화면'},
  {id:'classic',name:'기존 도시',region:'서울 오픈월드',type:'도시',world:'classic',description:'도심과 주택가, 한강을 오가며 자유롭게 달리는 기존 도시입니다.',image:'classic',alt:'기존 서울 도시에서 빨간 스포츠카로 주행하는 게임 화면'},
  {id:'wonhyo',name:'원효대교',region:'한강 교량',type:'교량',world:'han',bridge:'원효대교',description:'한강 위 도로를 운전석 시점으로 달립니다. 도로를 오가는 차량과 경찰 추격도 만날 수 있습니다.',image:'wonhyo',alt:'게임 속 원효대교의 차선과 한강 교량 도로'},
  {id:'hangang',name:'한강대교',region:'한강 교량',type:'교량',world:'han',bridge:'한강대교',description:'한강대교에서 출발해 교량과 주변 도로를 살펴봅니다.',image:'hangang',alt:'게임 속 한강대교의 교량과 주변 도로'},
  {id:'mapo',name:'마포대교',region:'한강 교량',type:'교량',world:'han',bridge:'마포대교',description:'마포대교를 출발지로 한강을 건너는 주행을 시작합니다.',image:'mapo',alt:'게임 속 마포대교의 도로와 한강 풍경'},
  {id:'dongjak',name:'동작대교',region:'한강 교량',type:'교량',world:'han',bridge:'동작대교',description:'동작대교 위에서 출발해 이어지는 도로를 달립니다.',image:'dongjak',alt:'게임 속 동작대교의 교량 도로'},
  {id:'banpo',name:'반포대교',region:'한강 교량',type:'교량',world:'han',bridge:'반포대교',description:'반포대교에서 한강과 주변 시가지를 바라보며 출발합니다.',image:'banpo',alt:'게임 속 반포대교의 도로와 주변 시가지'},
  {id:'street',name:'한국형 골목',region:'주택가 · 상가',type:'골목',world:'han',district:'street',description:'빌라, 한글 간판과 골목 상가를 배치한 주택가입니다. 차에서 내려 걸어볼 수도 있습니다.',image:'street',alt:'한글 간판과 빌라 외관이 있는 게임 속 한국형 골목'},
  {id:'waterfront',name:'한강 수변',region:'공원 · 수변',type:'수변',world:'han',district:'waterfront',description:'한강 수변 주변 도로를 출발지로 선택합니다. 공원과 시가지를 살펴볼 수 있습니다.',image:'waterfront',alt:'게임 속 한강 수변 주변 도로와 시가지'},
];
export function mapHref(map){
  const query=new URLSearchParams({world:map.world});
  if(map.bridge)query.set('bridge',map.bridge);
  if(map.district)query.set('district',map.district);
  return `?${query}`;
}
export function mapForParams(params){
  if(params.get('world')==='garage')return MAPS.find(m=>m.world==='garage');
  if(params.get('world')==='circuit')return MAPS.find(m=>m.world==='circuit');
  if(params.get('world')==='han')return MAPS.find(m=>m.world==='han'&&(params.has('district')?m.district===params.get('district'):m.bridge===(params.get('bridge')||'원효대교')));
  return MAPS.find(m=>m.world==='classic');
}
export function shouldShowMapMenu(params){
  if(params.get('menu')==='1')return true;
  if(['classic','han','circuit','garage'].includes(params.get('world')))return false;
  // Existing capture/test links stay playable; the bare URL opens the selector.
  return !['start','car','color','seed','traffic','buses','peds','radius','hud','proccars','cruise','capture','view','hero','reflect','time','weather','daylength'].some(key=>params.has(key));
}
const KEY='seoul.lastMap';
export function rememberMap(id){try{if(MAPS.some(m=>m.id===id))localStorage.setItem(KEY,id);}catch{}}
export function recentMap(){try{return MAPS.find(m=>m.id===localStorage.getItem(KEY));}catch{return null;}}

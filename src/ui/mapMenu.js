import { mapHref, recentMap, rememberMap } from './mapCatalog.js';

export function showMapMenu({maps}){
  document.body.classList.add('map-menu');document.title='SEOUL 서울 · 맵 선택';
  const root=document.createElement('main');root.id='map-menu';
  root.innerHTML=`
    <a class="menu-skip skip-link" href="#map-options">맵 목록으로 건너뛰기</a>
    <header class="menu-header"><h1 class="menu-brand-title"><a class="menu-brand" href="?menu=1" aria-label="SEOUL 서울 맵 선택">SEOUL<span>서울</span></a></h1><span class="menu-edition">오픈월드 드라이빙</span></header>
    <div class="menu-layout">
      <section class="map-preview" data-enter aria-labelledby="preview-name">
        <div class="preview-media"><img class="preview-image" alt="" decoding="async" fetchpriority="high"></div>
        <div class="preview-copy" aria-live="polite" aria-atomic="true"><p class="preview-region"></p><h2 id="preview-name"></h2><p class="preview-description"></p></div>
        <span class="preview-index" aria-hidden="true"></span>
      </section>
      <section class="map-picker" aria-labelledby="menu-title">
        <div class="picker-heading"><div><p class="menu-kicker">서울 드라이빙</p><h2 id="menu-title">맵 선택</h2></div><span class="map-count">${maps.length}개 출발지</span></div>
        <div class="map-options" id="map-options" role="group" tabindex="-1" aria-label="출발할 맵"></div>
        <div class="menu-launch"><a class="map-start btn btn--primary" href=""><span>이 맵에서 시작</span><span aria-hidden="true">↗</span></a><p>맵은 게임 안에서도 다시 선택할 수 있습니다.</p></div>
      </section>
    </div>
    <footer class="menu-footer"><span>게임 화면 미리보기</span><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">지도 데이터 © OpenStreetMap contributors</a></footer>`;
  document.body.append(root);
  const options=root.querySelector('.map-options'),image=root.querySelector('.preview-image'),name=root.querySelector('#preview-name');
  const region=root.querySelector('.preview-region'),description=root.querySelector('.preview-description'),start=root.querySelector('.map-start');
  const recent=recentMap();let selected=null;
  function select(map){
    selected=map;
    for(const button of options.children)button.setAttribute('aria-pressed',String(button.dataset.map===map.id));
    image.src=`./images/maps/${map.image}.jpg`;image.alt=map.alt;
    name.textContent=map.name;region.textContent=map.region;description.textContent=map.description;
    root.querySelector('.preview-index').textContent=String(maps.indexOf(map)+1).padStart(2,'0');
    start.href=mapHref(map);start.setAttribute('aria-label',`${map.name}에서 시작`);
    root.dataset.selectedMap=map.id;
  }
  for(const map of maps){
    const button=document.createElement('button');button.type='button';button.className='map-option';button.dataset.map=map.id;
    const label=document.createElement('span');label.className='map-option-name';label.textContent=map.name;
    const detail=document.createElement('span');detail.className='map-option-detail';detail.textContent=map.type;
    const marker=document.createElement('span');marker.className='map-option-marker';marker.textContent='↗';marker.setAttribute('aria-hidden','true');
    button.append(label,detail,marker);button.addEventListener('click',()=>select(map));
    button.addEventListener('keydown',event=>{
      if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
      event.preventDefault();let index=maps.indexOf(map);
      index=event.key==='Home'?0:event.key==='End'?maps.length-1:(index+(event.key==='ArrowDown'?1:-1)+maps.length)%maps.length;
      options.children[index].focus();select(maps[index]);
    });options.append(button);
  }
  start.addEventListener('click',()=>rememberMap(selected.id));
  select(recent||maps.find(m=>m.id==='wonhyo')||maps[0]);
}

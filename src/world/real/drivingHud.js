import './drivingHud.css';

export function createDrivingHud(){
  const root=document.createElement('div');root.id='driving-hud';
  root.innerHTML=`
    <div class="road-location"><span class="road-eyebrow">SEOUL</span><strong class="road-title"></strong><span class="road-info"></span></div>
    <canvas class="road-minimap" width="240" height="180" aria-label="현재 위치와 주변 도로"></canvas>
    <div class="road-speed"><span class="speed-value">0</span><span class="speed-unit">km/h</span></div>
    <div class="road-hint"><span class="road-shortcuts"></span><button type="button" class="help-toggle" aria-expanded="false" aria-controls="driving-help"><kbd>F1</kbd> 조작법</button></div>
    <div class="vehicle-prompt" data-vehicle-prompt style="display:none"></div>
    <section class="driving-help" id="driving-help" aria-label="게임 조작법" hidden>
      <header><h2>조작법</h2><button type="button" class="help-close" aria-label="조작법 닫기">닫기 ×</button></header>
      <dl><dt>W A S D</dt><dd>가속 · 제동 · 조향 / 도보 이동</dd><dt>Space</dt><dd>핸드브레이크</dd><dt>E</dt><dd>차에 타기 / 내리기</dd><dt>V</dt><dd>운전석 / 외부 시점</dd><dt>우클릭 / 좌클릭</dt><dd>조준 / 발사</dd><dt>R</dt><dd>차량 복귀 / 도보 재장전</dd><dt>H</dt><dd>경적</dd><dt>T / Y</dt><dd>시간 / 날씨 변경</dd></dl>
      <div class="pursuit-action"></div><a class="help-map-link" href="?menu=1">출발지 다시 선택 →</a>
      <p>도로 데이터 © OpenStreetMap contributors. 교량과 접속부 높이는 연결을 위한 근사값입니다.</p>
    </section>
    <a class="road-attribution" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>`;
  document.body.append(root);
  const get=selector=>root.querySelector(selector),help=get('.driving-help'),toggle=get('.help-toggle');
  function toggleHelp(force){help.hidden=force===undefined?!help.hidden:!force;toggle.setAttribute('aria-expanded',String(!help.hidden));(help.hidden?toggle:get('.help-close')).focus();}
  toggle.addEventListener('click',()=>toggleHelp());get('.help-close').addEventListener('click',()=>toggleHelp(false));
  root.addEventListener('keydown',event=>{if(event.key==='Escape'&&!help.hidden)toggleHelp(false);});
  return {root,title:get('.road-title'),roadInfo:get('.road-info'),map:get('.road-minimap'),prompt:get('.vehicle-prompt'),hint:get('.road-shortcuts'),toggleHelp,
    updateSpeed(value,driving){get('.speed-value').textContent=Math.round(value);get('.road-speed').hidden=!driving;root.dataset.mode=driving?'car':'foot';},
  };
}

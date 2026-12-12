import {COLLECTION,circuitHref} from './catalog.js';
import './style.css';
export function createGarageHud({settings,onSelect,onDrive,onWalk,onPark,onRunway,onDoor,onName,onColor}){
  const root=document.createElement('div');root.className='garage-ui';root.innerHTML=`
    <div class="garage-heading"><span>PRIVATE COLLECTION / 06</span><h1></h1></div>
    <button class="collection-toggle" type="button">컬렉션 <kbd>G</kbd></button>
    <aside class="garage-collection"><div class="collection-head"><span>나의 컬렉션</span><button class="close-collection" aria-label="컬렉션 닫기">×</button></div>
    <div class="garage-list">${COLLECTION.map((v,i)=>`<button type="button" data-vehicle="${v.id}"><small>0${i+1} / ${v.label}</small><strong>${v.name}</strong><span>${v.detail}</span></button>`).join('')}</div>
    <div class="garage-custom"><label>차고 이름<input name="garage-name" maxlength="24" aria-label="차고 이름"></label><label class="paint-label">도장<input type="color" aria-label="선택한 차량 도장"></label></div>
    <div class="collection-actions"><button class="garage-drive primary">운전하기</button><button class="garage-walk">걸어서 둘러보기</button><button class="garage-runway">활주로로 이동</button><a class="garage-circuit">이 차로 서킷 주행 ↗</a></div>
    </aside>
    <div class="garage-bottom"><div class="garage-status"><span class="vehicle-name"></span><div><strong class="garage-speed">0</strong><span class="speed-unit">km/h</span><span class="flight-alt"></span></div></div>
    <div class="garage-tools"><button class="garage-door">도어 닫기</button><button class="garage-park">차고로 복귀</button><button class="garage-view">시점 <kbd>V</kbd></button></div></div>
    <div class="garage-controls"></div><div class="garage-notice" role="status"></div>`;document.body.append(root);
  const $=s=>root.querySelector(s),panel=$('.garage-collection'),nameInput=$('[name="garage-name"]'),colorInput=$('[type="color"]');nameInput.value=settings.name;
  function toggle(on=panel.hidden){panel.hidden=!on;root.classList.toggle('collection-open',on);}
  root.querySelectorAll('[data-vehicle]').forEach(b=>b.onclick=()=>onSelect(b.dataset.vehicle));$('.collection-toggle').onclick=()=>toggle();$('.close-collection').onclick=()=>toggle(false);
  $('.garage-drive').onclick=()=>{onDrive();toggle(false);};$('.garage-walk').onclick=()=>{onWalk();toggle(false);};$('.garage-park').onclick=()=>{onPark();toggle(true);};$('.garage-runway').onclick=()=>{onRunway();toggle(false);};$('.garage-door').onclick=onDoor;
  nameInput.onchange=()=>{onName(nameInput.value);nameInput.value=settings.name;};colorInput.oninput=()=>onColor(colorInput.value);
  let timeout;const hud={root,toggle,onView:null,notice(text){$('.garage-notice').textContent=text;clearTimeout(timeout);timeout=setTimeout(()=>$('.garage-notice').textContent='',3800);},
    get editing(){return root.contains(document.activeElement)&&['INPUT'].includes(document.activeElement.tagName);},
    select(entry){for(const b of root.querySelectorAll('[data-vehicle]'))b.setAttribute('aria-pressed',String(b.dataset.vehicle===entry.id));colorInput.value=settings.colors[entry.id];$('.garage-runway').hidden=entry.kind!=='plane';const href=circuitHref(entry.id);$('.garage-circuit').hidden=!href;if(href)$('.garage-circuit').href=href;$('.garage-drive').textContent=entry.kind==='plane'?'비행기에 탑승':entry.kind==='bike'?'바이크 타기':'운전하기';},
    update({selected,active,mode,doorsOpen,nearby}){
      $('h1').textContent=settings.name;$('.vehicle-name').textContent=active?.name||(mode==='foot'?'ON FOOT':selected.name);$('.garage-speed').textContent=active?Math.round(Math.abs(active.speed)*3.6):'—';$('.flight-alt').textContent=active?.kind==='plane'?`${Math.round(active.phys.altitude)} m · 추력 ${Math.round(active.phys.throttle*100)}%`:'';$('.garage-door').textContent=doorsOpen?'도어 닫기':'도어 열기';
      $('.garage-controls').textContent=active?.kind==='plane'?'W / S 추력 · ↑ / ↓ 기수 · ← / → 롤 · A / D 방향 · Space 브레이크 · V 시점 · R 활주로 복귀 · E 내리기':active?'W / S 가속·브레이크 · A / D 조향 · Space 핸드브레이크 · V 시점 · E 내리기 · R 복귀':mode==='foot'?`WASD 걷기 · Shift 달리기 · Space 점프 · ${nearby?`E ${nearby.name} 탑승`:'차량 가까이에서 E 탑승'} · G 컬렉션`:'차량을 선택해 운전하거나 걸어서 차고를 둘러보세요';
    },
  };$('.garage-view').onclick=()=>hud.onView?.();toggle(true);return hud;
}

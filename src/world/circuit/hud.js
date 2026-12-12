import {formatLapTime} from './raceLogic.js';
import './hud.css';
export function createRaceHud({track,onStart,onPause,onReset}){
  const root=document.createElement('div');root.id='race-hud';
  root.innerHTML=`<div class="race-heading"><span>BAEGUN CIRCUIT</span><strong>백운 서킷</strong><small>GT SPRINT / ${ (track.length/1000).toFixed(2) } km</small></div>
    <div class="race-lap"><span class="race-position">6<small> / 6</small></span><span class="race-lap-text">LAP 1 / 3</span></div>
    <div class="race-times"><span>LAP <b class="lap-time">0:00.000</b></span><span>BEST <b class="best-time">—</b></span></div>
    <ol class="race-standings" aria-label="경기 순위"></ol>
    <canvas class="race-map" width="260" height="210" aria-label="서킷과 참가 차량 위치"></canvas>
    <div class="race-instruments"><div class="race-rpm"><i></i></div><div><span class="race-gear">N</span><strong class="race-speed">0</strong><small>km/h</small></div></div>
    <div class="race-controls"><span>WASD 주행</span><span>Space 핸드브레이크</span><span>V 시점</span><button class="recover-car" type="button">R 차량 복귀</button><button class="pause-race" type="button">Esc 일시정지</button></div>
    <div class="race-countdown" aria-live="polite"></div><div class="race-notice" role="status"></div>
    <section class="race-overlay"><span class="race-eyebrow">BAEGUN MOTORSPORT PARK</span><h1>백운 서킷</h1><p class="race-brief">3랩 스프린트 · AI 드라이버 5명<br>고저차 29m의 산악 코스</p><button class="start-race" type="button">레이스 시작 <span>↵</span></button><p class="race-overlay-controls">W / S 가속·제동 &nbsp; A / D 조향<br>V 운전석·외부 시점 &nbsp; R 코스 복귀</p><p class="race-result"></p></section>
    <div class="race-credit">PBR / HDRI · <a href="https://polyhaven.com/license" target="_blank" rel="noreferrer">Poly Haven CC0</a></div>`;
  document.body.append(root);const get=s=>root.querySelector(s),list=get('.race-standings'),rows=new Map();
  get('.start-race').addEventListener('click',onStart);get('.pause-race').addEventListener('click',onPause);get('.recover-car').addEventListener('click',onReset);
  const canvas=get('.race-map'),ctx=canvas.getContext('2d');let noticeUntil=0;
  return {root,
    notice(text){get('.race-notice').textContent=text;noticeUntil=performance.now()+2800;},
    update({state,cars,player,paused}){
      const mine=state.standings.find(s=>s.id==='player'),speed=Math.round(Math.abs(player.speed)*3.6);
      get('.race-position').innerHTML=`${mine?.rank||6}<small> / ${cars.length}</small>`;get('.race-lap-text').textContent=`LAP ${Math.min(3,mine?.lap||1)} / 3`;
      get('.lap-time').textContent=formatLapTime(mine?.currentLapTime||0);get('.best-time').textContent=mine?.bestLap?formatLapTime(mine.bestLap):'—';
      get('.race-speed').textContent=speed;get('.race-gear').textContent=speed<2?'N':String(Math.min(6,Math.floor(speed/47)+1));
      get('.race-rpm i').style.transform=`scaleX(${speed<2?.05:(speed%47)/47*.72+.28})`;
      const overlay=get('.race-overlay');overlay.hidden=!paused&&!['grid','finished'].includes(state.phase);
      get('.race-eyebrow').textContent=paused?'SESSION PAUSED':state.phase==='finished'?'RACE COMPLETE':'BAEGUN MOTORSPORT PARK';
      get('.race-overlay h1').textContent=paused?'일시정지':state.phase==='finished'?`${mine?.rank||6}위 완주`:'백운 서킷';
      get('.race-brief').hidden=paused||state.phase==='finished';get('.start-race').firstChild.textContent=paused?'주행 계속 ':state.phase==='finished'?'다시 도전 ':'레이스 시작 ';
      get('.race-result').textContent=state.phase==='finished'?`TOTAL ${formatLapTime(mine?.totalTime||state.elapsed)}  /  BEST ${formatLapTime(mine?.bestLap||0)}`:'';
      const count=get('.race-countdown');count.textContent=state.phase==='countdown'?String(Math.max(1,Math.ceil(state.countdown))):state.phase==='racing'&&state.elapsed<1?'GO':'';
      get('.race-notice').hidden=performance.now()>noticeUntil;
      for(const entry of state.standings){
        if(!rows.has(entry.id)){const row=document.createElement('li');const rank=document.createElement('b'),name=document.createElement('span'),lap=document.createElement('small');row.append(rank,name,lap);row.dataset.driver=entry.id;rows.set(entry.id,row);}
        const row=rows.get(entry.id);row.children[0].textContent=entry.rank;row.children[1].textContent=entry.name;row.children[2].textContent=entry.finished?'FIN':`L${Math.max(1,entry.lap)}`;list.append(row);
      }
      ctx.clearRect(0,0,260,210);const X=x=>130+x*.22,Z=z=>125+z*.22;
      ctx.strokeStyle='#181d20b0';ctx.lineWidth=7;ctx.lineJoin='round';ctx.beginPath();track.samples.forEach((p,i)=>i?ctx.lineTo(X(p.x),Z(p.z)):ctx.moveTo(X(p.x),Z(p.z)));ctx.closePath();ctx.stroke();ctx.strokeStyle='#e3e8e1';ctx.lineWidth=2;ctx.stroke();
      for(const car of cars){ctx.beginPath();ctx.arc(X(car.position.x),Z(car.position.z),car.id==='player'?4:2.7,0,Math.PI*2);ctx.fillStyle=car.id==='player'?'#ff694d':'#f2f2eb';ctx.fill();}
    },
  };
}

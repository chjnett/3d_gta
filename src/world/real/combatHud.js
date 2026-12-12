export function createRoadCombatHud(root){
  const status=document.createElement('div');status.dataset.combatStatus='';status.style.cssText='position:absolute;top:20px;right:24px;text-align:right;background:#122126de;border-radius:10px;padding:12px 16px;min-width:190px';
  const stars=document.createElement('div');stars.style.cssText='font-size:24px;color:#ffc96b;letter-spacing:3px';
  const health=document.createElement('div'),ammo=document.createElement('div');ammo.style.marginTop='4px';
  const start=document.createElement('button');start.textContent='P · 경찰 추격 시작';start.style.cssText='margin-top:8px;pointer-events:auto;border:1px solid #738b92;border-radius:5px;padding:6px 10px;color:white;background:#213b43;cursor:pointer';
  status.append(stars,health,ammo,start);root.append(status);
  const crosshair=document.createElement('div');crosshair.textContent='+';crosshair.style.cssText='position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font-size:30px;display:none';root.append(crosshair);
  const banner=document.createElement('div');banner.style.cssText='position:absolute;top:38%;width:100%;text-align:center;font-size:64px;font-weight:900;color:#ef6056;display:none';root.append(banner);
  const toast=document.createElement('div');toast.style.cssText='position:absolute;top:110px;left:50%;transform:translateX(-50%);padding:8px 16px;background:#122126e8;border-radius:6px;display:none';root.append(toast);
  const hurt=document.createElement('div');hurt.style.cssText='position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 0 90px #c9211d;opacity:0';root.append(hurt);
  let toastUntil=0;
  return {start,
    toast(text){toast.textContent=text;toastUntil=performance.now()+3500;toast.style.display='block';},
    hurt(amount){hurt.style.opacity=Math.min(.7,amount);},
    banner(text){banner.textContent=text;banner.style.display=text?'block':'none';},
    setCombat(s){
      stars.textContent='★'.repeat(s.stars)+'☆'.repeat(5-s.stars);
      stars.style.opacity=s.searching&&performance.now()%800<400?'.4':'1';
      health.textContent=`체력 ${Math.ceil(s.health)}${s.bust>0?` · 체포 ${Math.round(s.bust*100)}%`:''}`;
      ammo.textContent=s.armed?`권총 ${s.clip} / ${s.reserve}${s.reloading?' · 재장전 중':''}`:'차에서 내려 우클릭 조준 · 좌클릭 발사';
      crosshair.style.display=s.crosshair?'block':'none';start.style.display=s.stars?'none':'inline-block';
      if(performance.now()>toastUntil)toast.style.display='none';
      hurt.style.opacity=Math.max(0,Number(hurt.style.opacity)-.025);
    },
  };
}

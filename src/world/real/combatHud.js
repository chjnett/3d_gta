export function createRoadCombatHud(root){
  const status=document.createElement('div');status.dataset.combatStatus='';status.className='combat-status';
  const stars=document.createElement('div');stars.className='wanted-stars';stars.setAttribute('aria-label','수배 단계');
  const health=document.createElement('div');health.className='health-readout';
  const healthTrack=document.createElement('div');healthTrack.className='health-track';
  const healthFill=document.createElement('div');healthFill.className='health-fill';healthTrack.append(healthFill);
  const ammo=document.createElement('div');ammo.className='ammo-readout';
  const clip=document.createElement('strong'),reserve=document.createElement('span');ammo.append(clip,reserve);
  const start=document.createElement('button');start.type='button';start.className='pursuit-start';start.textContent='P  ·  경찰 추격 시작';
  (root.querySelector('.pursuit-action')||status).append(start);
  status.append(stars,health,healthTrack,ammo);root.append(status);
  const crosshair=document.createElement('div');crosshair.className='combat-crosshair';crosshair.hidden=true;root.append(crosshair);
  const banner=document.createElement('div');banner.className='combat-banner';banner.hidden=true;root.append(banner);
  const toast=document.createElement('div');toast.className='combat-toast';toast.hidden=true;toast.setAttribute('role','status');root.append(toast);
  const hurt=document.createElement('div');hurt.className='combat-hurt';root.append(hurt);
  let toastUntil=0;
  return {start,
    toast(text){toast.textContent=text;toastUntil=performance.now()+3500;toast.hidden=false;},
    hurt(amount){hurt.style.opacity=Math.min(.7,amount);},
    banner(text){banner.textContent=text;banner.hidden=!text;},
    setCombat(s){
      stars.textContent='★'.repeat(s.stars);stars.hidden=!s.stars;stars.setAttribute('aria-label',`수배 ${s.stars}단계`);
      stars.style.opacity=s.searching&&performance.now()%800<400?'.4':'1';
      health.textContent=`체력 ${Math.ceil(s.health)}${s.bust>0?` · 체포 ${Math.round(s.bust*100)}%`:''}`;
      healthFill.style.transform=`scaleX(${Math.max(0,Math.min(1,s.health/100))})`;healthFill.style.background=s.health<30?'#ff6751':'';
      ammo.hidden=!s.armed;clip.textContent=s.clip;reserve.textContent=s.reloading?'재장전':`/ ${s.reserve}  권총`;
      crosshair.hidden=!s.crosshair;start.hidden=!!s.stars;
      if(performance.now()>toastUntil)toast.hidden=true;
      hurt.style.opacity=Math.max(0,Number(hurt.style.opacity)-.025);
    },
  };
}

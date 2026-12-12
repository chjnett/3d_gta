import { MAPS, shouldShowMapMenu, mapForParams, rememberMap } from './ui/mapCatalog.js';
import { showMapMenu } from './ui/mapMenu.js';
import './ui/mapMenu.css';

const params=new URLSearchParams(location.search);
if(shouldShowMapMenu(params)){
  showMapMenu({maps:MAPS});
}else{
  document.body.classList.remove('map-menu');
  rememberMap(mapForParams(params)?.id);
  if(params.get('hud')!=='0'){
    const back=document.createElement('a');back.className='map-return';back.href='?menu=1';back.textContent='← 맵 선택';
    document.body.append(back);
  }
  const runtime=params.get('world')==='garage'?import('./world/garage/boot.js').then(m=>m.bootGarage({params})):params.get('world')==='circuit'?import('./world/circuit/boot.js').then(m=>m.bootCircuit({params})):import('./gameBoot.js');
  runtime.catch(error=>{
    document.getElementById('wt-loader')?.remove();
    const message=document.createElement('div');message.id='failure';
    message.textContent=`게임을 불러오지 못했습니다. ${error.message}`;document.body.append(message);
  });
}

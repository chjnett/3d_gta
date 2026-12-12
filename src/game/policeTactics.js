const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export const PURSUIT_ROLES=['intercept','left','right','rear','support'];

// Stable roles prevent every cruiser from selecting the same point on the suspect.
export function pursuitSlot(role,P){
  const speed=Math.hypot(P.vel.x,P.vel.z),moving=P.inCar&&speed>4;
  const yaw=speed>2?Math.atan2(P.vel.x,P.vel.z):(P.yaw??0);
  const fx=Math.sin(yaw),fz=Math.cos(yaw),rx=fz,rz=-fx;
  const slots=moving?{
    intercept:[16+Math.min(12,speed*.5),0],left:[-5,3.5],right:[-11,-3.5],rear:[-21,0],support:[-33,3.5],
  }:{intercept:[12,0],left:[7,10],right:[-8,-10],rear:[-16,0],support:[-17,10]};
  const [ahead,side]=slots[role]||slots.support,target=P.inCar?P.carPos:P.feet;
  return {x:target.x+fx*ahead+rx*side,y:target.y,z:target.z+fz*ahead+rz*side,fx,fz,moving,anchor:target};
}

export function pursuitSpeed(role,P,position,slot,distance){
  if(!slot.moving)return distance<2.3?0:Math.min(20,Math.max(2,(distance-1.5)*1.5));
  const error=(slot.x-position.x)*slot.fx+(slot.z-position.z)*slot.fz;
  return clamp(Math.hypot(P.vel.x,P.vel.z)+error*.7,0,role==='intercept'?30:34);
}

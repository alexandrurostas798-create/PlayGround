const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

let w = 0, h = 0, dpr = 1, last = performance.now();
function resize(){
  dpr = Math.min(devicePixelRatio || 1, 2);
  w = innerWidth; h = innerHeight;
  canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr);
  canvas.style.width = w+'px'; canvas.style.height = h+'px';
  ctx.setTransform(dpr,0,0,dpr,0,0);
}
addEventListener('resize', resize); resize();

const camera = {x:0,y:1.65,z:12,yaw:Math.PI,pitch:-0.04};
const keys = {};
let pointerLocked = false, started = false, sprinting = false;
const joy = {x:0,y:0,active:false,id:null};

function project(x,y,z){
  const dx=x-camera.x, dz=z-camera.z;
  const cy=Math.cos(camera.yaw), sy=Math.sin(camera.yaw);
  const rightX=cy, rightZ=sy;
  const forwardX=sy, forwardZ=-cy;
  const rx=dx*rightX+dz*rightZ;
  const rz=dx*forwardX+dz*forwardZ;
  if(rz < 0.08) return null;
  const ry=y-camera.y;
  const cp=Math.cos(camera.pitch), sp=Math.sin(camera.pitch);
  const pitchY=ry*cp-rz*sp;
  const depth=ry*sp+rz*cp;
  if(depth < 0.08) return null;
  const f=Math.min(w,h)*1.05;
  return {x:w/2+rx*f/depth,y:h/2-pitchY*f/depth,depth,rx};
}

function polygon(points, fill, stroke){
  ctx.beginPath();
  points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
  ctx.closePath();
  if(fill){ctx.fillStyle=fill;ctx.fill();}
  if(stroke){ctx.strokeStyle=stroke;ctx.stroke();}
}

function drawSky(){
  const grad=ctx.createLinearGradient(0,0,0,h);
  grad.addColorStop(0,'#cbd6dc'); grad.addColorStop(.58,'#dfe6e7'); grad.addColorStop(1,'#b6c1bd');
  ctx.fillStyle=grad; ctx.fillRect(0,0,w,h);

  // soft graphic clouds
  ctx.fillStyle='rgba(255,255,255,.38)';
  const drift=(camera.x*0.12)%180;
  for(let i=-1;i<5;i++){
    const cx=((i*260-drift+w*.15)%(w+300))-150;
    const cy=h*.19+(i%2)*28;
    ctx.beginPath(); ctx.ellipse(cx,cy,58,10,0,0,Math.PI*2); ctx.fill();
  }
}

function drawBaseplate(){
  const min=-22,max=22,tile=2;
  const tiles=[];
  for(let z=min;z<max;z+=tile){
    for(let x=min;x<max;x+=tile){
      const cx=x+tile/2, cz=z+tile/2;
      const dx=cx-camera.x,dz=cz-camera.z;
      const depth=dx*Math.sin(camera.yaw)+dz*(-Math.cos(camera.yaw));
      tiles.push({x,z,depth});
    }
  }
  tiles.sort((a,b)=>b.depth-a.depth);
  for(const t of tiles){
    const p1=project(t.x,t.z,0),p2=project(t.x+tile,t.z,0),p3=project(t.x+tile,t.z+tile,0),p4=project(t.x,t.z+tile,0);
    if(!p1&&!p2&&!p3&&!p4) continue;
    const points=[p1,p2,p3,p4].filter(Boolean);
    if(points.length<3) continue;
    const checker=((t.x/tile)+(t.z/tile))&1;
    polygon(points,checker?'#7fa271':'#82a775',null);
  }

  // Baseplate edge slab
  const y=-.34;
  for(const side of [0,1]){
    let a,b;
    if(side===0){a=[project(-22,y,-22),project(22,y,-22),project(22,0,-22),project(-22,0,-22)];}
    else{a=[project(-22,y,22),project(22,y,22),project(22,0,22),project(-22,0,22)];}
    if(a.every(Boolean)) polygon(a,'#607958',null);
  }

  // studs
  const studs=[];
  for(let z=-20;z<=20;z+=2){
    for(let x=-20;x<=20;x+=2){
      const dx=x-camera.x,dz=z-camera.z;
      const depth=dx*Math.sin(camera.yaw)+dz*(-Math.cos(camera.yaw));
      if(depth>1&&depth<55) studs.push({x,z,depth});
    }
  }
  studs.sort((a,b)=>b.depth-a.depth);
  for(const s of studs) drawStud(s.x,s.z);
}

function drawStud(x,z){
  const top=project(x,.31,z);
  const ground=project(x,0,z);
  if(!top||!ground||top.depth<.1||top.depth>55)return;
  const f=Math.min(w,h)*1.05;
  const r=Math.max(.8, f/top.depth*.30);

  // subtle stud shadow
  ctx.beginPath();ctx.ellipse(top.x+ r*.12,top.y+r*.11,r*.83,r*.28,-.05,0,Math.PI*2);
  ctx.fillStyle='rgba(55,82,48,.24)';ctx.fill();

  ctx.beginPath();ctx.ellipse(top.x,top.y,r,r*.58,0,0,Math.PI*2);
  ctx.fillStyle='#719b61';ctx.fill();
  ctx.strokeStyle='rgba(55,82,48,.16)';ctx.lineWidth=1;ctx.stroke();

  ctx.beginPath();ctx.ellipse(top.x,top.y-r*.08,r*.72,r*.40,0,0,Math.PI*2);
  ctx.fillStyle='rgba(255,255,255,.055)';ctx.fill();
}

function render(){
  drawSky();
  drawBaseplate();
}

function update(dt){
  const forward=(keys.KeyW||keys.ArrowUp?1:0)-(keys.KeyS||keys.ArrowDown?1:0)-joy.y;
  const strafe=(keys.KeyD||keys.ArrowRight?1:0)-(keys.KeyA||keys.ArrowLeft?1:0)+joy.x;
  const len=Math.hypot(forward,strafe)||1;
  const speed=(sprinting?5.8:3.5)*dt;
  const fy=forward/len, sx=strafe/len;
  const fx=Math.sin(camera.yaw), fz=-Math.cos(camera.yaw);
  const rx=Math.cos(camera.yaw), rz=Math.sin(camera.yaw);
  camera.x+= (fx*fy+rx*sx)*speed;
  camera.z+= (fz*fy+rz*sx)*speed;
  camera.x=Math.max(-21,Math.min(21,camera.x));
  camera.z=Math.max(-21,Math.min(21,camera.z));
}

function loop(now){
  const dt=Math.min(.035,(now-last)/1000); last=now;
  update(dt); render(); requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

addEventListener('keydown',e=>{keys[e.code]=true;if(e.code==='ShiftLeft'||e.code==='ShiftRight')sprinting=true;});
addEventListener('keyup',e=>{keys[e.code]=false;if(e.code==='ShiftLeft'||e.code==='ShiftRight')sprinting=false;});

canvas.addEventListener('click',()=>{ if(started && matchMedia('(pointer:fine)').matches && document.pointerLockElement!==canvas) canvas.requestPointerLock?.(); });
document.addEventListener('pointerlockchange',()=>{pointerLocked=document.pointerLockElement===canvas;});
document.addEventListener('mousemove',e=>{if(pointerLocked){camera.yaw+=e.movementX*.0022;camera.pitch=Math.max(-.55,Math.min(.55,camera.pitch-e.movementY*.0018));}});

let lookPointer=null,lastLX=0,lastLY=0;
canvas.addEventListener('pointerdown',e=>{
  if(!started)return;
  if(e.pointerType==='touch'&&e.clientX>w*.55){lookPointer=e.pointerId;lastLX=e.clientX;lastLY=e.clientY;canvas.setPointerCapture(e.pointerId);}
});
canvas.addEventListener('pointermove',e=>{
  if(e.pointerId===lookPointer){
    camera.yaw+=(e.clientX-lastLX)*.005;
    camera.pitch=Math.max(-.55,Math.min(.55,camera.pitch-(e.clientY-lastLY)*.004));
    lastLX=e.clientX;lastLY=e.clientY;
  }
});
canvas.addEventListener('pointerup',e=>{if(e.pointerId===lookPointer)lookPointer=null;});

const joystick=document.getElementById('joystick'),stick=document.getElementById('stick');
function moveStick(e){
  const r=joystick.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
  let dx=e.clientX-cx,dy=e.clientY-cy;const max=r.width*.34;const len=Math.hypot(dx,dy);
  if(len>max){dx=dx/len*max;dy=dy/len*max;}
  stick.style.transform=`translate(${dx}px,${dy}px)`;
  joy.x=dx/max;joy.y=dy/max;
}
joystick.addEventListener('pointerdown',e=>{joy.active=true;joy.id=e.pointerId;joystick.setPointerCapture(e.pointerId);moveStick(e);});
joystick.addEventListener('pointermove',e=>{if(joy.active&&e.pointerId===joy.id)moveStick(e);});
function releaseJoy(e){if(e.pointerId===joy.id){joy.active=false;joy.x=0;joy.y=0;stick.style.transform='translate(0,0)';}}
joystick.addEventListener('pointerup',releaseJoy);joystick.addEventListener('pointercancel',releaseJoy);

const sprint=document.getElementById('sprintBtn');
sprint.addEventListener('pointerdown',e=>{e.preventDefault(); sprinting=true;sprint.setPointerCapture(e.pointerId);});
sprint.addEventListener('pointerup',()=>sprinting=false);sprint.addEventListener('pointercancel',()=>sprinting=false);

const prompt=document.getElementById('startPrompt');
document.getElementById('playBtn').addEventListener('click',()=>{
  started=true;prompt.classList.add('hidden');
  if(matchMedia('(pointer:fine)').matches) canvas.requestPointerLock?.();
});

document.getElementById('soundBtn').addEventListener('click',e=>{
  e.currentTarget.textContent=e.currentTarget.textContent==='♪'?'×':'♪';
});

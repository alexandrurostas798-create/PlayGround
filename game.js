import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

const canvas=document.querySelector('#game');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2)); renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.outputColorSpace=THREE.SRGBColorSpace;
const scene=new THREE.Scene(); scene.background=new THREE.Color(0x071116); scene.fog=new THREE.FogExp2(0x071116,.018);
const camera=new THREE.PerspectiveCamera(70,innerWidth/innerHeight,.1,500);

const hemi=new THREE.HemisphereLight(0xb4fff0,0x18201e,1.4); scene.add(hemi);
const sun=new THREE.DirectionalLight(0xdffff7,2); sun.position.set(-15,25,10); sun.castShadow=true; sun.shadow.mapSize.set(1024,1024); scene.add(sun);

// Arena
const floorMat=new THREE.MeshStandardMaterial({color:0x11191a,roughness:.78,metalness:.15});
const floor=new THREE.Mesh(new THREE.PlaneGeometry(90,90),floorMat); floor.rotation.x=-Math.PI/2; floor.receiveShadow=true; scene.add(floor);
const grid=new THREE.GridHelper(90,45,0x4b8580,0x263936); grid.position.y=.012; scene.add(grid);
const wallMat=new THREE.MeshStandardMaterial({color:0x15211f,roughness:.7,metalness:.25});
function pillar(x,z,s=3){const g=new THREE.Group(); const b=new THREE.Mesh(new THREE.BoxGeometry(s,3,s),wallMat);b.position.y=1.5;b.castShadow=true;b.receiveShadow=true;g.add(b);const cap=new THREE.Mesh(new THREE.BoxGeometry(s*1.08,.18,s*1.08),new THREE.MeshStandardMaterial({color:0x9affdf,emissive:0x1d5a50,emissiveIntensity:.7}));cap.position.y=3.05;g.add(cap);g.position.set(x,0,z);scene.add(g);return g}
[[-16,-12],[16,-12],[-23,8],[23,8],[-8,18],[9,-19],[0,5]].forEach(p=>pillar(p[0],p[1],p[0]%3?3.5:4.5));
// glowing boundary
const wallGeo=new THREE.BoxGeometry(90,.8,.8);[-45,45].forEach(z=>{let w=new THREE.Mesh(wallGeo,new THREE.MeshStandardMaterial({color:0x1a302d,emissive:0x183b35}));w.position.set(0,.4,z);scene.add(w)});

const player={pos:new THREE.Vector3(0,0,14),yaw:0,pitch:-.08,hp:100,speed:9};
let enemies=[],bullets=[],particles=[],running=false,gameOver=false,score=0,kills=0,wave=1;
const keys={};

function makeEnemy(){
 const g=new THREE.Group();
 const skin=new THREE.MeshStandardMaterial({color:0x8d241f,roughness:.58,emissive:0x320500,emissiveIntensity:.45});
 const body=new THREE.Mesh(new THREE.SphereGeometry(.72,12,8),skin);body.scale.set(.82,1.05,.82);body.position.y=1.25;body.castShadow=true;g.add(body);
 const head=new THREE.Mesh(new THREE.SphereGeometry(.48,10,8),skin);head.position.set(0,2.15,.05);head.castShadow=true;g.add(head);
 const eye=new THREE.Mesh(new THREE.SphereGeometry(.09,8,6),new THREE.MeshBasicMaterial({color:0xffff9a}));eye.position.set(.19,2.22,.38);g.add(eye);
 const eye2=eye.clone();eye2.position.x=-.19;g.add(eye2);
 const armGeo=new THREE.CapsuleGeometry(.16,.75,4,6);for(const x of [-.82,.82]){const arm=new THREE.Mesh(armGeo,skin);arm.position.set(x,1.25,.05);arm.rotation.z=x>0?-0.25:0.25;arm.castShadow=true;g.add(arm)}
 const angle=Math.random()*Math.PI*2,r=24+Math.random()*8;g.position.set(Math.cos(angle)*r,0,Math.sin(angle)*r);
 g.userData={hp:35+wave*7,speed:1.6+wave*.12,phase:Math.random()*10};scene.add(g);return g;
}
function spawnWave(n){for(let i=0;i<n;i++){setTimeout(()=>{if(running)enemies.push(makeEnemy())},i*180)}}

function muzzleFlash(){const p=new THREE.PointLight(0xffa45c,5,10);p.position.copy(camera.position);scene.add(p);setTimeout(()=>scene.remove(p),55)}
function shoot(){if(!running)return;const origin=camera.position.clone();const dir=new THREE.Vector3(0,0,-1).applyQuaternion(camera.quaternion).normalize();bullets.push({pos:origin.add(dir.clone().multiplyScalar(.8)),vel:dir.multiplyScalar(38),life:1.5});muzzleFlash();}
function burst(pos,color=0xff6a40){for(let i=0;i<13;i++){const m=new THREE.Mesh(new THREE.SphereGeometry(.045,5,4),new THREE.MeshBasicMaterial({color}));m.position.copy(pos);scene.add(m);particles.push({m,vel:new THREE.Vector3((Math.random()-0.5)*5,Math.random()*4,(Math.random()-0.5)*5),life:.7})}}

const raycaster=new THREE.Raycaster();
function onShoot(){shoot()}
canvas.addEventListener('pointerdown',e=>{if(running&&e.pointerType==='mouse'&&!gameOver){canvas.requestPointerLock?.();shoot()}});
window.addEventListener('keydown',e=>{keys[e.code]=true;if(e.code==='Space')shoot()});window.addEventListener('keyup',e=>keys[e.code]=false);
window.addEventListener('mousemove',e=>{if(document.pointerLockElement===canvas){player.yaw-=e.movementX*.0022;player.pitch=Math.max(-.55,Math.min(.55,player.pitch-e.movementY*.0018))}});

function updateMobile(){const j=document.querySelector('#joystick'),stick=document.querySelector('#stick');let active=false,base={x:0,y:0};j.addEventListener('pointerdown',e=>{active=true;j.setPointerCapture(e.pointerId)});j.addEventListener('pointermove',e=>{if(!active)return;const r=j.getBoundingRect?.()||j.getBoundingClientRect();let dx=e.clientX-(r.left+r.width/2),dy=e.clientY-(r.top+r.height/2);const len=Math.hypot(dx,dy)||1,m=Math.min(38,len);dx=dx/len*m;dy=dy/len*m;stick.style.transform=`translate(${dx}px,${dy}px)`;base={x:dx/38,y:dy/38}});j.addEventListener('pointerup',()=>{active=false;base={x:0,y:0};stick.style.transform='translate(0,0)'}) ;window._moveStick=base}
updateMobile();
const shootBtn=document.querySelector('#shootBtn');shootBtn.addEventListener('pointerdown',e=>{e.preventDefault();shoot()});
// Look drag on mobile
let lookTouch=null;canvas.addEventListener('touchstart',e=>{if(e.touches.length){lookTouch={x:e.touches[0].clientX,y:e.touches[0].clientY}}},{passive:true});canvas.addEventListener('touchmove',e=>{if(!lookTouch)return;const t=e.touches[0];player.yaw-= (t.clientX-lookTouch.x)*.004;player.pitch=Math.max(-.55,Math.min(.55,player.pitch-(t.clientY-lookTouch.y)*.003));lookTouch={x:t.clientX,y:t.clientY}},{passive:true});

function reset(){enemies.forEach(e=>scene.remove(e));bullets.forEach(b=>{});for(const p of particles)scene.remove(p.m);enemies=[];bullets=[];particles=[];score=0;kills=0;wave=1;player.hp=100;player.pos.set(0,0,14);gameOver=false;document.querySelector('#gameover').style.display='none';spawnWave(12);running=true}
function start(){document.querySelector('#start').style.display='none';reset()}
document.querySelector('#play').addEventListener('click',start);document.querySelector('#retry').addEventListener('click',start);

let last=performance.now();
function animate(now){requestAnimationFrame(animate);const dt=Math.min((now-last)/1000,.05);last=now;
 if(running){
  let forward=(keys.KeyW?1:0)-(keys.KeyS?1:0)-(window._moveStick?.y||0), right=(keys.KeyD?1:0)-(keys.KeyA?1:0)+(window._moveStick?.x||0);
  const f=new THREE.Vector3(-Math.sin(player.yaw),0,-Math.cos(player.yaw));const r=new THREE.Vector3(Math.cos(player.yaw),0,-Math.sin(player.yaw));const move=f.multiplyScalar(forward).add(r.multiplyScalar(right));if(move.lengthSq()>0){move.normalize().multiplyScalar(player.speed*dt);player.pos.add(move);player.pos.x=Math.max(-41,Math.min(41,player.pos.x));player.pos.z=Math.max(-41,Math.min(41,player.pos.z))}
  player.pos.y=1.7;camera.position.copy(player.pos);camera.rotation.set(player.pitch,player.yaw,0,'YXZ');
  for(let i=bullets.length-1;i>=0;i--){const b=bullets[i];b.pos.addScaledVector(b.vel,dt);b.life-=dt;let hit=false;for(let j=enemies.length-1;j>=0;j--){const e=enemies[j];if(e.position.distanceTo(b.pos)<.95){e.userData.hp-=35;hit=true;burst(b.pos,0xff6a40);if(e.userData.hp<=0){scene.remove(e);enemies.splice(j,1);kills++;score+=100+wave*20;burst(e.position,0x6cff90)}break}}if(hit||b.life<=0)bullets.splice(i,1)}
  for(const e of enemies){const d=player.pos.clone().sub(e.position);d.y=0;const dist=d.length();if(dist>1.15){d.normalize();e.position.addScaledVector(d,e.userData.speed*dt);e.lookAt(player.pos.x,e.position.y,player.pos.z)}else{player.hp-=12*dt;if(player.hp<=0){player.hp=0;running=false;gameOver=true;document.querySelector('#gameover').style.display='flex';document.querySelector('#finalScore').textContent=`SCORE ${String(score).padStart(4,'0')}`}}e.position.y=Math.sin(now*.004+e.userData.phase)*.06}
  if(enemies.length===0&&running){wave++;spawnWave(10+wave*2);setTimeout(()=>{},1)}
 }
 document.querySelector('#health').style.width=player.hp+'%';document.querySelector('#score').textContent=String(score).padStart(4,'0');document.querySelector('#kills').textContent=kills;document.querySelector('#waveNum').textContent='WAVE '+wave;document.querySelector('#enemies').textContent=enemies.length;
 renderer.render(scene,camera);
}
renderer.setSize(innerWidth,innerHeight,false);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();window.addEventListener('resize',()=>{renderer.setSize(innerWidth,innerHeight,false);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix()});requestAnimationFrame(animate);

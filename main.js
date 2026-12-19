
(()=>{
"use strict";

for(const key of ["__aircraftAllFinish","__reflectionFinish","__fuselageFinish"]){
try{window[key]?.stop?.()}catch(e){}
}
for(const id of [
"geofs-aircraft-reflection",
"geofs-reflection-open",
"geofs-aircraft-finish",
"geofs-fuselage-finish",
"geofs-aircraft-all-finish"
]){
document.getElementById(id)?.remove();
}

const C=window.Cesium,G=window.geofs;
if(!C||!G?.aircraft?.instance)throw Error("GeoFS aircraft not ready");

const S={
rough:.015,
spec:.050,
ibl:1.500,
fresnel:6.000,
edge:6.000,
sun:5.250,
width:.415,
cap:.690,
r:1,g:1,b:1,
sat:1,
bright:.500,
contrast:1
};

const active=new Map();
let current=null,lastCount=0,lastWheels=0;
let timer=null;

const tint=new C.Cartesian3(S.r,S.g,S.b);

const shaderSource=`
void fragmentMain(FragmentInput fsInput,inout czm_modelMaterial material){

vec3 N=normalize(material.normalEC);
vec3 V=normalize(-v_positionEC);
vec3 L=normalize(czm_lightDirectionEC);

float NV=clamp(abs(dot(N,V)),0.0,1.0);
float NL=clamp(dot(N,L),0.0,1.0);

float fresnel=pow(1.0-NV,5.0);
float grazing=pow(1.0-NV,2.0);

vec3 R=reflect(-L,N);
float alignment=max(dot(R,V),0.0);

float exponent=mix(96.0,4.0,0.8191489);
float highlight=pow(alignment,exponent);
float illumination=smoothstep(0.015,0.35,NL);

float sunHighlight=highlight*illumination;
float sideHighlight=grazing*smoothstep(0.03,0.7,NL);

float boost=
1.0+
fresnel*6.0+
sideHighlight*6.0+
sunHighlight*5.25;

vec3 baseSpecular=mix(
material.specular,
vec3(1.0),
0.05
);

material.specular=min(
baseSpecular*boost,
vec3(0.690)
);

material.roughness=0.015;

vec3 color=material.diffuse;
float gray=dot(color,vec3(0.2126,0.7152,0.0722));

color=mix(vec3(gray),color,1.0);
color=(color-vec3(0.5))*1.0+vec3(0.5);
material.diffuse=max(color*vec3(1.0)*0.500,vec3(0.0));
}
`;

function makeShader(){
return new C.CustomShader({
mode:C.CustomShaderMode.MODIFY_MATERIAL,
lightingModel:C.LightingModel.PBR,
uniforms:{},
fragmentShaderText:shaderSource
});
}

function getModel(part){
return part?.["3dmodel"]?._model||null;
}

function scan(inst){
const parts=inst.parts||{};
const wheelRefs=new Set(
Array.isArray(inst.wheels)?inst.wheels:[]
);
const wheelModels=new Set();
const candidates=new Map();
let wheels=0,pending=0;

for(const [name,p] of Object.entries(parts)){
if(!p||typeof p!=="object")continue;
const model=getModel(p);
const isWheel=
String(p.type||"").toLowerCase()==="wheel"||
wheelRefs.has(p);

if(isWheel){
wheels++;
if(model)wheelModels.add(model);
continue;
}

if(p["3dmodel"]&&!model)pending++;
if(!model)continue;

if(!candidates.has(model))candidates.set(model,[]);
candidates.get(model).push(name);
}

// 車輪と同じModelを共有している場合は安全のため除外
for(const model of wheelModels)candidates.delete(model);

return{candidates,wheels,pending};
}

function removeModel(model){
const rec=active.get(model);
if(!rec)return;

try{
if(model.customShader===rec.shader){
model.customShader=undefined;
}
}catch(e){}

try{
if(rec.ibl&&rec.old){
rec.ibl.imageBasedLightingFactor=rec.old;
}
}catch(e){}

try{rec.shader.destroy()}catch(e){}
active.delete(model);
}

function clearAll(){
for(const model of [...active.keys()]){
removeModel(model);
}
}

function applyModel(model,names){
if(active.has(model))return true;
if(model.customShader)return false;

let shader;
try{
shader=makeShader();

const ibl=model.imageBasedLighting;
let old=null;

if(ibl){
const f=ibl.imageBasedLightingFactor;
old=new C.Cartesian2(f?.x??1,f?.y??1);
ibl.imageBasedLightingFactor=
new C.Cartesian2(old.x,1.500);
}

model.customShader=shader;

active.set(model,{
shader,
ibl,
old,
names
});

return true;

}catch(e){
try{shader?.destroy()}catch(_){}
console.error("[Aircraft Reflection] Failed:",names,e);
return false;
}
}

function sync(){
const inst=G.aircraft?.instance;
if(!inst)return;

if(inst!==current){
clearAll();
current=inst;
console.log("[Aircraft Reflection] Aircraft changed");
}

const data=scan(inst);
const wanted=new Set(data.candidates.keys());

// 古い機体・消えたパーツを解除
for(const model of [...active.keys()]){
if(!wanted.has(model)){
removeModel(model);
}
}

// 新規モデルを適用
let count=0,skipped=0;
for(const [model,names] of data.candidates){
if(applyModel(model,names))count++;
else skipped++;
}

// IBL設定を維持
for(const rec of active.values()){
try{
if(rec.ibl){
rec.ibl.imageBasedLightingFactor=
new C.Cartesian2(rec.old?.x??1,S.ibl);
}
}catch(e){}
}

if(count!==lastCount||data.wheels!==lastWheels){
console.log("[Aircraft Reflection]",{
aircraft:inst.aircraftRecord?.name||inst.id,
appliedModels:count,
excludedWheels:data.wheels,
waitingModels:data.pending,
skippedModels:skipped,
settings:S
});
lastCount=count;
lastWheels=data.wheels;
}
}

function stop(){
if(timer!==null)clearInterval(timer);
timer=null;
clearAll();
current=null;
if(window.__aircraftAllFinish===api){
delete window.__aircraftAllFinish;
}
console.log("[Aircraft Reflection] Completely restored");
}

const api={
refresh:sync,
stop,
settings:S,
get activeModels(){return active.size}
};

window.__aircraftAllFinish=api;

sync();
timer=setInterval(sync,750);

console.log("[Aircraft Reflection] Automatic aircraft tracking enabled");
})();

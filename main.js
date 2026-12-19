
(()=>{
"use strict";
for(const k of ["__aircraftAllFinish","__reflectionFinish","__fuselageFinish"]){
try{window[k]?.stop?.()}catch(e){}
}
const C=window.Cesium,G=window.geofs;
if(!C||!G?.aircraft?.instance)throw Error("GeoFS aircraft not ready");
const S={rough:.015,spec:.05,ibl:1.5,fresnel:6,edge:6,sun:5.25,width:.415,cap:.69,bright:.5};
const active=new Map();
let current=null,partsRef=null,timer=null,lastDay=-1;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smooth=(a,b,x)=>{x=clamp((x-a)/(b-a),0,1);return x*x*(3-2*x)};
function elevation(){
const e=Number(G.fx?.sunDotNormal);
if(Number.isFinite(e)&&e>=-1&&e<=1)return e;
try{
const sun=C.Cartesian3.normalize(G.api.viewer.scene.sun._boundingVolume.center,new C.Cartesian3());
const up=C.Cartesian3.normalize(G.camera.cam.position,new C.Cartesian3());
return C.Cartesian3.dot(up,sun);
}catch(e){
return G.isNight?-.5:.8;
}
}
function getDay(){return smooth(.05,.72,Math.max(0,elevation()))}
let day=getDay();
function makeShader(){
return new C.CustomShader({
mode:C.CustomShaderMode.MODIFY_MATERIAL,
lightingModel:C.LightingModel.PBR,
uniforms:{
u_rf_day:{type:C.UniformType.FLOAT,value:day}
},
fragmentShaderText:`
void fragmentMain(FragmentInput fsInput,inout czm_modelMaterial material){
float d=clamp(u_rf_day,0.0,1.0);
vec3 N=normalize(material.normalEC);
vec3 V=normalize(-v_positionEC);
vec3 L=normalize(czm_lightDirectionEC);
float NV=clamp(abs(dot(N,V)),0.0,1.0);
float NL=max(dot(N,L),0.0);
float fresnel=pow(1.0-NV,5.0);
float grazing=pow(1.0-NV,2.0);
vec3 R=reflect(-L,N);
float alignment=max(dot(R,V),0.0);
float width=mix(.415,.24,d);
float exponent=mix(96.0,4.0,clamp((width-.03)/.47,0.0,1.0));
float highlight=pow(alignment,exponent);
float illumination=smoothstep(.015,.35,NL);
float sunHighlight=highlight*illumination;
float sideHighlight=grazing*smoothstep(.03,.7,NL);
float scale=mix(1.0,.38,d);
float sunScale=mix(1.0,.72,d);
float boost=1.0+fresnel*6.0*scale+sideHighlight*6.0*scale+sunHighlight*5.25*sunScale;
vec3 baseSpecular=mix(material.specular,vec3(1.0),.05);
float cap=mix(.69,.55,d);
material.specular=min(baseSpecular*boost,vec3(cap));
material.roughness=mix(.015,.05,d);
material.diffuse=max(material.diffuse*.5,vec3(0.0));
}
`
});
}
function scan(inst){
const candidates=new Map(),wheelModels=new Set(),wheelRefs=new Set(),wheelNames=new Set();
const wheels=Array.isArray(inst.wheels)?inst.wheels:Object.values(inst.wheels||{});
for(const w of wheels){
if(typeof w==="string")wheelNames.add(w.toLowerCase());
if(w&&typeof w==="object"){
wheelRefs.add(w);
const m=w["3dmodel"]?._model||w._model;
if(m)wheelModels.add(m);
}
}
let excluded=0,pending=0;
for(const [name,p] of Object.entries(inst.parts||{})){
if(!p||typeof p!=="object")continue;
const model=p["3dmodel"]?._model||null;
const isWheel=String(p.type||"").toLowerCase()==="wheel"||wheelRefs.has(p)||wheelNames.has(name.toLowerCase());
if(isWheel){
excluded++;
if(model)wheelModels.add(model);
continue;
}
if(p["3dmodel"]&&!model)pending++;
if(!model)continue;
if(!candidates.has(model))candidates.set(model,[]);
candidates.get(model).push(name);
}
for(const m of wheelModels)candidates.delete(m);
return{candidates,excluded,pending};
}
function removeModel(m){
const r=active.get(m);
if(!r)return;
try{if(m.customShader===r.shader)m.customShader=undefined}catch(e){}
try{if(r.ibl&&r.old)r.ibl.imageBasedLightingFactor=r.old}catch(e){}
try{r.shader.destroy()}catch(e){}
active.delete(m);
}
function clear(){
for(const m of [...active.keys()])removeModel(m);
}
function updateDay(force=false){
const n=getDay();
if(!force&&Math.abs(n-day)<.003)return;
day=n;
for(const r of active.values()){
try{r.shader.setUniform("u_rf_day",day)}catch(e){}
try{
if(r.ibl)r.ibl.imageBasedLightingFactor=new C.Cartesian2(r.old?.x??1,S.ibl-.5*day);
}catch(e){}
}
if(Math.abs(day-lastDay)>.025){
console.log("[Reflection] Day factor",+day.toFixed(3));
lastDay=day;
}
}
function apply(m,names){
if(active.has(m))return true;
if(m.customShader)return false;
let shader;
try{
shader=makeShader();
const ibl=m.imageBasedLighting;
const f=ibl?.imageBasedLightingFactor;
const old=ibl?new C.Cartesian2(f?.x??1,f?.y??1):null;
if(ibl)ibl.imageBasedLightingFactor=new C.Cartesian2(old.x,S.ibl-.5*day);
m.customShader=shader;
active.set(m,{shader,ibl,old,names});
return true;
}catch(e){
try{shader?.destroy()}catch(_){}
console.error("[Reflection] Apply failed",names,e);
return false;
}
}
function sync(){
const inst=G.aircraft?.instance;
if(!inst)return;
if(inst!==current||inst.parts!==partsRef){
clear();
current=inst;
partsRef=inst.parts;
console.log("[Reflection] Aircraft changed");
}
updateDay();
const data=scan(inst);
const wanted=new Set(data.candidates.keys());
for(const m of [...active.keys()])if(!wanted.has(m))removeModel(m);
let count=0,skipped=0;
for(const [m,names] of data.candidates){
if(apply(m,names))count++;
else skipped++;
}
if(sync.last!==count+":"+data.excluded+":"+data.pending){
sync.last=count+":"+data.excluded+":"+data.pending;
console.log("[Reflection]",{applied:count,wheelsExcluded:data.excluded,waiting:data.pending,skipped});
}
}
function stop(){
if(timer!==null)clearInterval(timer);
timer=null;
clear();
current=null;
if(window.__aircraftAllFinish===api)delete window.__aircraftAllFinish;
if(window.__reflectionFinish===api)delete window.__reflectionFinish;
console.log("[Reflection] Stopped");
}
const api={refresh:sync,stop,settings:S,get dayFactor(){return day},get activeModels(){return active.size}};
window.__aircraftAllFinish=api;
window.__reflectionFinish=api;
sync();
timer=setInterval(sync,750);
console.log("[Reflection] Adaptive day/night enabled");
})();

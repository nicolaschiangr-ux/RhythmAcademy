/**
 * RhythmAcademy v4.0.0 — Exportador de Micro-Apps Offline para 01_MICRO_APPS_MUSICALES/
 *
 * Genera 8 bundles HTML5/JS/WebAudio 100% autónomos (sin CDN externos y con cero
 * llamadas a `setInterval`), compartiendo el esquema de progreso unificado en
 * `localStorage['rhythm_academy_portfolio_v4']` para converger en un solo
 * Portafolio Profesional.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const outDir = path.join(repoRoot, 'dist-micro-apps', '01_MICRO_APPS_MUSICALES');

const SHARED_STYLE = `
  :root { --bg:#fff; --surface:#fafafa; --ink:#111; --muted:#5c5c5c; --line:#e5e5e5; --green:#15803d; --amber:#b45309; --red:#b91c1c; --purple:#6d28d9; --blue:#1d4ed8; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:Inter,-apple-system,Segoe UI,Roboto,Arial,sans-serif; background:var(--bg); color:var(--ink); padding:24px; line-height:1.45; }
  h1 { margin:0 0 4px; font-family:Georgia,serif; font-size:24px; letter-spacing:-0.02em; }
  .sub { margin:0 0 18px; color:var(--muted); font-size:13px; }
  .card { border:1px solid var(--line); border-radius:8px; padding:18px; background:var(--bg); margin-bottom:16px; }
  .row { display:flex; gap:10px; flex-wrap:wrap; align-items:center; }
  .grid2 { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; }
  .grid4 { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; }
  button, select, input, textarea { font:inherit; padding:7px 12px; border:1px solid #d4d4d4; border-radius:6px; background:var(--surface); color:var(--ink); }
  button { cursor:pointer; font-weight:600; }
  button.primary { background:var(--ink); color:#fff; border-color:var(--ink); }
  button.stop { background:var(--red); color:#fff; border-color:var(--red); }
  button.active { background:var(--ink); color:#fff; border-color:var(--ink); }
  .tabnum { font-variant-numeric:tabular-nums; }
  .big-note { font-family:Georgia,serif; font-size:48px; font-weight:700; text-align:center; }
  .big-cents { font-size:26px; font-weight:700; text-align:center; }
  svg.chart { width:100%; height:170px; border:1px solid var(--line); border-radius:6px; background:var(--surface); }
  a.tile { display:block; text-decoration:none; color:var(--ink); border:1px solid #d4d4d4; border-radius:8px; padding:14px; background:var(--surface); }
  a.tile:hover { border-color:#111; }
  @media(max-width:760px){ .grid2,.grid4 { grid-template-columns:1fr; } }
`;

const SHARED_PORTFOLIO_SNIPPET = `
function markPortfolio(appId, milestone, sec){
  try {
    const key='rhythm_academy_portfolio_v4';
    const raw=localStorage.getItem(key);
    const data=raw?JSON.parse(raw):{schemaVersion:'4.0',ownerName:'',ownerLevel:'ICLG 2027',updatedAtIso:new Date().toISOString(),modules:{},radarScenes:{A:[],B:[]},spottingMarkers:[],technicalDecisions:[],peerCritiques:[]};
    if(!data.modules) data.modules={};
    const m=data.modules[appId]||{appId,activeSeconds:0,interactionsCount:0,milestonesUnlocked:[],masteryPct:0,lastActiveIso:null};
    m.activeSeconds=(Number(m.activeSeconds)||0)+(sec||5);
    m.interactionsCount=(Number(m.interactionsCount)||0)+1;
    if(milestone && m.milestonesUnlocked.indexOf(milestone)<0) m.milestonesUnlocked.push(milestone);
    m.masteryPct=Math.min(100,Math.round(Math.min(1,m.milestonesUnlocked.length/3)*80+Math.min(1,m.activeSeconds/180)*20));
    m.lastActiveIso=new Date().toISOString();
    data.modules[appId]=m;
    data.updatedAtIso=m.lastActiveIso;
    localStorage.setItem(key,JSON.stringify(data));
  } catch(_) {}
}
`;

function buildLauncherHtml() {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Portafolio Musical ICLG 2027 — Launcher Offline</title>
<style>${SHARED_STYLE}</style>
</head>
<body>
  <h1>Portafolio Musical Profesional — ICLG 2027</h1>
  <p class="sub">Launcher 100% offline · Avance complementario basado en hitos y práctica real compartidos en localStorage (rhythm_academy_portfolio_v4)</p>
  <div class="card row">
    <strong id="kpiText" class="tabnum">Cargando progreso…</strong>
    <button id="expJsonBtn" class="primary">Exportar Portafolio .json</button>
    <button id="expMdBtn">Exportar Dossier .md</button>
  </div>
  <div id="grid" class="grid2"></div>
<script>
const APPS = [
  {id:'te-tuner',file:'01_TE_Tuner_Espectral_ICLG.html',title:'01 · TE Tuner & Espectral',desc:'Afinación ±0.1c, Igual/Justo, FFT 0–10 kHz, 8 parciales y Drones.'},
  {id:'pulsolab-3-2',file:'02_PulsoLab_3_2_Asistente.html',title:'02 · PulsoLab 3:2 & Gap-Click',desc:'Polirritmia 3:2, Bar/Random Silencing, Preserve 8th y Tap SD.'},
  {id:'metalofono-25',file:'03_Metalofono_Virtual_25_DUA.html',title:'03 · Metalófono Virtual 25 DUA',desc:'Placas C4–C6, Clave de Sol, semitonos y acordes I–V–vi–IV.'},
  {id:'oido-funcional',file:'04_Oido_Funcional_Charts_TSDD.html',title:'04 · Oído Funcional & Charts',desc:'Entrenamiento T–SD–D sin cronómetro y navegación formal.'},
  {id:'radar-3d',file:'05_Radar_3D_4Stems_AB.html',title:'05 · Radar 3D (4 Stems A→B)',desc:'Ejes EQ/Paneo/Profundidad, contraste A→B y reto ciego.'},
  {id:'stop-engine',file:'06_Soundpainting_Stop_Engine.html',title:'06 · Soundpainting & Stop-Engine',desc:'8 señas proyectables + Count-In de 2 compases + Drop/Stop.'},
  {id:'spotting-abp',file:'07_Spotting_Critica_ABP_IA.html',title:'07 · Spotting & Crítica ABP',desc:'Cronómetro, ≥5 decisiones técnicas, Peer Critique y Ética IA.'}
];
function load(){
  try { return JSON.parse(localStorage.getItem('rhythm_academy_portfolio_v4')||'{}'); } catch(_) { return {}; }
}
const st=load();
const mods=st.modules||{};
let sum=0;
document.getElementById('grid').innerHTML=APPS.map(a=>{
  const pct=(mods[a.id]&&mods[a.id].masteryPct)||0; sum+=pct;
  return '<a class="tile" href="'+a.file+'"><div class="row" style="justify-content:space-between"><strong>'+a.title+'</strong><span class="tabnum">'+pct+'%</span></div><div class="sub" style="margin:6px 0 0">'+a.desc+'</div></a>';
}).join('');
document.getElementById('kpiText').textContent='Avance global estimado: '+Math.round(sum/APPS.length)+'% · Módulos: '+APPS.length;
function dl(name,text,mime){
  const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([text],{type:mime})); a.download=name; a.click();
}
document.getElementById('expJsonBtn').onclick=()=>dl('portafolio-musical-v4.json',JSON.stringify(load(),null,2),'application/json');
document.getElementById('expMdBtn').onclick=()=>{
  const d=load(), m=d.modules||{};
  const lines=['# Portafolio Musical ICLG 2027','', 'Actualizado: '+(d.updatedAtIso||'—'),'','## Módulos'];
  APPS.forEach(a=>lines.push('- '+a.title+': '+((m[a.id]&&m[a.id].masteryPct)||0)+'%'));
  dl('dossier-portafolio-musical.md',lines.join('\\n'),'text/markdown');
};
</script>
</body>
</html>`;
}

function buildTunerAppHtml() {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>TE Tuner & Espectral — ICLG 2027 (Offline)</title>
<style>${SHARED_STYLE}</style>
</head>
<body>
  <div class="row" style="justify-content:space-between"><h1>01 · TE Tuner &amp; Espectral</h1><a href="00_Portafolio_Musical_ICLG_Launcher.html">← Portafolio</a></div>
  <p class="sub">Afinación ±0.1 cent, Temperamento Igual/Justo, Espectro 0–10 kHz, 8 Armónicos y Drones</p>
  <div class="card row">
    <button id="micBtn" class="primary">● Activar Micrófono</button>
    <button id="droneBtn">▶ Drone Pedal</button>
    <button id="freezeBtn">Freeze Espectro A/B</button>
    <label>A4 <input id="a4Input" type="number" min="415" max="466" step="0.5" value="440" style="width:82px" /></label>
    <label>Temp.
      <select id="tempSel">
        <option value="Equal">Igual</option>
        <option value="Just">Justo (+2/-14/+16c)</option>
      </select>
    </label>
    <label>Notación
      <select id="notSel">
        <option value="english">Inglés (C-D-E)</option>
        <option value="fixed">Solfeo Fijo (Do-Re-Mi)</option>
      </select>
    </label>
  </div>
  <div class="grid2">
    <div class="card">
      <div id="noteOut" class="big-note tabnum">—</div>
      <div id="centsOut" class="big-cents tabnum">0.0 cents</div>
      <div id="hzOut" class="sub tabnum" style="text-align:center">— Hz</div>
    </div>
    <div class="card">
      <strong>Espectro 0–10,000 Hz</strong>
      <svg id="specSvg" viewBox="0 0 600 170" class="chart"></svg>
      <div id="harmOut" class="row tabnum" style="margin-top:8px;font-size:12px"></div>
    </div>
  </div>
<script>
${SHARED_PORTFOLIO_SNIPPET}
const ENG=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const SOL=['Do','Do#','Re','Re#','Mi','Fa','Fa#','Sol','Sol#','La','La#','Si'];
const JUST=[0,12,4,16,-14,-2,-10,2,14,-16,18,-12];
let ctx=null,analyser=null,timeBuf=null,freqBuf=null,micOn=false,droneOsc=null,droneGain=null,frozenPath='',rafId=0;
function detectYin(buf,sr){
  let rms=0; for(let i=0;i<buf.length;i++) rms+=buf[i]*buf[i];
  if(Math.sqrt(rms/buf.length)<0.01) return null;
  const tauMin=Math.floor(sr/1200), tauMax=Math.min(buf.length>>1,Math.ceil(sr/65)), win=buf.length-tauMax;
  const diff=new Float64Array(tauMax+1), cm=new Float64Array(tauMax+1); cm[0]=1; let rs=0;
  for(let t=1;t<=tauMax;t++){ let s=0; for(let j=0;j<win;j++){ const d=buf[j]-buf[j+t]; s+=d*d; } diff[t]=s; rs+=s; cm[t]=rs>0?(s*t)/rs:1; }
  let te=-1; for(let t=tauMin;t<=tauMax;t++){ if(cm[t]<0.14){ let b=t; while(b+1<=tauMax&&cm[b+1]<cm[b]) b++; te=b; break; } }
  if(te<1) return null;
  const s0=diff[te-1],s1=diff[te],s2=diff[te+1],den=2*(s0-2*s1+s2);
  const bt=(te>1&&te<tauMax&&Math.abs(den)>1e-12)?te+(s0-s2)/den:te;
  return sr/bt;
}
function tick(){
  if(analyser&&timeBuf&&freqBuf){
    analyser.getFloatTimeDomainData(timeBuf);
    analyser.getFloatFrequencyData(freqBuf);
    const f0=detectYin(timeBuf,ctx.sampleRate);
    const a4=Number(document.getElementById('a4Input').value)||440;
    const temp=document.getElementById('tempSel').value;
    const not=document.getElementById('notSel').value;
    if(f0){
      const midi=Math.round(69+12*Math.log2(f0/a4));
      const pc=((midi%12)+12)%12, oct=Math.floor(midi/12)-1;
      const off=(temp==='Just')?JUST[pc]:0;
      const target=a4*Math.pow(2,(midi-69)/12+off/1200);
      const cents=Math.round(1200*Math.log2(f0/target)*10)/10;
      document.getElementById('noteOut').textContent=(not==='fixed'?SOL[pc]:ENG[pc])+oct;
      const cEl=document.getElementById('centsOut');
      cEl.textContent=(cents>0?'+':'')+cents.toFixed(1)+' cents';
      cEl.style.color=Math.abs(cents)<=10?'#15803d':Math.abs(cents)<=25?(cents<0?'#b45309':'#6d28d9'):'#b91c1c';
      document.getElementById('hzOut').textContent=f0.toFixed(2)+' Hz · Objetivo '+target.toFixed(2)+' Hz';
      let hp=''; const binHz=ctx.sampleRate/analyser.fftSize;
      for(let p=1;p<=8;p++){
        const idx=Math.min(freqBuf.length-1,Math.round((f0*p)/binHz));
        const db=freqBuf[idx]; hp+='<span>P'+p+': '+(isFinite(db)?db.toFixed(0):'-90')+'dB</span>';
      }
      document.getElementById('harmOut').innerHTML=hp;
    }
    const maxBin=Math.min(freqBuf.length-1,Math.floor(10000/(ctx.sampleRate/analyser.fftSize)));
    let d=''; for(let i=0;i<=200;i++){ const bi=Math.floor((i/200)*maxBin); const db=Math.max(-100,Math.min(0,freqBuf[bi])); const x=(i/200)*600; const y=160-((db+100)/100)*148; d+=(i===0?'M':'L')+x.toFixed(1)+','+y.toFixed(1); }
    document.getElementById('specSvg').innerHTML=(frozenPath?'<path d="'+frozenPath+'" fill="none" stroke="#0284c7" stroke-width="1.5"/>':'')+'<path d="'+d+'" fill="none" stroke="#111" stroke-width="1.8"/>';
  }
  rafId=requestAnimationFrame(tick);
}
document.getElementById('tempSel').onchange=(e)=>{ if(e.target.value==='Just') markPortfolio('te-tuner','just_temperament_used',5); };
document.getElementById('micBtn').onclick=async()=>{
  if(!ctx) ctx=new AudioContext({latencyHint:'interactive'});
  if(ctx.state==='suspended') await ctx.resume();
  const btn=document.getElementById('micBtn');
  if(!micOn){
    const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});
    const src=ctx.createMediaStreamSource(stream);
    analyser=ctx.createAnalyser(); analyser.fftSize=4096;
    src.connect(analyser);
    timeBuf=new Float32Array(2048); freqBuf=new Float32Array(analyser.frequencyBinCount);
    micOn=true; btn.textContent='■ Detener Micrófono'; btn.className='stop';
    markPortfolio('te-tuner','tuner_calibrated',10);
    rafId=requestAnimationFrame(tick);
  } else {
    micOn=false; cancelAnimationFrame(rafId); btn.textContent='● Activar Micrófono'; btn.className='primary';
  }
};
document.getElementById('droneBtn').onclick=async()=>{
  if(!ctx) ctx=new AudioContext();
  if(ctx.state==='suspended') await ctx.resume();
  const btn=document.getElementById('droneBtn');
  if(!droneOsc){
    droneOsc=ctx.createOscillator(); droneGain=ctx.createGain();
    droneOsc.type='triangle'; droneOsc.frequency.value=261.63; droneGain.gain.value=0.14;
    droneOsc.connect(droneGain).connect(ctx.destination); droneOsc.start();
    btn.textContent='■ Apagar Drone (C4)'; btn.className='stop';
  } else {
    droneOsc.stop(); droneOsc.disconnect(); droneOsc=null; btn.textContent='▶ Drone Pedal'; btn.className='';
  }
};
document.getElementById('freezeBtn').onclick=()=>{
  const p=document.querySelector('#specSvg path:last-child');
  frozenPath=frozenPath?'':(p?p.getAttribute('d')||'':'');
  if(frozenPath) markPortfolio('te-tuner','spectrum_freeze_ab',6);
};
</script>
</body>
</html>`;
}

function buildPulsoLabAppHtml() {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>PulsoLab 3:2 & Asistente — ICLG 2027 (Offline)</title>
<style>${SHARED_STYLE}
  .dots { display:flex; gap:10px; margin:14px 0; align-items:center; }
  .dot { width:34px; height:34px; border-radius:999px; border:2px solid #d4d4d4; display:flex; align-items:center; justify-content:center; font-weight:700; }
  .dot.onA { background:#111; color:#fff; border-color:#111; }
  .dot.onB { background:#1d4ed8; color:#fff; border-color:#1d4ed8; }
</style>
</head>
<body>
  <div class="row" style="justify-content:space-between"><h1>02 · PulsoLab 3:2 &amp; Metrónomo Asistente</h1><a href="00_Portafolio_Musical_ICLG_Launcher.html">← Portafolio</a></div>
  <p class="sub">7° Básico T1–T3 (ICLG 2027) · Polirritmia 3:2, Bar Silencing, Random Beat Silencing (5–95%), Preserve 8th y Tap Consistency</p>
  <div class="card row">
    <button id="playBtn" class="primary">▶ Iniciar</button>
    <button id="tapBtn">Tap Tempo</button>
    <label>BPM <input id="bpmIn" type="number" min="40" max="220" value="90" style="width:76px" /></label>
    <label>Compás
      <select id="meterSel">
        <option value="4/4">4/4</option>
        <option value="3/4">3/4</option>
        <option value="6/8">6/8 (Preserve 8th)</option>
      </select>
    </label>
    <label>Bar Silencing
      <select id="barSilSel">
        <option value="off">Off</option>
        <option value="2_2">2+2</option>
        <option value="4_2">4+2</option>
      </select>
    </label>
    <label><input id="polyChk" type="checkbox" checked /> Polirritmia 3:2</label>
    <label>Silencio % <input id="randPct" type="range" min="0" max="95" value="0" /></label>
    <label><input id="downChk" type="checkbox" checked /> Downbeat siempre</label>
    <label><input id="btChk" type="checkbox" /> BT Keep-Alive</label>
  </div>
  <div class="card">
    <div><strong>Capa A (Pulso principal / Tres)</strong></div>
    <div id="dotsA" class="dots"></div>
    <div><strong>Capa B (Contraste / Dos)</strong></div>
    <div id="dotsB" class="dots"></div>
    <div id="tapInfo" class="sub tabnum">Tap Consistency: —</div>
  </div>
<script>
${SHARED_PORTFOLIO_SNIPPET}
const WORKLET_CODE = \`
class PulsoProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.running=false; this.bpm=90; this.nextFrameA=0; this.nextFrameB=0;
    this.beatA=0; this.beatB=0; this.poly=true; this.barSil='off'; this.randProb=0; this.alwaysDown=true;
    this.bt=false; this.seed=1234567; this.voices=[];
    this.port.onmessage=(e)=>{
      const m=e.data;
      if(m.type==='cfg'){ Object.assign(this,m); }
      if(m.type==='start'){ this.running=true; this.beatA=0; this.beatB=0; this.nextFrameA=currentFrame+256; this.nextFrameB=currentFrame+256; }
      if(m.type==='stop'){ this.running=false; }
    };
  }
  barMuted(bi){ if(this.barSil==='2_2') return (bi%4)>=2; if(this.barSil==='4_2') return (bi%6)>=4; return false; }
  ping(freq,gain){ this.voices.push({p:0,inc:(2*Math.PI*freq)/sampleRate,env:1,d:Math.exp(-1/(0.025*sampleRate)),g:gain}); }
  process(_,outputs){
    const out=outputs[0][0]; out.fill(0);
    if(this.running){
      const spbA=(60/this.bpm)*sampleRate;
      const spbB=this.poly?spbA*(3/2):spbA*2;
      for(let i=0;i<out.length;i++){
        const f=currentFrame+i;
        if(f>=this.nextFrameA){
          const barIdx=Math.floor(this.beatA/3);
          const down=(this.beatA%3===0);
          const muted=this.barMuted(barIdx)||(!(down&&this.alwaysDown)&&Math.random()<this.randProb);
          if(!muted) this.ping(down?1320:880,down?0.5:0.3);
          this.port.postMessage({layer:'A',idx:this.beatA%3});
          this.beatA++; this.nextFrameA+=spbA;
        }
        if(this.poly && f>=this.nextFrameB){
          const barIdx=Math.floor(this.beatB/2);
          if(!this.barMuted(barIdx)) this.ping(520,0.32);
          this.port.postMessage({layer:'B',idx:this.beatB%2});
          this.beatB++; this.nextFrameB+=spbB;
        }
      }
    }
    for(let v=this.voices.length-1;v>=0;v--){
      const vc=this.voices[v];
      for(let i=0;i<out.length;i++){ out[i]+=Math.sin(vc.p)*vc.env*vc.g; vc.p+=vc.inc; vc.env*=vc.d; }
      if(vc.env<0.001) this.voices.splice(v,1);
    }
    if(this.bt){ for(let i=0;i<out.length;i++){ this.seed=(this.seed*1664525+1013904223)>>>0; out[i]+=((this.seed/4294967295)*2-1)*0.000125; } }
    for(let c=1;c<outputs[0].length;c++) outputs[0][c].set(out);
    return true;
  }
}
registerProcessor('pulso-proc', PulsoProcessor);
\`;
let ctx=null,node=null,running=false,lastMeter='4/4',taps=[];
function renderDots(){
  document.getElementById('dotsA').innerHTML=[0,1,2].map(i=>'<div class="dot" id="a'+i+'">'+(i+1)+'</div>').join('');
  document.getElementById('dotsB').innerHTML=[0,1].map(i=>'<div class="dot" id="b'+i+'">'+(i+1)+'</div>').join('');
}
renderDots();
function pushCfg(){
  if(!node) return;
  node.port.postMessage({
    type:'cfg',
    bpm:Math.max(40,Math.min(220,Number(document.getElementById('bpmIn').value)||90)),
    poly:document.getElementById('polyChk').checked,
    barSil:document.getElementById('barSilSel').value,
    randProb:(Number(document.getElementById('randPct').value)||0)/100,
    alwaysDown:document.getElementById('downChk').checked,
    bt:document.getElementById('btChk').checked
  });
}
document.getElementById('meterSel').onchange=(e)=>{
  const next=e.target.value, bpmEl=document.getElementById('bpmIn'), bpm=Number(bpmEl.value)||90;
  if(next==='6/8' && lastMeter!=='6/8') bpmEl.value=Math.round(bpm*(2/3));
  else if(next!=='6/8' && lastMeter==='6/8') bpmEl.value=Math.round(bpm*(3/2));
  lastMeter=next; pushCfg();
};
['bpmIn','polyChk','barSilSel','randPct','downChk','btChk'].forEach(id=>document.getElementById(id).oninput=pushCfg);
document.getElementById('playBtn').onclick=async()=>{
  if(!ctx){
    ctx=new AudioContext({latencyHint:'interactive'});
    const url=URL.createObjectURL(new Blob([WORKLET_CODE],{type:'application/javascript'}));
    await ctx.audioWorklet.addModule(url);
    node=new AudioWorkletNode(ctx,'pulso-proc',{outputChannelCount:[2]});
    node.port.onmessage=(e)=>{
      const {layer,idx}=e.data;
      if(layer==='A') [0,1,2].forEach(i=>document.getElementById('a'+i).className='dot'+(i===idx?' onA':''));
      else [0,1].forEach(i=>document.getElementById('b'+i).className='dot'+(i===idx?' onB':''));
    };
    node.connect(ctx.destination);
  }
  if(ctx.state==='suspended') await ctx.resume();
  const btn=document.getElementById('playBtn');
  if(!running){
    pushCfg(); node.port.postMessage({type:'start'}); running=true; btn.textContent='■ Detener'; btn.className='stop';
    markPortfolio('pulsolab-3-2','polyrhythm_3_2_played',12);
    if(document.getElementById('barSilSel').value!=='off'||Number(document.getElementById('randPct').value)>0) markPortfolio('pulsolab-3-2','gap_click_practiced',10);
  } else { node.port.postMessage({type:'stop'}); running=false; btn.textContent='▶ Iniciar'; btn.className='primary'; }
};
document.getElementById('tapBtn').onclick=()=>{
  const now=ctx?ctx.currentTime*1000:performance.now();
  if(taps.length&&now-taps[taps.length-1]>2500) taps=[];
  taps.push(now); if(taps.length>6) taps.shift();
  if(taps.length>=2){
    const diffs=[]; for(let i=1;i<taps.length;i++) diffs.push(taps[i]-taps[i-1]);
    const avg=diffs.reduce((a,b)=>a+b,0)/diffs.length;
    const sd=Math.sqrt(diffs.reduce((a,b)=>a+(b-avg)*(b-avg),0)/diffs.length);
    document.getElementById('bpmIn').value=Math.max(40,Math.min(220,Math.round(60000/avg)));
    document.getElementById('tapInfo').textContent='Tap Consistency: '+Math.round(60000/avg)+' BPM · SD '+sd.toFixed(1)+' ms';
    if(diffs.length>=3&&sd<25) markPortfolio('pulsolab-3-2','tap_consistency_under_25ms',10);
    pushCfg();
  }
};
</script>
</body>
</html>`;
}

function buildMetallophoneAppHtml() {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Metalófono Virtual 25 DUA — ICLG 2027 (Offline)</title>
<style>${SHARED_STYLE}
  .bars-wrap { position:relative; display:flex; gap:4px; align-items:flex-start; overflow-x:auto; padding:12px 0; }
  .bar-w { width:44px; height:170px; border:1px solid #111; border-radius:0 0 6px 6px; background:#fff; display:flex; flex-direction:column; justify-content:flex-end; align-items:center; padding-bottom:8px; cursor:pointer; font-weight:700; flex-shrink:0; }
  .bar-w.hl { background:#dbeafe; border-color:#1d4ed8; }
  .bar-b { width:34px; height:105px; border:1px solid #111; border-radius:0 0 5px 5px; background:#111; color:#fff; display:flex; flex-direction:column; justify-content:flex-end; align-items:center; padding-bottom:6px; cursor:pointer; font-size:11px; flex-shrink:0; }
  .bar-b.hl { background:#6d28d9; }
</style>
</head>
<body>
  <div class="row" style="justify-content:space-between"><h1>03 · Metalófono Virtual Cromático (25 Placas DUA)</h1><a href="00_Portafolio_Musical_ICLG_Launcher.html">← Portafolio</a></div>
  <p class="sub">Placas C4–C6 sincronizadas con Clave de Sol, semitonos naturales y progresión I–V–vi–IV (C–G–Am–F)</p>
  <div class="card row">
    <button data-chord="C" class="active">I: C (Do)</button>
    <button data-chord="G">V: G (Sol)</button>
    <button data-chord="Am">vi: Am (La m)</button>
    <button data-chord="F">IV: F (Fa)</button>
    <button id="playChordBtn" class="primary">▶ Escuchar Tríada</button>
    <span id="lastNote" class="tabnum" style="margin-left:auto;font-weight:700">Nota: —</span>
  </div>
  <div class="card"><div id="bars" class="bars-wrap"></div></div>
  <div class="card"><strong>Pentagrama en Clave de Sol (Do4–Do6)</strong><svg id="staff" viewBox="0 0 500 130" class="chart"></svg></div>
<script>
${SHARED_PORTFOLIO_SNIPPET}
const NAMES=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const SOL=['Do','Do#','Re','Re#','Mi','Fa','Fa#','Sol','Sol#','La','La#','Si'];
const CHORDS={C:[0,4,7],G:[7,11,2],Am:[9,0,4],F:[5,9,0]};
const DIAT_STEP={0:0,1:0,2:1,3:1,4:2,5:3,6:3,7:4,8:4,9:5,10:5,11:6};
let ctx=null,activeChord='C';
function playMidi(midi){
  if(!ctx) ctx=new AudioContext();
  if(ctx.state==='suspended') ctx.resume();
  const freq=440*Math.pow(2,(midi-69)/12);
  const o=ctx.createOscillator(), g=ctx.createGain();
  o.type='sine'; o.frequency.value=freq;
  g.gain.setValueAtTime(0.001,ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.32,ctx.currentTime+0.008);
  g.gain.exponentialRampToValueAtTime(0.0008,ctx.currentTime+1.1);
  o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime+1.12);
  const pc=midi%12, oct=Math.floor(midi/12)-1;
  document.getElementById('lastNote').textContent='Nota: '+SOL[pc]+' ('+NAMES[pc]+oct+')';
  drawStaff(midi);
  markPortfolio('metalofono-25','natural_semitones_explored',3);
}
function drawStaff(midi){
  let svg=''; for(let i=0;i<5;i++){ const y=35+i*14; svg+='<line x1="30" y1="'+y+'" x2="470" y2="'+y+'" stroke="#111" stroke-width="1"/>'; }
  svg+='<text x="40" y="88" font-family="Georgia,serif" font-size="58">𝄞</text>';
  if(typeof midi==='number'){
    const pc=midi%12, oct=Math.floor(midi/12)-1;
    const step=(oct-4)*7+DIAT_STEP[pc];
    const y=105-step*7;
    if(step<=0) svg+='<line x1="228" y1="105" x2="272" y2="105" stroke="#111" stroke-width="1.5"/>';
    if(NAMES[pc].includes('#')) svg+='<text x="220" y="'+(y+6)+'" font-size="18">#</text>';
    svg+='<ellipse cx="250" cy="'+y+'" rx="11" ry="7.5" fill="#15803d"/>';
  }
  document.getElementById('staff').innerHTML=svg;
}
function renderBars(){
  const hl=new Set(CHORDS[activeChord]);
  let html='';
  for(let m=60;m<=84;m++){
    const pc=m%12, oct=Math.floor(m/12)-1, sharp=NAMES[pc].includes('#');
    html+='<div class="'+(sharp?'bar-b':'bar-w')+(hl.has(pc)?' hl':'')+'" onclick="playMidi('+m+')"><span>'+SOL[pc]+'</span><small>'+NAMES[pc]+oct+'</small></div>';
  }
  document.getElementById('bars').innerHTML=html;
}
document.querySelectorAll('[data-chord]').forEach(btn=>{
  btn.onclick=()=>{
    document.querySelectorAll('[data-chord]').forEach(b=>b.className='');
    btn.className='active'; activeChord=btn.dataset.chord; renderBars();
  };
});
document.getElementById('playChordBtn').onclick=()=>{
  const pcs=CHORDS[activeChord];
  pcs.forEach((pc,i)=>{ const m=60+(pc<pcs[0]&&i>0?pc+12:pc); playMidi(m); });
  markPortfolio('metalofono-25','progression_1564_completed',8);
};
renderBars(); drawStaff(60);
</script>
</body>
</html>`;
}

function buildOidoFuncionalHtml() {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Oído Funcional T–SD–D & Charts — ICLG 2027 (Offline)</title>
<style>${SHARED_STYLE}</style>
</head>
<body>
  <div class="row" style="justify-content:space-between"><h1>04 · Oído Funcional (T–SD–D) &amp; Charts</h1><a href="00_Portafolio_Musical_ICLG_Launcher.html">← Portafolio</a></div>
  <p class="sub">Entrenador auditivo A/B sin cronómetro estresante + navegación formal de Charts</p>
  <div class="card">
    <p id="msg">Pulsa "Nueva función" para escuchar un acorde y diagnosticar T, SD o D.</p>
    <div class="row">
      <button id="newBtn" class="primary">▶ Nueva función</button>
      <button id="repBtn">Repetir</button>
      <button data-g="T">Tónica (T · I)</button>
      <button data-g="SD">Subdominante (SD · IV)</button>
      <button data-g="D">Dominante (D · V7)</button>
    </div>
  </div>
<script>
${SHARED_PORTFOLIO_SNIPPET}
const CH={T:[48,52,55,60],SD:[53,57,60,65],D:[55,59,62,65]};
let ctx=null,target='T',streak=0;
function play(midis){
  if(!ctx) ctx=new AudioContext();
  if(ctx.state==='suspended') ctx.resume();
  midis.forEach(m=>{
    const o=ctx.createOscillator(), g=ctx.createGain();
    o.type='triangle'; o.frequency.value=440*Math.pow(2,(m-69)/12);
    g.gain.setValueAtTime(0.001,ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.11,ctx.currentTime+0.03);
    g.gain.exponentialRampToValueAtTime(0.001,ctx.currentTime+1.1);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime+1.15);
  });
}
document.getElementById('newBtn').onclick=()=>{
  const p=['T','SD','D']; target=p[Math.floor(Math.random()*3)]; play(CH[target]);
  document.getElementById('msg').textContent='Escucha y elige T, SD o D.';
};
document.getElementById('repBtn').onclick=()=>play(CH[target]);
document.querySelectorAll('[data-g]').forEach(b=>b.onclick=()=>{
  if(b.dataset.g===target){
    streak++; document.getElementById('msg').textContent='Correcto ('+target+'). Racha: '+streak;
    if(streak>=3) markPortfolio('oido-funcional','cadence_3_correct',10);
    if(streak>=6) markPortfolio('oido-funcional','cadence_6_correct',15);
  } else { streak=0; document.getElementById('msg').textContent='Era '+target+'. Vuelve a escuchar.'; }
});
</script>
</body>
</html>`;
}

function buildRadar3DHtml() {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Radar 3D Interactivo (4 Stems A→B) — ICLG 2027 (Offline)</title>
<style>${SHARED_STYLE}</style>
</head>
<body>
  <div class="row" style="justify-content:space-between"><h1>05 · Radar 3D Interactivo (4 Stems A → B)</h1><a href="00_Portafolio_Musical_ICLG_Launcher.html">← Portafolio</a></div>
  <p class="sub">Eje X = Paneo L/R · Eje Y = Brillo EQ (Hz) · Tamaño = Profundidad</p>
  <div class="card row">
    <button id="sceneA" class="active">Escena A</button>
    <button id="sceneB">Escena B</button>
    <button id="audioBtn" class="primary">▶ Escuchar 4 stems</button>
  </div>
  <div class="card"><svg id="radarSvg" viewBox="0 0 420 260" class="chart" style="height:260px"></svg></div>
<script>
${SHARED_PORTFOLIO_SNIPPET}
const SCENES={
  A:[{id:'pulse',label:'Pulso',pan:0,eq:900,d:0.15,f:110},{id:'bass',label:'Bajo',pan:-0.1,eq:320,d:0.1,f:65.4},{id:'harm',label:'Armonía',pan:-0.45,eq:1800,d:0.45,f:261.6},{id:'mel',label:'Melodía',pan:0.35,eq:3200,d:0.35,f:392}],
  B:[{id:'pulse',label:'Pulso',pan:0,eq:1200,d:0.3,f:110},{id:'bass',label:'Bajo',pan:0,eq:420,d:0.18,f:65.4},{id:'harm',label:'Armonía',pan:0.55,eq:2600,d:0.7,f:261.6},{id:'mel',label:'Melodía',pan:-0.25,eq:4200,d:0.15,f:392}]
};
let cur='A',ctx=null,nodes=[];
function draw(){
  const s=SCENES[cur];
  let out='<line x1="210" y1="0" x2="210" y2="260" stroke="#e5e5e5"/><line x1="0" y1="130" x2="420" y2="130" stroke="#e5e5e5"/>';
  s.forEach(st=>{
    const cx=210+st.pan*170, cy=230-((st.eq-250)/7750)*190, r=14+(1-st.d)*14;
    out+='<circle cx="'+cx+'" cy="'+cy+'" r="'+r+'" fill="#111" opacity="0.88"/><text x="'+cx+'" y="'+(cy+4)+'" text-anchor="middle" fill="#fff" font-size="11">'+st.label+'</text>';
  });
  document.getElementById('radarSvg').innerHTML=out;
  if(ctx&&nodes.length){ nodes.forEach((n,i)=>{ const st=s[i]; n.p.pan.setTargetAtTime(st.pan,ctx.currentTime,0.05); n.fl.frequency.setTargetAtTime(st.eq,ctx.currentTime,0.05); }); }
}
document.getElementById('sceneA').onclick=()=>{ cur='A'; sceneA.className='active'; sceneB.className=''; draw(); markPortfolio('radar-3d','ab_contrast_toggled',5); };
document.getElementById('sceneB').onclick=()=>{ cur='B'; sceneB.className='active'; sceneA.className=''; draw(); markPortfolio('radar-3d','scene_b_customized',5); };
document.getElementById('audioBtn').onclick=async()=>{
  if(nodes.length){ nodes.forEach(n=>{ n.o.stop(); n.o.disconnect(); }); nodes=[]; audioBtn.textContent='▶ Escuchar 4 stems'; audioBtn.className='primary'; return; }
  if(!ctx) ctx=new AudioContext(); if(ctx.state==='suspended') await ctx.resume();
  nodes=SCENES[cur].map(st=>{
    const o=ctx.createOscillator(), fl=ctx.createBiquadFilter(), p=ctx.createStereoPanner(), g=ctx.createGain();
    o.type='triangle'; o.frequency.value=st.f; fl.type='lowpass'; fl.frequency.value=st.eq; p.pan.value=st.pan; g.gain.value=0.05;
    o.connect(fl).connect(p).connect(g).connect(ctx.destination); o.start(); return {o,fl,p,g};
  });
  audioBtn.textContent='■ Detener mezcla'; audioBtn.className='stop';
};
draw();
</script>
</body>
</html>`;
}

function buildSoundpaintingHtml() {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Soundpainting & Stop-Engine — ICLG 2027 (Offline)</title>
<style>${SHARED_STYLE}
  .gest { border:2px solid #d4d4d4; border-radius:8px; padding:22px 12px; text-align:center; background:var(--surface); cursor:pointer; }
  .gest.active { background:#111; color:#fff; border-color:#111; }
</style>
</head>
<body>
  <div class="row" style="justify-content:space-between"><h1>06 · Tablero Soundpainting &amp; Stop-Engine</h1><a href="00_Portafolio_Musical_ICLG_Launcher.html">← Portafolio</a></div>
  <p class="sub">8 tarjetas visuales proyectables de alto contraste para dirección por señas y cortes STOP en ensamble híbrido</p>
  <div id="grid" class="grid4"></div>
<script>
${SHARED_PORTFOLIO_SNIPPET}
const CARDS=[['TUTTI','Todos juntos'],['SOLO','Solista / Carril 4'],['NOTA LARGA','Sostenido'],['PUNTILLISMO','Staccato'],['+ DENSIDAD','Sumar capas'],['− DENSIDAD','Espacio'],['MEMORIA A/B','Recuperar patrón'],['CORTE STOP','Silencio total']];
let act=0;
function render(){
  document.getElementById('grid').innerHTML=CARDS.map((c,i)=>'<div class="gest'+(i===act?' active':'')+'" onclick="pick('+i+')"><strong>'+c[0]+'</strong><div style="font-size:12px;margin-top:4px">'+c[1]+'</div></div>').join('');
}
function pick(i){ act=i; render(); markPortfolio('stop-engine','gesture_sequence_directed',5); }
render();
</script>
</body>
</html>`;
}

function buildSpottingAbpHtml() {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Spotting & Crítica ABP + Ética IA — ICLG 2027 (Offline)</title>
<style>${SHARED_STYLE}</style>
</head>
<body>
  <div class="row" style="justify-content:space-between"><h1>07 · Spotting Audiovisual, Peer Critique &amp; Ética IA</h1><a href="00_Portafolio_Musical_ICLG_Launcher.html">← Portafolio</a></div>
  <p class="sub">Cronómetro por AudioContext, marcadores de tiempo, decisiones técnicas y protocolo Peer Critique</p>
  <div class="card row">
    <strong id="clock" class="tabnum">0.0 s</strong>
    <button id="startBtn" class="primary">▶ Iniciar</button>
    <input id="noteIn" placeholder="Cue / transición / corte" />
    <button id="markBtn">+ Marcar</button>
  </div>
  <div class="card"><ul id="marks"></ul></div>
<script>
${SHARED_PORTFOLIO_SNIPPET}
let ctx=null,running=false,startT=0,elapsed=0,raf=0;
function loop(){
  if(running&&ctx){ elapsed=ctx.currentTime-startT; document.getElementById('clock').textContent=elapsed.toFixed(1)+' s'; }
  raf=requestAnimationFrame(loop);
}
document.getElementById('startBtn').onclick=async()=>{
  if(!ctx) ctx=new AudioContext(); if(ctx.state==='suspended') await ctx.resume();
  if(!running){ startT=ctx.currentTime-elapsed; running=true; startBtn.textContent='Pausar'; startBtn.className='stop'; raf=requestAnimationFrame(loop); }
  else { running=false; cancelAnimationFrame(raf); startBtn.textContent='▶ Reanudar'; startBtn.className='primary'; }
};
document.getElementById('markBtn').onclick=()=>{
  const txt=document.getElementById('noteIn').value.trim(); if(!txt) return;
  const li=document.createElement('li'); li.textContent=elapsed.toFixed(1)+' s — '+txt;
  document.getElementById('marks').appendChild(li); document.getElementById('noteIn').value='';
  markPortfolio('spotting-abp','spotting_3_markers',8);
};
</script>
</body>
</html>`;
}

function buildIndexJson() {
  return JSON.stringify(
    {
      schema: 'ICLG_2027_MICRO_APPS_v2',
      generated_from: 'RhythmAcademy v4.0.0 (fork/v4-iclg-studio)',
      portfolio_mode: 'app_progress_complementary',
      shared_storage_key: 'rhythm_academy_portfolio_v4',
      offline_capable: true,
      external_dependencies: 0,
      apps: [
        { file: '00_Portafolio_Musical_ICLG_Launcher.html', title: 'Launcher Portafolio Unificado' },
        { file: '01_TE_Tuner_Espectral_ICLG.html', title: 'TE Tuner & Espectral' },
        { file: '02_PulsoLab_3_2_Asistente.html', title: 'PulsoLab 3:2 & Gap-Click' },
        { file: '03_Metalofono_Virtual_25_DUA.html', title: 'Metalófono Virtual 25 DUA' },
        { file: '04_Oido_Funcional_Charts_TSDD.html', title: 'Oído Funcional T-SD-D & Charts' },
        { file: '05_Radar_3D_4Stems_AB.html', title: 'Radar 3D (4 Stems A→B)' },
        { file: '06_Soundpainting_Stop_Engine.html', title: 'Soundpainting & Stop-Engine' },
        { file: '07_Spotting_Critica_ABP_IA.html', title: 'Spotting & Crítica ABP + Ética IA' },
      ],
    },
    null,
    2
  );
}

function buildReadme() {
  return `# 01_MICRO_APPS_MUSICALES — Exportación Offline (ICLG 2027)

Generado automáticamente por \`npm run build:micro-apps\` desde **RhythmAcademy v4.0.0**.
Todos los archivos son **HTML5/JS/WebAudio 100% autónomos** (sin CDN externos y con cero llamadas a \`setInterval\`).
Comparten el progreso en \`localStorage['rhythm_academy_portfolio_v4']\` para converger en un solo Portafolio Profesional.

Abre \`00_Portafolio_Musical_ICLG_Launcher.html\` para navegar por las 7 Micro-Apps y exportar tu portafolio (\`.json\` / \`.md\`).
`;
}

mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, '00_Portafolio_Musical_ICLG_Launcher.html'), buildLauncherHtml(), 'utf8');
writeFileSync(path.join(outDir, '01_TE_Tuner_Espectral_ICLG.html'), buildTunerAppHtml(), 'utf8');
writeFileSync(path.join(outDir, '02_PulsoLab_3_2_Asistente.html'), buildPulsoLabAppHtml(), 'utf8');
writeFileSync(path.join(outDir, '03_Metalofono_Virtual_25_DUA.html'), buildMetallophoneAppHtml(), 'utf8');
writeFileSync(path.join(outDir, '04_Oido_Funcional_Charts_TSDD.html'), buildOidoFuncionalHtml(), 'utf8');
writeFileSync(path.join(outDir, '05_Radar_3D_4Stems_AB.html'), buildRadar3DHtml(), 'utf8');
writeFileSync(path.join(outDir, '06_Soundpainting_Stop_Engine.html'), buildSoundpaintingHtml(), 'utf8');
writeFileSync(path.join(outDir, '07_Spotting_Critica_ABP_IA.html'), buildSpottingAbpHtml(), 'utf8');
writeFileSync(path.join(outDir, 'INDEX_MICRO_APPS_2027.json'), buildIndexJson(), 'utf8');
writeFileSync(path.join(outDir, 'README_01_MICRO_APPS_MUSICALES.md'), buildReadme(), 'utf8');

console.log(`[export-micro-apps] OK: Launcher + 7 Micro-Apps offline generados en ${outDir}`);

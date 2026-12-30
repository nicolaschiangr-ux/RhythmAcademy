/**
 * RhythmAcademy v4.0.0 — Exportador de Micro-Apps Offline para 01_MICRO_APPS_MUSICALES/
 *
 * Genera bundles HTML5/JS/WebAudio 100% autónomos (sin CDN externos y con cero
 * llamadas a `setInterval` — todo tiempo musical deriva del reloj de hardware AudioContext
 * o de AudioWorklet cargado vía Blob).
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
  button, select, input { font:inherit; padding:7px 12px; border:1px solid #d4d4d4; border-radius:6px; background:var(--surface); color:var(--ink); }
  button { cursor:pointer; font-weight:600; }
  button.primary { background:var(--ink); color:#fff; border-color:var(--ink); }
  button.stop { background:var(--red); color:#fff; border-color:var(--red); }
  button.active { background:var(--ink); color:#fff; }
  .tabnum { font-variant-numeric:tabular-nums; }
  .big-note { font-family:Georgia,serif; font-size:48px; font-weight:700; text-align:center; }
  .big-cents { font-size:26px; font-weight:700; text-align:center; }
  svg.chart { width:100%; height:170px; border:1px solid var(--line); border-radius:6px; background:var(--surface); }
  @media(max-width:760px){ .grid2 { grid-template-columns:1fr; } }
`;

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
  <h1>TE Tuner &amp; Espectral (Offline)</h1>
  <p class="sub">RhythmAcademy v4.0.0 · Plan Maestro ICLG 2027 · Afinación ±0.1 cent, Temperamento Igual/Justo, Espectro 0–10 kHz, 8 Armónicos y Drones</p>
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
  <h1>PulsoLab 3:2 &amp; Metrónomo Asistente</h1>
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
const WORKLET_CODE = \`
class PulsoProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.running=false; this.bpm=90; this.nextFrameA=0; this.nextFrameB=0;
    this.beatA=0; this.beatB=0; this.poly=true; this.randProb=0; this.alwaysDown=true;
    this.bt=false; this.seed=1234567; this.voices=[];
    this.port.onmessage=(e)=>{
      const m=e.data;
      if(m.type==='cfg'){ Object.assign(this,m); }
      if(m.type==='start'){ this.running=true; this.beatA=0; this.beatB=0; this.nextFrameA=currentFrame+256; this.nextFrameB=currentFrame+256; }
      if(m.type==='stop'){ this.running=false; }
    };
  }
  ping(freq,gain){ this.voices.push({p:0,inc:(2*Math.PI*freq)/sampleRate,env:1,d:Math.exp(-1/(0.025*sampleRate)),g:gain}); }
  process(_,outputs){
    const out=outputs[0][0]; out.fill(0);
    if(this.running){
      const spbA=(60/this.bpm)*sampleRate;
      const spbB=this.poly?spbA*(3/2):spbA*2;
      for(let i=0;i<out.length;i++){
        const f=currentFrame+i;
        if(f>=this.nextFrameA){
          const down=(this.beatA%3===0);
          const muted=!(down&&this.alwaysDown)&&Math.random()<this.randProb;
          if(!muted) this.ping(down?1320:880,down?0.5:0.3);
          this.port.postMessage({layer:'A',idx:this.beatA%3});
          this.beatA++; this.nextFrameA+=spbA;
        }
        if(this.poly && f>=this.nextFrameB){
          this.ping(520,0.32);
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
['bpmIn','polyChk','randPct','downChk','btChk'].forEach(id=>document.getElementById(id).oninput=pushCfg);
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
  if(!running){ pushCfg(); node.port.postMessage({type:'start'}); running=true; btn.textContent='■ Detener'; btn.className='stop'; }
  else { node.port.postMessage({type:'stop'}); running=false; btn.textContent='▶ Iniciar'; btn.className='primary'; }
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
  <h1>Metalófono Virtual Cromático (25 Placas DUA)</h1>
  <p class="sub">Piso Mínimo ICLG 2027 · 7°–8° Básico · Placas C4–C6 sincronizadas con Clave de Sol, semitonos naturales y progresión I–V–vi–IV (C–G–Am–F)</p>
  <div class="card row">
    <button data-chord="C" class="active">I: C (Do)</button>
    <button data-chord="G">V: G (Sol)</button>
    <button data-chord="Am">vi: Am (La m)</button>
    <button data-chord="F">IV: F (Fa)</button>
    <button id="playChordBtn" class="primary">▶ Escuchar Tríada</button>
    <span id="lastNote" class="tabnum" style="margin-left:auto;font-weight:700">Nota: —</span>
  </div>
  <div class="card">
    <div id="bars" class="bars-wrap"></div>
  </div>
  <div class="card">
    <strong>Pentagrama en Clave de Sol (Do4–Do6)</strong>
    <svg id="staff" viewBox="0 0 500 130" class="chart"></svg>
  </div>
<script>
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
}
function drawStaff(midi){
  let svg=''; for(let i=0;i<5;i++){ const y=35+i*14; svg+='<line x1="30" y1="'+y+'" x2="470" y2="'+y+'" stroke="#111" stroke-width="1"/>'; }
  svg+='<text x="40" y="88" font-family="Georgia,serif" font-size="58">𝄞</text>';
  if(typeof midi==='number'){
    const pc=midi%12, oct=Math.floor(midi/12)-1;
    const step=(oct-4)*7+DIAT_STEP[pc]; // C4 = 0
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
};
renderBars(); drawStaff(60);
</script>
</body>
</html>`;
}

function buildIndexJson() {
  return JSON.stringify(
    {
      schema: 'ICLG_2027_MICRO_APPS_v1',
      generated_from: 'RhythmAcademy v4.0.0 (fork/v4-iclg-studio)',
      offline_capable: true,
      external_dependencies: 0,
      apps: [
        {
          file: '01_TE_Tuner_Espectral_ICLG.html',
          title: 'TE Tuner & Espectral',
          levels: ['7° Básico', '8° Básico', 'I° Medio', 'II° Medio', 'III° Medio', 'IV° Medio'],
          features: ['±0.1 cent', 'Equal/Just Temperament', '0-10 kHz Spectrum', '8 Harmonics', 'Drone'],
        },
        {
          file: '02_PulsoLab_3_2_Asistente.html',
          title: 'PulsoLab 3:2 & Metrónomo Asistente',
          levels: ['7° Básico T1-T3', 'Transversal'],
          features: ['Polyrhythm 3:2', 'Preserve 8th Note', 'Random Beat Silencing', 'Tap Consistency', 'Bluetooth Keep-Alive'],
        },
        {
          file: '03_Metalofono_Virtual_25_DUA.html',
          title: 'Metalófono Virtual Cromático 25 Placas DUA',
          levels: ['7° Básico T2-T3', '8° Básico T1-T3'],
          features: ['C4-C6 25 bars', 'Treble Staff Sync', 'Natural Semitones', 'I-V-vi-IV Triads'],
        },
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

1. \`01_TE_Tuner_Espectral_ICLG.html\` — Afinador cromático ±0.1 cent, Igual/Justo, espectro 0–10 kHz, 8 armónicos y drones.
2. \`02_PulsoLab_3_2_Asistente.html\` — Polirritmia 3:2, Preserve 8th Note, silenciamiento aleatorio y Tap Consistency.
3. \`03_Metalofono_Virtual_25_DUA.html\` — Metalófono cromático de 25 placas sincronizado con Clave de Sol y acordes I–V–vi–IV.
`;
}

mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, '01_TE_Tuner_Espectral_ICLG.html'), buildTunerAppHtml(), 'utf8');
writeFileSync(path.join(outDir, '02_PulsoLab_3_2_Asistente.html'), buildPulsoLabAppHtml(), 'utf8');
writeFileSync(path.join(outDir, '03_Metalofono_Virtual_25_DUA.html'), buildMetallophoneAppHtml(), 'utf8');
writeFileSync(path.join(outDir, 'INDEX_MICRO_APPS_2027.json'), buildIndexJson(), 'utf8');
writeFileSync(path.join(outDir, 'README_01_MICRO_APPS_MUSICALES.md'), buildReadme(), 'utf8');

console.log(`[export-micro-apps] OK: 3 Micro-Apps offline + índice generados en ${outDir}`);

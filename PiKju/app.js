/* PíKjú – e-čakáreň (finálna revízia)
   - Pípnutie IBA pri zlepšení poradia používateľa (nie pri refreshoch/simulácii)
   - No-show pravidlo: 30s bez check-in => demócia o 1 miesto; druhý no-show => vyradenie
   - Push notifikácie na vyvolanie / demóciu / vyradenie
   - „Som tu“ (check-in) tlačidlo pre práve vyvolaného klienta
   - Login klient/operátor, mega-menu hore, mapa na konci, show-more kategórie
*/

let swReg = null;
async function initSW() {
  if ('serviceWorker' in navigator) {
    try { swReg = await navigator.serviceWorker.register('./sw.js'); } catch(e){ console.warn('SW register fail', e); }
  }
}
async function requestNotifyPermission() {
  if (!('Notification' in window)) return false;
  let p = Notification.permission;
  if (p === 'default') p = await Notification.requestPermission();
  return p === 'granted';
}
async function localNotify(title, body) {
  const ok = await requestNotifyPermission();
  if (!ok) return;
  if (swReg?.active) swReg.active.postMessage({ type:'notify', title, body });
  else if (navigator.serviceWorker?.ready) (await navigator.serviceWorker.ready).showNotification(title||'PíKjú',{ body: body||'', icon:'./icons/icon-192.png' });
  else if ('Notification' in window) new Notification(title||'PíKjú',{ body: body||'' });
}

/* ----------- Zvuk (beep) + toggle ----------- */
let audioCtx = null;
const SOUND_KEY = 'pkj_sound'; // 'on' | 'off'
function loadSound(){ return localStorage.getItem(SOUND_KEY) || 'on'; }
function saveSound(v){ localStorage.setItem(SOUND_KEY, v); }
function applySound(v){ const ico = document.getElementById('soundIcon'); if (ico) ico.textContent = (v!=='off') ? '🔔' : '🔕'; }
function playBeep(freq=880, durMs=180, vol=0.2){
  if (loadSound() === 'off') return;
  try{
    audioCtx = audioCtx || new (window.AudioContext||window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    g.gain.value = vol;
    o.connect(g); g.connect(audioCtx.destination);
    o.start();
    setTimeout(()=>{ o.stop(); }, durMs);
  }catch(e){}
}

/* ----------- Theme ----------- */
const THEME_KEY = 'pkj_theme';
function applyTheme(t){ document.documentElement.classList.toggle('light', t==='light'); $('#themeIcon').textContent = (t==='light'?'🌙':'☀️'); $('#stateTheme')?.textContent = t; }
function loadTheme(){ return localStorage.getItem(THEME_KEY) || 'dark'; }
function saveTheme(t){ localStorage.setItem(THEME_KEY, t); }

/* ----------- Auth (simulované) ----------- */
const AUTH_CLIENT = 'pkj_auth_client';
const AUTH_OPERATOR = 'pkj_auth_operator';
function isClient(){ return localStorage.getItem(AUTH_CLIENT)==='1'; }
function isOperator(){ return localStorage.getItem(AUTH_OPERATOR)==='1'; }
function setClientAuth(v){ localStorage.setItem(AUTH_CLIENT, v?'1':'0'); updateStateBadges(); }
function setOperatorAuth(v){ localStorage.setItem(AUTH_OPERATOR, v?'1':'0'); updateStateBadges(); }

/* ----------- Stav / perzistencia ----------- */
const KEY = 'pkj_state_v12';
function loadAll(){ try{ return JSON.parse(localStorage.getItem(KEY))||null }catch{ return null } }
function saveAll(S){ localStorage.setItem(KEY, JSON.stringify(S)) }

/* Pozície pre pípnutie iba pri zmene */
const POS_KEY = 'pkj_posmap_v1';
function loadPosMap(){ try { return JSON.parse(localStorage.getItem(POS_KEY)) || {}; } catch { return {}; } }
function savePosMap(m){ localStorage.setItem(POS_KEY, JSON.stringify(m)); }

/* Anti-spam 5 min */
const RATE_WINDOW_MS = 5 * 60 * 1000;
const RL_KEY = 'pkj_reservation_log_v1';
function loadRL() { try { return JSON.parse(localStorage.getItem(RL_KEY)) || []; } catch { return []; } }
function saveRL(log) { localStorage.setItem(RL_KEY, JSON.stringify(log)); }
function pruneRL() {
  const now = Date.now();
  const log = loadRL().filter(e => now - e.at <= 24*60*60*1000);
  saveRL(log);
  return log;
}
function getOrCreateDeviceId() {
  let id = localStorage.getItem('pkj_device_id');
  if (!id) { id = crypto?.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now(); localStorage.setItem('pkj_device_id', id); }
  return id;
}
async function getPublicIP(timeoutMs = 2500) {
  const ctrl = new AbortController(); const t = setTimeout(()=>ctrl.abort(), timeoutMs);
  try {
    const r = await fetch('https://api.ipify.org?format=json', { signal: ctrl.signal });
    clearTimeout(t);
    if (!r.ok) return null;
    const j = await r.json();
    return j?.ip || null;
  } catch { clearTimeout(t); return null; }
}
async function getClientIdentity() { const ip = await getPublicIP().catch(()=>null); const deviceId = getOrCreateDeviceId(); return { ip, deviceId }; }
function lastReservationTime(branchId, identity) {
  const log = pruneRL();
  let last = 0;
  for (const e of log) {
    if (e.branchId === branchId && ( (identity.ip && e.ip===identity.ip) || e.deviceId===identity.deviceId )) {
      if (e.at > last) last = e.at;
    }
  }
  return last;
}
function wasRecentlyReserved(branchId, identity, windowMs = RATE_WINDOW_MS) {
  const last = lastReservationTime(branchId, identity);
  if (!last) return false;
  return (Date.now() - last) <= windowMs;
}
function pushReservationRecord(branchId, identity) {
  const log = pruneRL();
  log.push({ branchId, ip: identity.ip || null, deviceId: identity.deviceId, at: Date.now() });
  saveRL(log);
}

/* Seed dát */
function seedState(){
  const localities = [
    ['Bratislava','Bratislavský','Bratislava I',48.1468,17.1150],
    ['Bratislava','Bratislavský','Bratislava V',48.1080,17.1040],
    ['Malacky','Bratislavský','Malacky',48.4366,17.0214],
    ['Pezinok','Bratislavský','Pezinok',48.2899,17.2666],
    ['Trnava','Trnavský','Trnava',48.3774,17.5880],
    ['Piešťany','Trnavský','Piešťany',48.5935,17.8290],
    ['Dunajská Streda','Trnavský','Dunajská Streda',47.9927,17.6126],
    ['Senica','Trnavský','Senica',48.6794,17.3660],
    ['Trenčín','Trenčiansky','Trenčín',48.8945,18.0440],
    ['Prievidza','Trenčiansky','Prievidza',48.7740,18.6240],
    ['Považská Bystrica','Trenčiansky',49.1213,18.4491],
    ['Nitra','Nitriansky','Nitra',48.3050,18.0865],
    ['Nové Zámky','Nitriansky','Nové Zámky',47.9855,18.1610],
    ['Komárno','Nitriansky','Komárno',47.7630,18.1217],
    ['Levice','Nitriansky','Levice',48.2156,18.6079],
    ['Žilina','Žilinský','Žilina',49.2231,18.7394],
    ['Martin','Žilinský','Martin',49.0634,18.9214],
    ['Liptovský Mikuláš','Žilinský',49.0858,19.6091],
    ['Ružomberok','Žilinský','Ružomberok',49.0803,19.3041],
    ['Čadca','Žilinský','Čadca',49.4376,18.7887],
    ['Banská Bystrica','Banskobystrický',48.7363,19.1462],
    ['Zvolen','Banskobystrický',48.5777,19.1257],
    ['Lučenec','Banskobystrický',48.3328,19.6670],
    ['Rimavská Sobota','Banskobystrický',48.3827,20.0225],
    ['Žiar nad Hronom','Banskobystrický',48.5888,18.8516],
    ['Prešov','Prešovský',48.9984,21.2396],
    ['Poprad','Prešovský',49.0566,20.2975],
    ['Humenné','Prešovský',48.9370,21.9070],
    ['Bardejov','Prešovský',49.2920,21.2750],
    ['Košice','Košický',48.7210,21.2570],
    ['Michalovce','Košický',48.7543,21.9195],
    ['Trebišov','Košický',48.6288,21.7195],
    ['Rožňava','Košický',48.6590,20.5373]
  ];
  const categories = ['ambulancie','atrakcie','úrady','reštaurácie','obchody'];
  const branches=[]; let id=1;
  for (const [city,region,district,lat,lng] of localities) {
    const count = 2 + Math.floor(Math.random()*3);
    for (let i=0;i<count;i++) {
      const cat = categories[Math.floor(Math.random()*categories.length)];
      const streetNo = 1 + Math.floor(Math.random()*120);
      branches.push({
        id: id++,
        region, district, city,
        name: `${city} – ${cat.slice(0,1).toUpperCase()+cat.slice(1)} ${i?(`#${i+1}`):''}`.trim(),
        category: cat,
        address: `Hlavná ${streetNo}`,
        lat: lat + (Math.random()-0.5)*0.02,
        lng: lng + (Math.random()-0.5)*0.02
      });
    }
  }
  const nextNumber={}, queue={}, current={}, history={}, myTickets=[];
  const settingsPerBranch={};
  const currentState = {};         // { [branchId]: { id, calledAt, checkedIn } }
  const misses = {};               // { "branch#ticket": 0|1|2 }

  branches.forEach(b=>{
    const waiting = Math.floor(Math.random()*18);
    const arr=[]; for(let i=1;i<=waiting;i++) arr.push({id:i,at:Date.now()-(waiting-i)*60000});
    queue[b.id]=arr; nextNumber[b.id]=waiting+1; current[b.id]=null; history[b.id]=[];
    settingsPerBranch[b.id]={ windows:1, serviceTime:3 };
  });
  return { branches, nextNumber, queue, current, currentState, history, myTickets, settingsPerBranch, misses };
}
let S = loadAll() || seedState(); saveAll(S);

/* ---------- Helpers ---------- */
const $  = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => (''+s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
function unique(arr){ return Array.from(new Set(arr)).sort((a,b)=>a.localeCompare(b,'sk')); }
function getSelectedBranchId(){ return parseInt(localStorage.getItem('pkj_selected_branch') || S.branches[0]?.id || 1); }
function setSelectedBranchId(id){ localStorage.setItem('pkj_selected_branch', String(id)); }
function getBranchById(id){ return S.branches.find(b=>b.id===id); }
function persist(){ saveAll(S); }
function branchSettings(id){ return S.settingsPerBranch[id] || { windows:1, serviceTime:3 }; }
function etaForLen(len, id){ const st = branchSettings(id); const w=Math.max(1, +st.windows||1), t=Math.max(1, +st.serviceTime||3); return Math.ceil(len * (t / w)); }
function loadLevelColor(len){ if (len<=5) return 'green'; if (len<=12) return 'orange'; return 'red'; }
function keyFor(branchId, ticketId){ return `${branchId}#${ticketId}`; }

/* ---------- Menu ---------- */
function openMega(){ $('#megaMenu')?.classList.remove('hidden'); }
function closeMega(){ $('#megaMenu')?.classList.add('hidden'); }
function updateStateBadges(){
  $('#stateClient')?.textContent = isClient() ? 'prihlásený' : 'neprihlásený';
  $('#stateOp')?.textContent = isOperator() ? 'prihlásený' : 'neprihlásený';
  $('#stateTheme')?.textContent = loadTheme();
  $('#stateSound')?.textContent = (loadSound()==='off'?'🔕':'🔔');
}

/* ---------- Mapa ---------- */
let map, markerLayer;
function initMap(){
  if(!window.L) return;
  map = L.map('map').setView([48.7,19.7],7);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{ attribution:'© OpenStreetMap' }).addTo(map);
  markerLayer = L.layerGroup().addTo(map);
}
function refreshMarkers(branchItems){
  if(!map || !markerLayer) return;
  markerLayer.clearLayers();
  if(!branchItems || !branchItems.length) return;
  const pts=[];
  branchItems.forEach(b=>{
    const len=(S.queue[b.id]||[]).length;
    const col=loadLevelColor(len);
    const m=L.circleMarker([b.lat,b.lng],{
      radius:8, weight:2, color: col==='green'?'#218838':col==='orange'?'#d48806':'#c82333',
      fillColor: col==='green'?'#28a745':col==='orange'?'#faad14':'#dc3545', fillOpacity:0.85
    }).addTo(markerLayer);
    m.bindPopup(`<b>${esc(b.name)}</b><br>${esc(b.city)}, ${esc(b.address)}<br>
      Čaká: <b>${len}</b> • Odhad: <b>${etaForLen(len,b.id)} min</b><br><br>
      <button onclick="window._chooseBranchGo(${b.id})">Vybrať a prejsť na Klient</button>`);
    pts.push([b.lat,b.lng]);
  });
  const bounds = L.latLngBounds(pts);
  if(bounds.isValid()) map.fitBounds(bounds,{padding:[20,20]});
}
window._chooseBranchGo = (id)=>{ setSelectedBranchId(id); if(isClient()){ updateUserUI(true); switchView('user'); } else { switchView('loginUser'); } };

/* ---------- Navigácia & sekcie (s auth kontrolou) ---------- */
function showSection(id){
  ['loginUser','loginOp','home','user','operator','tv','admin'].forEach(v=>document.getElementById(v)?.classList.add('hidden'));

  if (id==='home' || id==='user'){
    if (!isClient()) { $('#loginUser').classList.remove('hidden'); return; }
  }
  if (id==='operator' || id==='tv'){
    if (!isOperator()) { $('#loginOp').classList.remove('hidden'); return; }
  }
  document.getElementById(id)?.classList.remove('hidden');
}
function switchView(id){ showSection(id); }

/* ---------- Domov (filter + show more) ---------- */
function fillCities(){
  const cities = unique(S.branches.map(b=>b.city));
  const sel=$('#citySelect'); sel.innerHTML='';
  const o0=document.createElement('option'); o0.value=''; o0.textContent='Všetky mestá'; sel.appendChild(o0);
  cities.forEach(c=>{ const o=document.createElement('option'); o.value=c; o.textContent=c; sel.appendChild(o); });
}
function matchesQuery(b,q){
  if(!q) return true; q=q.toLowerCase();
  return b.name.toLowerCase().includes(q) || b.address.toLowerCase().includes(q) || b.city.toLowerCase().includes(q) || b.category.toLowerCase().includes(q);
}
const SHOW_LIMIT = 6;
const showMoreByCat = {};
function renderHomeResults(){
  const city = $('#citySelect').value;
  const q = $('#searchInput').value.trim();
  const wrap = $('#resultsWrap');
  wrap.innerHTML = '';

  let items = S.branches.slice();
  if (city) items = items.filter(b=>b.city===city);
  if (q) items = items.filter(b=>matchesQuery(b,q));

  const cats = ['ambulancie','atrakcie','úrady','reštaurácie','obchody'];
  const visibleForMap = [];

  cats.forEach(cat=>{
    const group = items.filter(b=>b.category===cat);
    if (!group.length) return;

    const expanded = !!showMoreByCat[cat];
    const shown = expanded ? group : group.slice(0, SHOW_LIMIT);
    visibleForMap.push(...shown); // <-- FIX

    const block = document.createElement('div');
    block.className = 'catBlock';
    block.innerHTML = `
      <div class="catHeader">
        <div class="catTitle">${cat[0].toUpperCase()+cat.slice(1)}</div>
        <div class="muted">${group.length} pobočiek</div>
      </div>
    `;

    const ul = document.createElement('ul'); ul.className='list';
    shown.forEach(b=>{
      const len=(S.queue[b.id]||[]).length, eta=etaForLen(len,b.id), col=loadLevelColor(len);
      const li=document.createElement('li');
      li.innerHTML=`
        <div class="row" style="justify-content:space-between; width:100%; align-items:center;">
          <div>
            <div style="font-weight:700">${esc(b.name)}</div>
            <div class="muted">${esc(b.city)}, ${esc(b.address)}</div>
          </div>
          <div style="text-align:right; min-width:190px;">
            <span class="badge ${col}">Čaká: ${len}</span>
            <span class="badge" style="margin-left:6px;">Odhad: ${eta} min</span>
          </div>
          <button class="btn outline" data-choose="${b.id}">Vybrať</button>
        </div>`;
      ul.appendChild(li);
    });
    block.appendChild(ul);

    if (group.length > SHOW_LIMIT) {
      const moreWrap = document.createElement('div');
      moreWrap.style.marginTop = '6px';
      moreWrap.innerHTML = expanded
        ? `<button class="text-btn" data-less="${cat}">Zobraziť menej</button>`
        : `<button class="text-btn" data-more="${cat}">Zobraziť viac (${group.length - SHOW_LIMIT})</button>`;
      block.appendChild(moreWrap);
    }

    wrap.appendChild(block);
  });

  refreshMarkers(visibleForMap);

  wrap.onclick = e=>{
    const id = e.target.getAttribute('data-choose');
    if (id) { setSelectedBranchId(parseInt(id,10)); if(isClient()){ updateUserUI(true); switchView('user'); } else { switchView('loginUser'); } return; }
    const more = e.target.getAttribute('data-more'); if (more){ showMoreByCat[more]=true; renderHomeResults(); return; }
    const less = e.target.getAttribute('data-less'); if (less){ showMoreByCat[less]=false; renderHomeResults(); return; }
  };
}

/* ---------- Queue / Tickets ---------- */
function getMyTicketsInBranch(branchId){ return S.myTickets.filter(t=>t.branchId===branchId).sort((a,b)=>a.id-b.id); }
function positionInQueue(branchId, ticketId){ const q=S.queue[branchId]||[]; return q.findIndex(t=>t.id===ticketId); }

async function joinQueue(branchId){
  const id = branchId || getSelectedBranchId();
  const identity = await getClientIdentity();
  if (wasRecentlyReserved(id, identity)) {
    alert('Z tejto IP (alebo zariadenia) už bola v tej istej pobočke vytvorená rezervácia v posledných 5 minútach.');
    await refreshCooldownUI();
    return;
  }
  const nn = S.nextNumber[id] || 1;
  const ticket = { id: nn, at: Date.now() };
  S.nextNumber[id] = nn + 1;
  (S.queue[id] = S.queue[id] || []).push(ticket);
  if (!S.myTickets.find(t => t.branchId === id && t.id === ticket.id)) {
    S.myTickets.push({ branchId: id, id: ticket.id });
  }
  pushReservationRecord(id, identity);
  persist(); updateUserUI(); renderHomeResults();
  alert(`Ste v rade. Vaše číslo je ${ticket.id}.`);
  await refreshCooldownUI();
}

function postpone(){
  const id=getSelectedBranchId(); const mine=getMyTicketsInBranch(id)[0]; if(!mine) return;
  const q=S.queue[id]||[]; const idx=q.findIndex(t=>t.id===mine.id); if(idx===-1) return alert('Nie ste v rade.');
  const t=q.splice(idx,1)[0]; q.push(t); persist(); updateUserUI(); renderHomeResults();
}
function leaveQueue(){
  const id=getSelectedBranchId(); const mine=getMyTicketsInBranch(id)[0]; if(!mine) return;
  const q=S.queue[id]||[]; const idx=q.findIndex(t=>t.id===mine.id); if(idx!==-1) q.splice(idx,1);
  const mtIdx=S.myTickets.findIndex(t=>t.branchId===id && t.id===mine.id); if(mtIdx!==-1) S.myTickets.splice(mtIdx,1);
  persist(); updateUserUI(); renderHomeResults();
}

/* ---------- No-show logika ---------- */
const currentTimers = {}; // { branchId: timeoutId }
function setCurrent(branchId, ticket){ // nastaví current + 30s timer
  S.current[branchId] = ticket;
  S.currentState[branchId] = ticket ? { id: ticket.id, calledAt: Date.now(), checkedIn: false } : null;
  clearTimeout(currentTimers[branchId]);
  if (ticket){
    // ak je to môj lístok, upozorni ma
    if (S.myTickets.find(t=>t.branchId===branchId && t.id===ticket.id)) {
      localNotify('Ste na rade!', `Číslo ${ticket.id} – prosím, dostavte sa do 30 sekúnd alebo potvrďte „Som tu“.`);
    }
    // spusti 30s časovač na no-show
    currentTimers[branchId] = setTimeout(()=> handleNoShowTimeout(branchId), 30000);
  }
  persist();
  updateOperatorUI(); updateUserUI(); updateTvUI();
}
function handleNoShowTimeout(branchId){
  const cs = S.currentState[branchId]; if(!cs) return;
  if (cs.checkedIn) return; // prišiel, nič
  const currId = cs.id;
  const key = keyFor(branchId, currId);
  const miss = S.misses[key] || 0;

  if (miss === 0) {
    // 1. no-show => demócia o 1 miesto a vyvolaj ďalšieho
    const q = S.queue[branchId] || [];
    if (q.length >= 1) q.splice(1,0,{ id: currId, at: Date.now() });
    else q.push({ id: currId, at: Date.now() });
    localNotify('Neboli ste pri okienku', `Číslo ${currId} bolo posunuté o 1 miesto nižšie.`);
    S.misses[key] = 1;
    setCurrent(branchId, null); // clear current
    const next = q.shift() || null;
    setCurrent(branchId, next);
  } else {
    // 2. no-show => vyradenie
    localNotify('Vyradenie z radu', `Číslo ${currId} bolo vyradené po opakovanom nedostavení.`);
    const idx = S.myTickets.findIndex(t=>t.branchId===branchId && t.id===currId);
    if (idx!==-1) S.myTickets.splice(idx,1);
    S.misses[key] = 2;
    setCurrent(branchId, null);
    const q = S.queue[branchId] || [];
    const next = q.shift() || null;
    setCurrent(branchId, next);
  }
  persist();
}

/* Operátor: „Vyvolať ďalšieho“ rešpektuje no-show stav */
function nextServe(){
  const id=getSelectedBranchId();
  const q=S.queue[id]||[];
  const cs = S.currentState[id];

  if (!cs){ // ešte nikto nebol vyvolaný => vyvolaj prvého
    const next = q.shift();
    if (!next){ alert('Front je prázdny.'); return; }
    setCurrent(id, next);
    return;
  }

  // už niekto je vyvolaný
  const currId = cs.id;
  const key = keyFor(id, currId);
  const miss = S.misses[key] || 0;

  if (cs.checkedIn){
    // klient prišiel -> uzavri a daj do histórie
    S.history[id] = S.history[id] || [];
    S.history[id].unshift({ id: currId, servedAt: Date.now() });
    if (S.history[id].length>10) S.history[id].pop();

    const idx = S.myTickets.findIndex(t=>t.branchId===id && t.id===currId);
    if (idx!==-1) S.myTickets.splice(idx,1);

    setCurrent(id, null);
    const next = q.shift() || null;
    setCurrent(id, next);
  } else {
    // neprišiel: aplikuj pravidlo
    if (miss === 0){
      if (q.length >= 1) q.splice(1,0,{ id: currId, at: Date.now() });
      else q.push({ id: currId, at: Date.now() });
      localNotify('Neboli ste pri okienku', `Číslo ${currId} bolo posunuté o 1 miesto nižšie.`);
      S.misses[key] = 1;
      setCurrent(id, null);
      const next = q.shift() || null;
      setCurrent(id, next);
    } else {
      localNotify('Vyradenie z radu', `Číslo ${currId} bolo vyradené po opakovanom nedostavení.`);
      const idx = S.myTickets.findIndex(t=>t.branchId===id && t.id===currId);
      if (idx!==-1) S.myTickets.splice(idx,1);
      S.misses[key] = 2;
      setCurrent(id, null);
      const next = q.shift() || null;
      setCurrent(id, next);
    }
  }
  persist(); updateOperatorUI(); updateUserUI(); renderHomeResults();
}

/* Klient: „Som tu“ – označí check-in pri svojom čísle */
function checkInHere(){
  const id=getSelectedBranchId();
  const cs=S.currentState[id]; if(!cs) return;
  const mine=getMyTicketsInBranch(id)[0]; if(!mine || mine.id!==cs.id) return;
  S.currentState[id].checkedIn = true;
  persist(); updateUserUI(); updateOperatorUI();
  localNotify('Potvrdené', 'Ďakujeme, prosím ostaňte pripravený/á.');
}

/* ---------- UI – Klient / Operátor / TV ---------- */
const NOTIFY_SOON_MIN = 5;

// pípnutie iba pri ZLEPŠENÍ poradia
function maybeBeepOnImprovement(){
  const map = loadPosMap();
  let improved = false;

  for (const mt of S.myTickets){
    const pos = positionInQueue(mt.branchId, mt.id);
    const k = keyFor(mt.branchId, mt.id);
    const prev = map[k];
    if (pos >= 0 && (prev === undefined || pos < prev)){
      improved = true;
    }
    map[k] = pos;
  }
  savePosMap(map);
  if (improved) playBeep(1000, 180, 0.22);
}

function updateUserUI(){
  const id=getSelectedBranchId(); const b=getBranchById(id);
  $('#userBranchName').textContent = b?`${b.name} – ${b.city}`:'—';
  const q=S.queue[id]||[];

  const mine=getMyTicketsInBranch(id)[0];
  const cs=S.currentState[id];

  if (mine) {
    const pos=positionInQueue(id, mine.id);
    const eta = pos>=0 ? etaForLen(pos,id) : (cs && cs.id===mine.id ? 0 : 0);
    $('#heroTicket').textContent = '#'+mine.id;
    $('#heroEta').textContent = eta;
    $('#heroPos').textContent = (pos>=0 ? (pos+1) : (cs && cs.id===mine.id ? 'na rade' : '—'));

    if (pos>=0){
      $('#waitingText').textContent = `Ste ${pos+1}. v poradí (odhad: ${eta} min).`;
    } else if (cs && cs.id===mine.id){
      $('#waitingText').textContent = `Ste na rade – potvrďte „Som tu“ do 30 sekúnd.`;
    } else {
      $('#waitingText').textContent = `Číslo ${mine.id} už nemusí byť v poradí.`;
    }

    $('#postponeBtn').classList.remove('hidden');
    $('#leaveBtn').classList.remove('hidden');
    if (cs && cs.id===mine.id && !cs.checkedIn) $('#checkInBtn').classList.remove('hidden');
    else $('#checkInBtn').classList.add('hidden');

    if (pos >= 0 && eta <= NOTIFY_SOON_MIN) localNotify('Pripravte sa', `Čoskoro budete na rade (≤ ${NOTIFY_SOON_MIN} min).`);
  } else {
    $('#heroTicket').textContent = '—';
    $('#heroEta').textContent = etaForLen(q.length,id);
    $('#heroPos').textContent = '—';
    $('#waitingText').textContent = `V tejto pobočke čaká ${q.length} ľudí (odhad pre nového: ${etaForLen(q.length,id)} min).`;
    $('#postponeBtn').classList.add('hidden');
    $('#leaveBtn').classList.add('hidden');
    $('#checkInBtn').classList.add('hidden');
  }

  const list=$('#userQueueList'); list.innerHTML='';
  q.slice(0,20).forEach(t=>{ const li=document.createElement('li'); const mineNow = mine && t.id===mine.id; li.textContent=`Číslo: ${t.id}${mineNow?' (vy)':''}`; list.appendChild(li); });

  renderMyQueues();
  refreshCooldownUI();
  maybeBeepOnImprovement();
}
function renderMyQueues(){
  const ul = $('#myQueuesList'); ul.innerHTML='';
  if(!S.myTickets.length){ const li=document.createElement('li'); li.textContent='Nemáte žiadne aktívne lístky.'; ul.appendChild(li); return; }
  const rows = S.myTickets.map(mt=>{
    const b=getBranchById(mt.branchId);
    const pos=positionInQueue(mt.branchId, mt.id);
    const eta = pos>=0?etaForLen(pos, mt.branchId) : 0;
    const load=(S.queue[mt.branchId]||[]).length; const col=loadLevelColor(load);
    const isCurr = (S.currentState[mt.branchId]?.id === mt.id);
    return {mt,b,pos,eta,load,col,isCurr};
  }).sort((a,b)=>a.eta-b.eta);

  rows.forEach(({mt,b,pos,eta,load,col,isCurr})=>{
    const li=document.createElement('li');
    li.innerHTML=`
      <div style="display:flex; gap:12px; align-items:center;">
        <div class="ticketNumber" style="min-width:82px; height:70px; font-size:24px;">#${mt.id}</div>
        <div style="flex:1;">
          <div style="font-weight:800">${esc(b?.name||'Pobočka')} – ${esc(b?.city||'')}</div>
          <div class="muted" style="font-size:13px;">
            <span class="badge ${col}">Čaká: ${load}</span>
            &nbsp;•&nbsp; ${isCurr ? '<strong>na rade</strong>' : (pos>=0?`${pos+1}. v poradí`:'mimo poradia')}
            &nbsp;•&nbsp; odhad: <strong>${isCurr ? '—' : (eta+' min')}</strong>
          </div>
        </div>
        <button class="btn outline sm" data-go="${b?.id||mt.branchId}">Prejsť</button>
      </div>`;
    ul.appendChild(li);
  });

  ul.onclick = (e)=>{
    const go=e.target.getAttribute('data-go'); if(go){ setSelectedBranchId(parseInt(go,10)); updateUserUI(true); switchView('user'); }
  };
}
function updateOperatorUI(){
  const id=getSelectedBranchId(), b=getBranchById(id);
  $('#opBranchName').textContent=b?`${b.name} – ${b.city}`:'—';

  const q = S.queue[id] || [];
  const st=branchSettings(id);

  $('#opHeroCurrent').textContent = S.currentState[id]?.id ? '#'+S.currentState[id].id : '—';
  $('#opHeroWaiting').textContent = q.length;
  $('#opHeroEta').textContent = etaForLen(q.length, id);

  $('#opWindowsInput').value = st.windows || 1;
  $('#opServiceTimeInput').value = st.serviceTime || 3;

  const l1=$('#opQueueList'); l1.innerHTML=''; q.forEach(t=>{ const li=document.createElement('li'); li.textContent=`Číslo: ${t.id}`; l1.appendChild(li); });
  const l2=$('#opHistoryList'); l2.innerHTML=''; (S.history[id]||[]).forEach(t=>{ const li=document.createElement('li'); li.textContent='#'+t.id; l2.appendChild(li); });
}
function updateTvUI(){
  const id=getSelectedBranchId(); const q=S.queue[id]||[];
  $('#tvCurrent').textContent=S.currentState[id]?.id || '—';
  const tvl=$('#tvList'); tvl.innerHTML=''; q.slice(0,5).forEach(t=>{ const li=document.createElement('li'); li.textContent='#'+t.id; tvl.appendChild(li); });
}

/* ---------- Simulácia (bez pípnutia) ---------- */
let simTimer=null;
function tickCrowdOnce(){
  S.branches.forEach(b=>{
    const id=b.id, q=S.queue[id]||[];
    // náhodný príchod
    if(Math.random()<0.3){ const newcomers=Math.floor(Math.random()*3); for(let i=0;i<newcomers;i++){ const nn=S.nextNumber[id]||1; q.push({id:nn,at:Date.now()}); S.nextNumber[id]=nn+1; } }
    // náhodné odchody z radu (opustí)
    if(q.length && Math.random()<0.1){ q.splice(Math.floor(Math.random()*q.length),1); }
    // náhodné „posunutie“ (ako keby operátor stlačil next)
    const st=branchSettings(id); const eff=Math.max(1, st.windows)/Math.max(1, st.serviceTime);
    const pServe=Math.min(0.9, eff/6);
    if(Math.random()<pServe){
      if (!S.currentState[id]){
        const nxt = q.shift() || null;
        setCurrent(id, nxt);
      } else {
        nextServe(); // použije no-show logiku
      }
    }
    S.queue[id]=q;
  });
  saveAll(S);
  renderHomeResults();
  const v=document.querySelector('section:not(.hidden)')?.id;
  if(v==='user') updateUserUI();
  if(v==='operator') updateOperatorUI();
  if(v==='tv') updateTvUI();
}
function startSim(){ if(simTimer) clearInterval(simTimer); simTimer=setInterval(tickCrowdOnce,20000); }

/* ---------- Cooldown UI ---------- */
let cooldownTimer = null;
function formatMMSS(ms){
  const s = Math.max(0, Math.ceil(ms/1000));
  const mm = String(Math.floor(s/60)).padStart(2,'0');
  const ss = String(s%60).padStart(2,'0');
  return `${mm}:${ss}`;
}
async function refreshCooldownUI() {
  const branchId = getSelectedBranchId();
  const ident = await getClientIdentity();
  const lastAt = lastReservationTime(branchId, ident);
  const remain = lastAt ? (RATE_WINDOW_MS - (Date.now() - lastAt)) : 0;

  const btn = $('#getTicketBtn');
  const hint = $('#cooldownHint');
  const label = $('#cooldownCountdown');

  if (remain > 0) {
    btn.disabled = true;
    hint.classList.remove('hidden');
    label.textContent = formatMMSS(remain);
    if (!cooldownTimer) cooldownTimer = setInterval(()=>refreshCooldownUI(), 1000);
  } else {
    btn.disabled = false;
    hint.classList.add('hidden');
    label.textContent = '00:00';
    if (cooldownTimer) { clearInterval(cooldownTimer); cooldownTimer = null; }
  }
}

/* ---------- INIT + events ---------- */
function bind(id, event, handler) {
  const el = document.getElementById(id);
  if (!el) { console.warn(`[bind] Nenájdený prvok #${id}`); return; }
  el.addEventListener(event, handler);
}
async function safeAction(btn, fn) {
  try { if (btn) { btn.disabled = true; btn.dataset.loading = '1'; } await fn(); }
  catch (e) { console.error(e); alert('Ups, niečo sa pokazilo. Skúste prosím znova.'); }
  finally { if (btn) { btn.disabled = false; delete btn.dataset.loading; } }
}

document.addEventListener('DOMContentLoaded', async ()=>{
  await initSW();

  applyTheme(loadTheme());
  applySound(loadSound());
  updateStateBadges();

  // header
  bind('brandBtn', 'click', ()=>{ closeMega(); switchView(isClient()?'home':'loginUser'); renderHomeResults(); });
  bind('homeBtn',  'click', ()=>{ closeMega(); switchView(isClient()?'home':'loginUser'); renderHomeResults(); });
  bind('menuBtn',  'click', (e)=>{ e.stopPropagation(); const m=$('#megaMenu'); m.classList.toggle('hidden'); if(!m.classList.contains('hidden')) document.addEventListener('click', ()=>closeMega(), { once:true }); });
  bind('themeBtn', 'click', ()=>{ const next=loadTheme()==='light'?'dark':'light'; saveTheme(next); applyTheme(next); updateStateBadges(); });
  bind('soundBtn', 'click', ()=>{ const next=(loadSound()==='off')?'on':'off'; saveSound(next); applySound(next); updateStateBadges(); });

  // mega menu actions
  const menu = document.getElementById('megaMenu');
  if (menu) menu.addEventListener('click', (e)=>{
    const nav = e.target.getAttribute('data-nav');
    if(nav){ closeMega(); switchView(nav); if(nav==='home') renderHomeResults(); if(nav==='user') updateUserUI(); if(nav==='operator') updateOperatorUI(); if(nav==='tv') updateTvUI(); }
  });
  bind('openLoginUser','click',()=>{ closeMega(); switchView('loginUser'); });
  bind('openLoginOp','click',()=>{ closeMega(); switchView('loginOp'); });
  bind('logoutClientBtn','click',()=>{ setClientAuth(false); closeMega(); switchView('loginUser'); });
  bind('logoutOpBtn','click',()=>{ setOperatorAuth(false); closeMega(); switchView('loginOp'); });

  // loginy
  bind('sendSmsBtn','click', ()=>{ $('#codeArea').classList.remove('hidden'); alert('Kód odoslaný (simulácia): 1234'); });
  bind('verifyUserBtn','click', ()=>{ const code=$('#userCode').value.trim(); if(code==='1234'){ setClientAuth(true); switchView('home'); renderHomeResults(); } else alert('Nesprávny kód.'); });
  bind('verifyOpBtn','click', ()=>{ const u=$('#opUser').value.trim(); const p=$('#opPass').value.trim(); if(u==='operator'&&p==='operator'){ setOperatorAuth(true); switchView('operator'); updateOperatorUI(); } else alert('Zlé údaje.'); });

  // domov / filtre
  fillCities();
  bind('filterBtn','click', renderHomeResults);
  const searchInput = document.getElementById('searchInput');
  if (searchInput) searchInput.addEventListener('input', renderHomeResults);
  const citySelect = document.getElementById('citySelect');
  if (citySelect) citySelect.addEventListener('change', renderHomeResults);

  // mapa
  initMap();
  renderHomeResults();

  // klient
  bind('getTicketBtn','click', (e)=> safeAction(e.currentTarget, ()=>joinQueue() ));
  bind('postponeBtn','click',  (e)=> safeAction(e.currentTarget, ()=>postpone() ));
  bind('leaveBtn','click',     (e)=> safeAction(e.currentTarget, ()=>leaveQueue() ));
  bind('checkInBtn','click',   (e)=> safeAction(e.currentTarget, ()=>checkInHere() )); // <-- pridané

  const nt = document.getElementById('notifyToggle');
  if (nt) nt.addEventListener('change', (e)=>{
    localStorage.setItem('notifyWhenNext', e.target.checked?'1':'0');
    if (e.target.checked) requestNotifyPermission();
  });

  // operátor
  bind('opNextBtn','click', (e)=> safeAction(e.currentTarget, ()=>nextServe() ));
  bind('saveBranchSettingsBtn','click', ()=>{
    const id=getSelectedBranchId();
    const w=parseInt(document.getElementById('opWindowsInput').value,10)||1;
    const t=parseInt(document.getElementById('opServiceTimeInput').value,10)||3;
    S.settingsPerBranch[id]={ windows:Math.max(1,w), serviceTime:Math.max(1,t) };
    saveAll(S);
    updateOperatorUI(); updateUserUI(); renderHomeResults();
    alert('Nastavenia uložené.');
  });

  // štart
  switchView('home');
  updateUserUI();
  startSim();
  await refreshCooldownUI();
});

/* =============================================================
 * app.js — логика календаря событий
 * Хранилище: Firebase Firestore (если настроен) ИЛИ localStorage.
 * ============================================================= */

/* ---------- Константы ---------- */
const MONTHS = ["Январь","Февраль","Март","Апрель","Май","Июнь","Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"];
const MONTHS_GEN = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];
const WEEKDAYS_FULL = ["Воскресенье","Понедельник","Вторник","Среда","Четверг","Пятница","Суббота"];

const MIN_DATE = new Date(2026, 6, 1);   // 1 июля 2026
const MAX_DATE = new Date(2027, 7, 31);  // 31 августа 2027

/* Категории — матовые (приглушённые, тёмные) цвета для точек и меток */
const CATEGORIES = {
  "ИИ":                        { color:"#6d4c9c", grad:["#ece7f4","#f6f4fa"], kw:"artificial,intelligence" },
  "Спорт. программирование":   { color:"#3f5aa6", grad:["#e7ebf5","#f4f6fb"], kw:"programming" },
  "Информатика":               { color:"#5a4f8a", grad:["#eae8f2","#f5f4f9"], kw:"computer" },
  "Математика":                { color:"#2f6f9c", grad:["#e5eef4","#f2f7fb"], kw:"mathematics" },
  "Физика":                    { color:"#3a8080", grad:["#e5f0f0","#f2f8f8"], kw:"physics" },
  "Хакатон":                   { color:"#a5673f", grad:["#f4eae2","#faf5f0"], kw:"laptop" },
  "Data Science":              { color:"#3f8168", grad:["#e6f0eb","#f2f8f5"], kw:"data" },
  "Стартап":                   { color:"#4d8f57", grad:["#e8f1ea","#f3f9f4"], kw:"startup" },
  "Грант":                     { color:"#9c8140", grad:["#f2efe2","#f9f7f0"], kw:"graduation" },
  "Кибербезопасность":         { color:"#a84c4c", grad:["#f4e8e8","#faf4f4"], kw:"cybersecurity" },
  "Наука":                     { color:"#3f78a8", grad:["#e6eef5","#f2f7fb"], kw:"science" }
};
const DEFAULT_CAT = { color:"#5a5a5a", grad:["#e6e6e6","#f4f4f4"], kw:"technology" };
function catOf(name){ return CATEGORIES[name] || DEFAULT_CAT; }
function catColor(evt){ return catOf(evt.category).color; }

/* ---------- Обложки из интернета ---------- */
function hashNum(s){ let h=0; s=String(s||"x"); for (let i=0;i<s.length;i++){ h=(h*31 + s.charCodeAt(i)) >>> 0; } return h % 100000; }
function coverFor(evt){
  if (evt.cover) return evt.cover;                       // пользовательская обложка (data URL) — как есть
  const kw = catOf(evt.category).kw || "technology";
  return `https://loremflickr.com/600/400/${kw}?lock=${hashNum(evt.id || evt.title)}`;
}
function coverFallback(evt){ return `https://picsum.photos/seed/${hashNum((evt.id||evt.title)+"f")}/600/400`; }
function imgError(el, fb){ if (!el.dataset.fb){ el.dataset.fb="1"; el.src=fb; } else { el.style.display="none"; } }

/* ---------- Утилиты ---------- */
function pad(n){ return String(n).padStart(2,"0"); }
function formatKey(y,m,d){ return `${y}-${pad(m+1)}-${pad(d)}`; }
function parseKey(k){ const [y,m,d]=k.split("-").map(Number); return {y, m:m-1, d}; }
function esc(s){ return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
function humanDate(k){ const {y,m,d}=parseKey(k); return `${d} ${MONTHS_GEN[m]} ${y}`; }
function weekdayOf(k){ const {y,m,d}=parseKey(k); return WEEKDAYS_FULL[new Date(y,m,d).getDay()]; }
function todayKey(){ const t=new Date(); return formatKey(t.getFullYear(), t.getMonth(), t.getDate()); }

/* =============================================================
 * ХРАНИЛИЩЕ
 * ============================================================= */
const Store = (function(){
  let mode = "local";      // 'firebase' | 'local'
  let db = null, col = null;
  let items = [];
  let renderCb = null;
  let seededChecked = false;
  const LS_KEY   = "eventCalendar.items";
  const SEED_FLAG = "eventCalendar.seeded.v1";

  function configured(c){
    return c && c.apiKey && !/PASTE_/.test(c.apiKey) && c.projectId && !/PASTE_/.test(c.projectId);
  }
  function stripId(e){ const c = Object.assign({}, e); delete c.id; return c; }
  function genId(){ return "e" + Date.now().toString(36) + Math.random().toString(36).slice(2,6); }

  function init(){
    const cfg = window.FIREBASE_CONFIG;
    if (typeof firebase !== "undefined" && configured(cfg)) {
      try {
        firebase.initializeApp(cfg);
        db  = firebase.firestore();
        col = db.collection(window.FIREBASE_COLLECTION || "events");
        mode = "firebase";
      } catch(e){ console.error("Firebase init failed → localStorage", e); mode = "local"; }
    }
    return mode;
  }

  function lsGet(k){ try { return localStorage.getItem(k); } catch(e){ return null; } }
  function lsSet(k,v){ try { localStorage.setItem(k,v); } catch(e){ /* file:// или приватный режим — работаем в памяти */ } }
  function loadLocal(){ try { items = JSON.parse(lsGet(LS_KEY) || "[]"); } catch(e){ items = []; } }
  function saveLocal(){ lsSet(LS_KEY, JSON.stringify(items)); }

  function subscribe(cb){
    renderCb = cb;
    if (mode === "firebase") {
      col.onSnapshot(async (snap) => {
        items = snap.docs.map(d => Object.assign({ id:d.id }, d.data()));
        try { if (!snap.metadata.fromCache) { await maybeSeed(); await maybeAddNew(); } }
        catch(e){ console.error("Не удалось записать события в Firestore (проверьте правила доступа):", e); if (window.onStoreWriteError) window.onStoreWriteError(e); }
        if (renderCb) renderCb();
      }, (err) => { console.error("Firestore error (проверьте правила доступа):", err); if (window.onStoreWriteError) window.onStoreWriteError(err); });
    } else {
      loadLocal();
      maybeSeed().then(maybeAddNew).then(() => { if (renderCb) renderCb(); });
    }
  }

  async function maybeSeed(){
    if (seededChecked) return;
    if (items.length > 0) { seededChecked = true; return; }
    if (lsGet(SEED_FLAG)) { seededChecked = true; return; }
    seededChecked = true;
    await seedAll(window.SEED_EVENTS || []);
    lsSet(SEED_FLAG, "1");
  }

  /* Досылает новую партию событий (seed-events-2027.js) в уже заполненный календарь.
     Добавляет, только если в хранилище нет ни одного события партии, —
     поэтому правки и удаления пользователей не перезаписываются. */
  let newChecked = false;
  async function maybeAddNew(){
    if (newChecked) return;
    newChecked = true;
    const batch = window.SEED_NEW_EVENTS || [];
    const ids = new Set(batch.map(e => e.id));
    if (!items.length || items.some(x => ids.has(x.id))) return;
    await seedAll(batch);
  }

  async function seedAll(seed){
    if (!seed || !seed.length) return;
    if (mode === "firebase") {
      const batch = db.batch();
      seed.forEach(e => batch.set(col.doc(e.id), stripId(e)));
      await batch.commit();               // onSnapshot обновит items
    } else {
      const existing = new Set(items.map(x => x.id));
      seed.forEach(e => { if (!existing.has(e.id)) items.push(Object.assign({}, e)); });
      saveLocal();
    }
  }

  async function add(evt){
    evt.id = evt.id || genId();
    if (mode === "firebase") { await col.doc(evt.id).set(stripId(evt)); }
    else { items.push(evt); saveLocal(); if (renderCb) renderCb(); }
    return evt.id;
  }
  async function update(evt){
    if (mode === "firebase") { await col.doc(evt.id).set(stripId(evt)); }
    else { const i = items.findIndex(x => x.id===evt.id); if (i>=0) items[i]=evt; saveLocal(); if (renderCb) renderCb(); }
  }
  async function remove(id){
    if (mode === "firebase") { await col.doc(id).delete(); }
    else { items = items.filter(x => x.id!==id); saveLocal(); if (renderCb) renderCb(); }
  }
  async function reseed(){
    await seedAll(window.SEED_EVENTS || []);
    lsSet(SEED_FLAG, "1");
    if (mode === "local" && renderCb) renderCb();
  }

  function all(){ return items.slice(); }
  function get(id){ return items.find(x => x.id===id); }
  function getMode(){ return mode; }

  return { init, subscribe, add, update, remove, reseed, all, get, getMode };
})();

/* =============================================================
 * СОСТОЯНИЕ ИНТЕРФЕЙСА
 * ============================================================= */
let currentDate = new Date(MIN_DATE);
let view = "calendar";                 // 'calendar' | 'agenda'
let searchText = "";
let activeCats = new Set(Object.keys(CATEGORIES));
let modalOpen = false;
let currentCover = null;

(function initCurrent(){
  const t = new Date();
  const c = new Date(t.getFullYear(), t.getMonth(), 1);
  if (c < new Date(MIN_DATE.getFullYear(), MIN_DATE.getMonth(), 1)) currentDate = new Date(MIN_DATE.getFullYear(), MIN_DATE.getMonth(), 1);
  else if (c > new Date(MAX_DATE.getFullYear(), MAX_DATE.getMonth(), 1)) currentDate = new Date(MAX_DATE.getFullYear(), MAX_DATE.getMonth(), 1);
  else currentDate = c;
})();

/* ---------- Фильтрация ---------- */
function passesFilter(e){
  if (!activeCats.has(e.category) && CATEGORIES[e.category]) return false;
  if (searchText){
    const q = searchText.toLowerCase();
    const hay = [e.title, e.desc, e.category, e.location, e.format, e.when].join(" ").toLowerCase();
    if (hay.indexOf(q) === -1) return false;
  }
  return true;
}
function eventsByDate(){
  const map = {};
  Store.all().forEach(e => { if (passesFilter(e)) (map[e.date] = map[e.date] || []).push(e); });
  return map;
}

/* =============================================================
 * РЕНДЕР
 * ============================================================= */
function render(){
  renderLegend();
  document.getElementById("calendarView").style.display = view === "calendar" ? "" : "none";
  document.getElementById("agendaView").style.display   = view === "agenda"   ? "" : "none";
  document.getElementById("btnCal").classList.toggle("active", view==="calendar");
  document.getElementById("btnAgenda").classList.toggle("active", view==="agenda");
  if (view === "calendar") renderCalendar(); else renderAgenda();
}

function renderLegend(){
  const box = document.getElementById("legend");
  if (box.dataset.built) { // just refresh active state
    box.querySelectorAll(".chip").forEach(ch => ch.classList.toggle("off", !activeCats.has(ch.dataset.cat)));
    return;
  }
  box.innerHTML = Object.keys(CATEGORIES).map(name => {
    const c = catOf(name);
    return `<button class="chip" data-cat="${esc(name)}" onclick="toggleCategory('${esc(name)}')" style="--c:${c.color}">
      <span class="chip-dot"></span>${esc(name)}</button>`;
  }).join("");
  box.dataset.built = "1";
}

function renderCalendar(){
  const y = currentDate.getFullYear(), m = currentDate.getMonth();
  document.getElementById("monthYear").innerHTML = `${MONTHS[m]} <span>${y}</span>`;

  const prevOk = new Date(y, m, 1) > new Date(MIN_DATE.getFullYear(), MIN_DATE.getMonth(), 1);
  const nextOk = new Date(y, m, 1) < new Date(MAX_DATE.getFullYear(), MAX_DATE.getMonth(), 1);
  document.getElementById("prevBtn").disabled = !prevOk;
  document.getElementById("nextBtn").disabled = !nextOk;

  const daysInMonth = new Date(y, m+1, 0).getDate();
  let firstDay = new Date(y, m, 1).getDay(); firstDay = firstDay===0 ? 6 : firstDay-1;
  const prevDays = new Date(y, m, 0).getDate();
  const byDate = eventsByDate();
  const tKey = todayKey();
  const grid = document.getElementById("daysGrid");
  grid.innerHTML = "";

  for (let i=firstDay-1; i>=0; i--){
    const cell=document.createElement("div"); cell.className="day-cell other-month";
    cell.innerHTML=`<div class="day-number">${prevDays-i}</div>`; grid.appendChild(cell);
  }

  for (let d=1; d<=daysInMonth; d++){
    const key = formatKey(y,m,d);
    const dateObj = new Date(y,m,d);
    const inRange = dateObj >= MIN_DATE && dateObj <= MAX_DATE;
    const isToday = key === tKey;
    const dayEvents = byDate[key] || [];

    const cell = document.createElement("div");
    cell.className = `day-cell ${inRange?"in-range":"out-of-range"} ${isToday?"today":""}`;
    if (inRange) cell.onclick = () => openDayModal(key);

    let html = `<div class="day-number">${d}</div>`;
    if (dayEvents.length){
      html += `<div class="day-dots">`;
      dayEvents.slice(0,8).forEach(evt => {
        html += `<span class="dot" style="background:${catColor(evt)}" title="${esc(evt.title)}"></span>`;
      });
      if (dayEvents.length > 8) html += `<span class="more-dots">+${dayEvents.length-8}</span>`;
      html += `</div>`;
    }
    cell.innerHTML = html;
    grid.appendChild(cell);
  }

  const total = firstDay + daysInMonth;
  const remaining = (Math.ceil(total/7)*7) - total;
  for (let i=1; i<=remaining; i++){
    const cell=document.createElement("div"); cell.className="day-cell other-month";
    cell.innerHTML=`<div class="day-number">${i}</div>`; grid.appendChild(cell);
  }
}

function renderAgenda(){
  const wrap = document.getElementById("agendaList");
  const list = Store.all().filter(passesFilter).sort((a,b)=> a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const tKey = todayKey();

  if (!list.length){
    wrap.innerHTML = `<div class="empty-state" style="padding:60px 20px">
      <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
      <p>Ничего не найдено</p><p style="font-size:.85rem">Измените поиск или фильтры категорий</p></div>`;
    return;
  }
  let curMonth = "";
  wrap.innerHTML = list.map(evt => {
    const {y,m} = parseKey(evt.date);
    const mk = `${y}-${m}`;
    let head = "";
    if (mk !== curMonth){ curMonth = mk; head = `<div class="agenda-month">${MONTHS[m]} ${y}</div>`; }
    const c = catOf(evt.category);
    const past = evt.date < tKey;
    const {d} = parseKey(evt.date);
    return `${head}
      <div class="agenda-item ${past?"past":""}" onclick="viewEvent('${evt.id}')">
        <div class="agenda-date" style="--c:${c.color}">
          <span class="ad-day">${d}</span>
          <span class="ad-mon">${MONTHS_GEN[m].slice(0,3)}</span>
        </div>
        <div class="agenda-thumb" style="background:linear-gradient(135deg,${c.grad[0]},${c.grad[1]})"><img src="${esc(coverFor(evt))}" alt="" loading="lazy" onerror="imgError(this,'${coverFallback(evt)}')"></div>
        <div class="agenda-info">
          <div class="agenda-cat" style="color:${c.color}"><span class="cat-dot" style="background:${c.color}"></span>${esc(evt.category||"Событие")}</div>
          <h4>${esc(evt.title)}</h4>
          <p>${esc(evt.when || evt.location || "")}</p>
        </div>
        <svg class="agenda-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
      </div>`;
  }).join("");
}

/* =============================================================
 * НАВИГАЦИЯ
 * ============================================================= */
function changeMonth(dir){ currentDate.setMonth(currentDate.getMonth()+dir); renderCalendar(); }
function goToday(){
  const t = new Date();
  let c = new Date(t.getFullYear(), t.getMonth(), 1);
  if (c < new Date(MIN_DATE.getFullYear(), MIN_DATE.getMonth(),1)) c = new Date(MIN_DATE.getFullYear(), MIN_DATE.getMonth(),1);
  if (c > new Date(MAX_DATE.getFullYear(), MAX_DATE.getMonth(),1)) c = new Date(MAX_DATE.getFullYear(), MAX_DATE.getMonth(),1);
  currentDate = c; view = "calendar"; render();
}
function setView(v){ view = v; render(); }
function toggleCategory(name){
  if (activeCats.has(name)) activeCats.delete(name); else activeCats.add(name);
  render();
}
function onSearch(v){ searchText = v.trim(); render(); }

/* =============================================================
 * МОДАЛЬНЫЕ ОКНА
 * ============================================================= */
function closeModal(){
  const overlay = document.querySelector(".modal-overlay");
  if (!overlay) return;
  overlay.classList.add("closing");
  const mc = overlay.querySelector(".modal-content"); if (mc) mc.classList.add("closing");
  setTimeout(() => { document.getElementById("modalContainer").innerHTML=""; modalOpen=false; }, 240);
}

function openDayModal(key){
  if (modalOpen) return; modalOpen = true;
  const dayEvents = (eventsByDate()[key] || []);
  const container = document.getElementById("modalContainer");
  container.innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal-backdrop"></div>
      <div class="modal-content">
        <div class="modal-header">
          <div><h2>${humanDate(key)}</h2><p>${weekdayOf(key)}</p></div>
          <button class="close-btn" onclick="closeModal()">${iconX()}</button>
        </div>
        <div class="event-list">
          ${dayEvents.length===0 ? `
            <div class="empty-state">
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
              <p>Событий пока нет</p><p style="font-size:.85rem">Нажмите «Добавить», чтобы создать</p>
            </div>` :
            dayEvents.map((evt,idx) => {
              const c = catOf(evt.category);
              return `<div class="event-card" onclick="viewEvent('${evt.id}')" style="animation-delay:${idx*0.05}s">
                <div class="event-card-thumb" style="background:linear-gradient(135deg,${c.grad[0]},${c.grad[1]})"><img src="${esc(coverFor(evt))}" alt="" loading="lazy" onerror="imgError(this,'${coverFallback(evt)}')"></div>
                <div class="event-card-info">
                  <div class="mini-cat" style="color:${c.color}"><span class="cat-dot" style="background:${c.color}"></span>${esc(evt.category||"Событие")}</div>
                  <h4>${esc(evt.title)}</h4><p>${esc(evt.when || evt.desc || "")}</p>
                </div>
                <div class="event-card-arrow">${iconChevron()}</div>
              </div>`;
            }).join("")}
        </div>
        <button class="big-add-btn" onclick="openEditor('${key}')">${iconPlus()} Добавить событие</button>
      </div>
    </div>`;
}

function openEditor(key, editId){
  closeModal();
  setTimeout(() => {
    modalOpen = true;
    const ex = editId ? Store.get(editId) : null;
    const catOptions = Object.keys(CATEGORIES).map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join("");
    const container = document.getElementById("modalContainer");
    container.innerHTML = `
      <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
        <div class="modal-backdrop"></div>
        <div class="modal-content">
          <div class="modal-header">
            <h2>${ex ? "Редактировать событие" : "Новое событие"}</h2>
            <button class="close-btn" onclick="closeModal()">${iconX()}</button>
          </div>
          <div class="editor-body">
            <div class="dropzone ${ex&&ex.cover?"has-image":""}" id="dropzone" onclick="document.getElementById('fileInput').click()">
              ${ex&&ex.cover ? `<img src="${esc(ex.cover)}" id="coverPreview">` : `
                <div class="dropzone-text" id="dropText">
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>
                  <p>Перетащите обложку сюда</p><span>или нажмите для выбора (необязательно)</span>
                </div><img id="coverPreview" style="display:none">`}
              <input type="file" id="fileInput" style="display:none" accept="image/*" onchange="handleFile(this)">
            </div>
            <div class="form-row">
              <div class="form-group"><label>Дата</label><input type="date" id="evtDate" min="${formatKey(MIN_DATE.getFullYear(),MIN_DATE.getMonth(),MIN_DATE.getDate())}" max="${formatKey(MAX_DATE.getFullYear(),MAX_DATE.getMonth(),MAX_DATE.getDate())}"></div>
              <div class="form-group"><label>Категория</label><select id="evtCat">${catOptions}</select></div>
            </div>
            <div class="form-group"><label>Название *</label><input type="text" id="evtTitle" placeholder="например, Хакатон ЮНЕСКО 2026"></div>
            <div class="form-row">
              <div class="form-group"><label>Сроки</label><input type="text" id="evtWhen" placeholder="14–19 июля 2026"></div>
              <div class="form-group"><label>Формат</label><input type="text" id="evtFormat" placeholder="Онлайн / Очно"></div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>Место</label><input type="text" id="evtLoc" placeholder="Актобе / Астана / Онлайн"></div>
              <div class="form-group"><label>Приз / выгода</label><input type="text" id="evtPrize" placeholder="$50 000, сертификат…"></div>
            </div>
            <div class="form-group"><label>Ссылка</label><input type="url" id="evtLink" placeholder="https://…"></div>
            <div class="form-group"><label>Описание</label><textarea id="evtDesc" placeholder="Характеристики, условия, дисциплины…"></textarea></div>
          </div>
          <div class="editor-actions">
            <button class="btn btn-secondary" onclick="closeModal()">Отмена</button>
            <button class="btn btn-primary" id="saveBtn" onclick="saveEvent('${key}','${editId||""}')">Сохранить</button>
          </div>
        </div>
      </div>`;

    // Заполнение значений
    currentCover = ex && ex.cover ? ex.cover : null;
    document.getElementById("evtDate").value = (ex && ex.date) || key;
    if (ex && ex.category) document.getElementById("evtCat").value = ex.category;
    setVal("evtTitle", ex && ex.title);
    setVal("evtWhen",  ex && ex.when);
    setVal("evtFormat",ex && ex.format);
    setVal("evtLoc",   ex && ex.location);
    setVal("evtPrize", ex && ex.prize);
    setVal("evtLink",  ex && ex.link);
    setVal("evtDesc",  ex && ex.desc);
    updateSaveBtn();

    const dz = document.getElementById("dropzone");
    dz.addEventListener("dragover", e => { e.preventDefault(); dz.classList.add("dragover"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", e => { e.preventDefault(); dz.classList.remove("dragover");
      const f = e.dataTransfer.files[0]; if (f && f.type.startsWith("image/")) readFile(f); });
    document.getElementById("evtTitle").addEventListener("input", updateSaveBtn);
  }, 250);
}
function setVal(id,v){ const el=document.getElementById(id); if (el) el.value = v || ""; }
function updateSaveBtn(){ const t=document.getElementById("evtTitle"); const b=document.getElementById("saveBtn"); if (t&&b) b.disabled = !t.value.trim(); }

function handleFile(input){ const f=input.files[0]; if (f) readFile(f); }
function readFile(file){
  const r = new FileReader();
  r.onload = e => {
    currentCover = e.target.result;
    const dz=document.getElementById("dropzone"), pv=document.getElementById("coverPreview"), tx=document.getElementById("dropText");
    if (tx) tx.style.display="none";
    if (pv){ pv.src=currentCover; pv.style.display="block"; }
    dz.classList.add("has-image");
  };
  r.readAsDataURL(file);
}

async function saveEvent(key, editId){
  const title = document.getElementById("evtTitle").value.trim();
  if (!title) return;
  // Firestore ограничивает размер документа (~1 МБ). Большие обложки не сохранятся.
  if (Store.getMode() === "firebase" && currentCover && currentCover.length > 900000){
    alert("Изображение слишком большое для облака. Выберите файл поменьше или оставьте обложку пустой — она подставится автоматически.");
    const b = document.getElementById("saveBtn"); if (b){ b.disabled=false; b.textContent="Сохранить"; }
    return;
  }
  const evt = {
    id: editId || undefined,
    date:     document.getElementById("evtDate").value || key,
    title:    title,
    category: document.getElementById("evtCat").value,
    when:     document.getElementById("evtWhen").value.trim(),
    format:   document.getElementById("evtFormat").value.trim(),
    location: document.getElementById("evtLoc").value.trim(),
    prize:    document.getElementById("evtPrize").value.trim(),
    link:     document.getElementById("evtLink").value.trim(),
    desc:     document.getElementById("evtDesc").value.trim(),
    cover:    currentCover || null
  };
  const btn = document.getElementById("saveBtn"); if (btn){ btn.disabled=true; btn.textContent="Сохранение…"; }
  try {
    if (editId){ evt.id = editId; await Store.update(evt); }
    else { await Store.add(evt); }
  } catch(e){ alert("Ошибка сохранения: " + e.message); if (btn){ btn.disabled=false; btn.textContent="Сохранить"; } return; }
  currentCover = null;
  const backKey = evt.date;
  closeModal();
  setTimeout(() => { render(); openDayModal(backKey); }, 250);
}

function viewEvent(id){
  const evt = Store.get(id);
  if (!evt) return;
  closeModal();
  setTimeout(() => {
    modalOpen = true;
    const c = catOf(evt.category);
    const meta = [];
    if (evt.when)     meta.push(metaRow(iconClock(),   "Сроки",   evt.when));
    if (evt.format)   meta.push(metaRow(iconMonitor(), "Формат",  evt.format));
    if (evt.location) meta.push(metaRow(iconPin(),     "Место",   evt.location));
    if (evt.prize)    meta.push(metaRow(iconGift(),    "Приз / выгода", evt.prize));
    const container = document.getElementById("modalContainer");
    container.innerHTML = `
      <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
        <div class="modal-backdrop"></div>
        <div class="modal-content">
          <div class="event-view-cover" style="background:linear-gradient(135deg,${c.grad[0]},${c.grad[1]})">
            <img src="${esc(coverFor(evt))}" alt="" onerror="imgError(this,'${coverFallback(evt)}')">
            <div class="cover-gradient"></div>
            <button class="cover-close" onclick="closeModal()">${iconX()}</button>
            <div class="cover-title">
              <span class="cover-badge" style="background:${c.color}">${esc(evt.category||"Событие")}</span>
              <p class="date">${humanDate(evt.date)} · ${weekdayOf(evt.date)}</p>
              <h2>${esc(evt.title)}</h2>
            </div>
          </div>
          <div class="event-view-body">
            ${meta.length ? `<div class="meta-grid">${meta.join("")}</div>` : ""}
            ${evt.desc ? `<p class="ev-desc">${esc(evt.desc)}</p>` : `<p class="ev-desc" style="color:#9b9b9b">Описание не указано.</p>`}
            ${evt.link ? `<a class="ev-link" href="${esc(evt.link)}" target="_blank" rel="noopener">${iconLink()} Открыть первоисточник</a>` : ""}
          </div>
          <div class="event-view-actions">
            <button class="btn-edit" onclick="openEditor('${evt.date}','${evt.id}')">${iconEdit()} Редактировать</button>
            <button class="btn-delete" onclick="deleteEvent('${evt.id}')">${iconTrash()}</button>
          </div>
        </div>
      </div>`;
  }, 250);
}
function metaRow(icon,label,val){
  return `<div class="meta-row"><span class="meta-ico">${icon}</span><div><span class="meta-label">${label}</span><span class="meta-val">${esc(val)}</span></div></div>`;
}

async function deleteEvent(id){
  const evt = Store.get(id);
  if (!evt) return;
  if (!confirm(`Удалить событие «${evt.title}»?`)) return;
  const backKey = evt.date;
  try { await Store.remove(id); } catch(e){ alert("Ошибка удаления: " + e.message); return; }
  closeModal();
  setTimeout(() => { render(); openDayModal(backKey); }, 250);
}

async function reseedEvents(){
  if (!confirm("Загрузить все события из документов? Существующие с тем же ID будут перезаписаны.")) return;
  try { await Store.reseed(); render(); } catch(e){ alert("Ошибка: " + e.message); }
}

/* ---------- SVG-иконки ---------- */
function iconX(){ return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`; }
function iconPlus(){ return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>`; }
function iconChevron(){ return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>`; }
function iconEdit(){ return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z"></path></svg>`; }
function iconTrash(){ return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`; }
function iconClock(){ return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`; }
function iconMonitor(){ return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>`; }
function iconPin(){ return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>`; }
function iconGift(){ return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 12 20 22 4 22 4 12"></polyline><rect x="2" y="7" width="20" height="5"></rect><line x1="12" y1="22" x2="12" y2="7"></line><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"></path><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"></path></svg>`; }
function iconLink(){ return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>`; }

/* =============================================================
 * ЭКРАН ВХОДА (пароль)
 * ============================================================= */
function tryUnlock(){
  const inp = document.getElementById("lockInput");
  const err = document.getElementById("lockError");
  const val = inp ? inp.value : "";
  const pw  = (window.APP_PASSWORD != null) ? String(window.APP_PASSWORD) : "";
  if (val === pw && pw !== ""){
    try { sessionStorage.setItem("ec_unlocked", "1"); } catch(e){}
    const gate = document.getElementById("lockGate");
    if (gate) gate.classList.add("closing");
    setTimeout(() => {
      document.documentElement.classList.remove("lock-on");
      if (gate && gate.parentNode) gate.parentNode.removeChild(gate);
    }, 400);
  } else {
    if (err) err.textContent = "Неверный пароль. Попробуйте ещё раз.";
    const card = document.querySelector(".lock-card");
    if (card){ card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake"); }
    if (inp){ inp.value = ""; inp.focus(); }
  }
}

/* =============================================================
 * ИНИЦИАЛИЗАЦИЯ
 * ============================================================= */
document.addEventListener("keydown", e => { if (e.key === "Escape") closeModal(); });

window.addEventListener("DOMContentLoaded", () => {
  // Если пароль не задан — не блокируем сайт (защита от случайной блокировки)
  if (!window.APP_PASSWORD){
    document.documentElement.classList.remove("lock-on");
    const g = document.getElementById("lockGate"); if (g && g.parentNode) g.parentNode.removeChild(g);
  }
  // Экран пароля: фокус на поле, ввод по Enter
  if (document.documentElement.classList.contains("lock-on")){
    const inp = document.getElementById("lockInput");
    if (inp){ inp.focus(); inp.addEventListener("keydown", e => { if (e.key === "Enter") tryUnlock(); }); }
  }

  const mode = Store.init();
  const badge = document.getElementById("storeBadge");
  if (mode === "firebase"){ badge.textContent = "Firebase"; badge.classList.add("ok"); }
  else { badge.textContent = "Локально"; }

  // Если запись в Firestore запрещена правилами — покажем это явно
  window.onStoreWriteError = function(e){
    const b = document.getElementById("storeBadge");
    if (b){ b.textContent = "Firebase: нет доступа на запись"; b.classList.remove("ok"); b.classList.add("warn"); }
  };

  render();
  Store.subscribe(render);
});

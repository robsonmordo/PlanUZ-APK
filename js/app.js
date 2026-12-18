import { CONFIG } from './config.js';
import { MAP_SIZE, BUILDINGS, getGoogleMapsUrl } from './buildings.js';
import { parseICS, diffSchedules, formatDateKey, formatTimeHM } from './ics-parser.js';

const POLISH_DAYS_SHORT = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb'];
const POLISH_DAYS_FULL = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
const POLISH_MONTHS_GEN = [
  'stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca',
  'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'
];

// Stan aplikacji
const state = {
  allEvents: [],
  filteredEvents: [],
  scope: 'upcoming', // 'upcoming' | 'all'
  selectedDateKey: null,
  selectedEventUid: null,
  activeBuilding: null,
  settings: loadSettings(),
  syncSource: '',
  lastSyncAt: null,
  mapTransform: { x: 0, y: 0, scale: 1 }
};

// Referencje DOM
const el = {
  appLayout: document.getElementById('appLayout'),
  syncDot: document.getElementById('syncDot'),
  syncStatus: document.getElementById('syncStatus'),
  btnRefresh: document.getElementById('btnRefresh'),
  btnSettings: document.getElementById('btnSettings'),
  diffBanner: document.getElementById('diffBanner'),
  diffList: document.getElementById('diffList'),
  btnCloseDiff: document.getElementById('btnCloseDiff'),
  heroCard: document.getElementById('heroCard'),
  btnScopeUpcoming: document.getElementById('btnScopeUpcoming'),
  btnScopeAll: document.getElementById('btnScopeAll'),
  datePills: document.getElementById('datePills'),
  classList: document.getElementById('classList'),
  mapViewport: document.getElementById('mapViewport'),
  mapStage: document.getElementById('mapStage'),
  buildingsLayer: document.getElementById('buildingsLayer'),
  radarLayer: document.getElementById('radarLayer'),
  mapActiveBadge: document.getElementById('mapActiveBadge'),
  mapInfoTitle: document.getElementById('mapInfoTitle'),
  mapInfoSub: document.getElementById('mapInfoSub'),
  mapInfoActions: document.getElementById('mapInfoActions'),
  btnZoomIn: document.getElementById('btnZoomIn'),
  btnZoomOut: document.getElementById('btnZoomOut'),
  btnFocusActive: document.getElementById('btnFocusActive'),
  btnResetMap: document.getElementById('btnResetMap'),
  navSchedule: document.getElementById('navSchedule'),
  navMap: document.getElementById('navMap'),
  settingsModal: document.getElementById('settingsModal'),
  btnCloseModal: document.getElementById('btnCloseModal'),
  selectPromoter: document.getElementById('selectPromoter'),
  chkHideRemoteFri: document.getElementById('chkHideRemoteFri'),
  inputWorkerUrl: document.getElementById('inputWorkerUrl'),
  inputLocalIcs: document.getElementById('inputLocalIcs'),
  btnSaveSettings: document.getElementById('btnSaveSettings'),
  btnResetCache: document.getElementById('btnResetCache')
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(CONFIG.storageKeys.settings);
    if (raw) {
      return {
        promoter: 'ALL',
        hideRemoteFri: false,
        workerUrl: CONFIG.defaultWorkerUrl || '',
        ...JSON.parse(raw)
      };
    }
  } catch (_) {}
  return {
    promoter: 'ALL',
    hideRemoteFri: false,
    workerUrl: CONFIG.defaultWorkerUrl || ''
  };
}

function saveSettings() {
  localStorage.setItem(CONFIG.storageKeys.settings, JSON.stringify(state.settings));
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDateNice(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${POLISH_DAYS_FULL[dt.getDay()]}, ${d} ${POLISH_MONTHS_GEN[m - 1]} ${y}`;
}

function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const hh = String(hours).padStart(2, '0');
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return days > 0 ? `${days}d ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`;
}

function setSyncStatus(mode, text) {
  el.syncDot.className = 'sync-dot' + (mode === 'loading' ? ' loading' : mode === 'offline' ? ' offline' : '');
  el.syncStatus.textContent = text;
}

/* =========================================================
 *  POBIERANIE I SYNCHRONIZACJA PLANU (CACHE + AUTO-UPDATE)
 * ========================================================= */

async function loadInitialAndSync() {
  // 1. Natychmiast załaduj kopię z pamięci telefonu (zero czekania)
  const cachedIcs = localStorage.getItem(CONFIG.storageKeys.icsCache);
  if (cachedIcs) {
    try {
      applyIcsData(cachedIcs, false);
      const meta = JSON.parse(localStorage.getItem(CONFIG.storageKeys.syncMeta) || '{}');
      if (meta.time) {
        setSyncStatus('loading', `Kopia z ${meta.time} • sprawdzam zmiany...`);
      }
    } catch (_) {}
  }

  // Pokaż zapisane nieprzeczytane zmiany, jeśli były
  renderStoredDiffs();

  // 2. W tle pobierz najświeższy plan z sieci
  await syncFromNetwork();
}

async function syncFromNetwork() {
  el.btnRefresh.classList.add('spinning');
  setSyncStatus('loading', 'Sprawdzanie aktualizacji planu...');

  const workerUrl = (state.settings.workerUrl || '').trim();
  const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
  const candidates = [];

  if (workerUrl) {
    const sep = workerUrl.includes('?') ? '&' : '?';
    candidates.push({ url: `${workerUrl}${sep}t=${Date.now()}`, label: 'Live Proxy (UZ)', nativeDirect: isNative });
  }
  if (isNative) {
    candidates.push({ url: `${CONFIG.uzIcsDirectUrl}&t=${Date.now()}`, label: 'Na żywo z UZ', nativeDirect: true });
  }
  candidates.push({ url: `${CONFIG.localSyncedIcsUrl}?t=${Date.now()}`, label: isNative ? 'Kopia wbudowana' : 'GitHub Auto-Sync', nativeDirect: false });

  let fetchedText = null;
  let usedLabel = '';

  for (const cand of candidates) {
    try {
      let text = null;
      // W aplikacji Android (Capacitor) używamy natywnego HTTP — całkowicie omija CORS
      if (cand.nativeDirect && window.Capacitor?.Plugins?.CapacitorHttp?.get) {
        const res = await window.Capacitor.Plugins.CapacitorHttp.get({
          url: cand.url,
          headers: { 'User-Agent': 'PlanUZ-22BN-Android/1.0' }
        });
        if (res && res.status >= 200 && res.status < 300) {
          text = typeof res.data === 'string' ? res.data : String(res.data || '');
        }
      } else {
        const res = await fetch(cand.url, { cache: 'no-store' });
        if (res.ok) {
          text = await res.text();
        }
      }

      if (text && text.includes('BEGIN:VCALENDAR')) {
        fetchedText = text;
        usedLabel = cand.label;
        break;
      }
    } catch (_) {}
  }

  el.btnRefresh.classList.remove('spinning');

  if (!fetchedText) {
    if (state.allEvents.length > 0) {
      setSyncStatus('offline', 'Tryb offline — wyświetlono zapisaną kopię');
    } else {
      setSyncStatus('offline', 'Brak połączenia i brak zapisanej kopii');
      el.heroCard.innerHTML = `<div class="empty-state">Nie udało się pobrać pliku planu. Sprawdź połączenie lub wczytaj plik .ics w Ustawieniach (⚙).</div>`;
    }
    return;
  }

  const prevRaw = localStorage.getItem(CONFIG.storageKeys.icsCache);
  let oldEvents = [];
  if (prevRaw) {
    try { oldEvents = parseICS(prevRaw); } catch (_) {}
  }

  const newEvents = parseICS(fetchedText);

  // Wykrywanie zmian w nadchodzących zajęciach
  if (prevRaw && prevRaw.trim() !== fetchedText.trim() && oldEvents.length > 0) {
    const diffs = diffSchedules(oldEvents, newEvents);
    if (diffs.length > 0) {
      localStorage.setItem(CONFIG.storageKeys.pendingDiffs, JSON.stringify(diffs));
      renderStoredDiffs();
    }
  }

  localStorage.setItem(CONFIG.storageKeys.icsCache, fetchedText);
  const nowStr = formatTimeHM(new Date());
  localStorage.setItem(CONFIG.storageKeys.syncMeta, JSON.stringify({ time: nowStr, source: usedLabel }));
  state.syncSource = usedLabel;
  state.lastSyncAt = nowStr;

  applyIcsData(fetchedText, true);
  setSyncStatus('ok', `Zsynchronizowano ${nowStr} (${usedLabel})`);
}

function renderStoredDiffs() {
  try {
    const diffs = JSON.parse(localStorage.getItem(CONFIG.storageKeys.pendingDiffs) || '[]');
    if (diffs.length > 0) {
      el.diffList.innerHTML = diffs.slice(0, 8).map((d) => `<li>${escapeHtml(d.text)}</li>`).join('');
      el.diffBanner.classList.remove('hidden');
    } else {
      el.diffBanner.classList.add('hidden');
    }
  } catch (_) {
    el.diffBanner.classList.add('hidden');
  }
}

function applyIcsData(icsText, autoFocusBuilding) {
  state.allEvents = parseICS(icsText);
  populatePromoterOptions();
  applyFilters();
  markBuildingsWithClasses();

  // Wybierz najbliższy dzień i aktywny budynek
  const nextEv = getCurrentOrNextEvent()?.event || null;
  if (!state.selectedDateKey || !hasEventsOnDate(state.selectedDateKey)) {
    state.selectedDateKey = nextEv ? nextEv.dateKey : (state.filteredEvents[0]?.dateKey || null);
  }

  renderDatePills();
  renderClassList();
  renderHeroCountdown();

  if (autoFocusBuilding && !state.activeBuilding) {
    const firstCampusEv = nextEv?.building
      ? nextEv
      : state.filteredEvents.find((e) => e.end > new Date() && e.building);
    if (firstCampusEv && firstCampusEv.building) {
      highlightBuilding(firstCampusEv.building, {
        zoom: false,
        contextEvent: firstCampusEv
      });
    }
  }
}

/* =========================================================
 *  FILTROWANIE PROMOTORÓW I ZAJĘĆ
 * ========================================================= */

function populatePromoterOptions() {
  const promoters = Array.from(
    new Set(state.allEvents.filter((e) => e.isSeminar && e.teacher).map((e) => e.teacher))
  ).sort((a, b) => a.localeCompare(b, 'pl'));

  const currentVal = state.settings.promoter;
  el.selectPromoter.innerHTML = `
    <option value="ALL">Pokaż wszystkich promotorów (${promoters.length})</option>
    <option value="NONE">Ukryj wszystkie seminaria</option>
    ${promoters.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('')}
  `;
  el.selectPromoter.value = promoters.includes(currentVal) || currentVal === 'NONE' ? currentVal : 'ALL';
}

function applyFilters() {
  const { promoter, hideRemoteFri } = state.settings;
  state.filteredEvents = state.allEvents.filter((ev) => {
    if (ev.isSeminar) {
      if (promoter === 'NONE') return false;
      if (promoter !== 'ALL' && ev.teacher !== promoter) return false;
      if (hideRemoteFri && ev.isRemote && ev.start.getDay() === 5) return false;
    }
    return true;
  });
}

function hasEventsOnDate(dateKey) {
  return state.filteredEvents.some((e) => e.dateKey === dateKey);
}

function getCurrentOrNextEvent(now = new Date()) {
  const ongoing = state.filteredEvents.find((e) => e.start <= now && e.end > now);
  if (ongoing) return { mode: 'live', event: ongoing };
  const upcoming = state.filteredEvents.find((e) => e.start > now);
  if (upcoming) return { mode: 'upcoming', event: upcoming };
  return null;
}

/* =========================================================
 *  ODLICZANIE NA ŻYWO (HERO CARD)
 * ========================================================= */

function renderHeroCountdown() {
  const now = new Date();
  const status = getCurrentOrNextEvent(now);

  if (!status) {
    el.heroCard.classList.remove('live');
    el.heroCard.innerHTML = `
      <div class="hero-top">
        <span class="status-pill">KONIEC SEMESTRU</span>
      </div>
      <h2 class="hero-subject">Brak nadchodzących zajęć w tym pliku planu</h2>
      <p style="margin:0; font-size:13px; color:var(--text-muted);">Przełącz widok na „Cały semestr”, aby przejrzeć archiwalne zjazdy, lub zaktualizuj link na nowy semestr.</p>
    `;
    return;
  }

  const { mode, event } = status;
  const isLive = mode === 'live';
  const cat = CONFIG.categoryInfo[event.type] || { label: event.type, color: '#94a3b8', bg: 'rgba(148,163,184,0.16)' };

  el.heroCard.classList.toggle('live', isLive);

  const msDiff = isLive ? event.end - now : event.start - now;
  const pct = isLive ? Math.min(100, Math.max(0, ((now - event.start) / (event.end - event.start)) * 100)) : 0;

  // Następne zajęcia tego samego dnia (po bieżących)
  const nextAfter = state.filteredEvents.find(
    (e) => e.dateKey === event.dateKey && e.start >= event.end && e.uid !== event.uid
  );

  // Sprawdź czy nakładają się seminaria (użytkownik nie wybrał jeszcze promotora)
  const overlappingSeminars = state.filteredEvents.filter(
    (e) => e.isSeminar && Math.abs(e.start - event.start) < 15 * 60 * 1000
  ).length;

  const locHtml = event.isRemote
    ? `<span>💻 <strong>Zajęcia zdalne</strong></span>`
    : `<span>📍 Sala <strong>${escapeHtml(event.room || '—')}</strong> • Budynek <strong>${escapeHtml(event.building || event.location)}</strong></span>`;

  const navButtons = [];
  if (event.building && BUILDINGS[event.building]) {
    navButtons.push(`<button class="btn btn-primary" data-action="locate" data-building="${escapeHtml(event.building)}" data-uid="${escapeHtml(event.uid)}">📍 Pokaż na mapie (${escapeHtml(event.building)})</button>`);
    navButtons.push(`<a class="btn btn-cyan" href="${getGoogleMapsUrl(event.building)}" target="_blank" rel="noopener">🧭 Prowadź</a>`);
  }
  if (event.classroomUrl) {
    navButtons.push(`<a class="btn" href="${escapeHtml(event.classroomUrl)}" target="_blank" rel="noopener">🎓 Classroom</a>`);
  }

  let nextStripHtml = '';
  if (nextAfter) {
    const breakMin = Math.round((nextAfter.start - event.end) / 60000);
    const nextLoc = nextAfter.isRemote ? 'zdalnie' : `${nextAfter.building || ''} s. ${nextAfter.room || ''}`.trim();
    nextStripHtml = `
      <div class="next-up-strip">
        <span>Kolejne (${nextAfter.startHM}, przerwa ${breakMin} min): <strong style="color:var(--text);">${escapeHtml(nextAfter.subject)}</strong></span>
        <span style="color:var(--accent-bright); font-weight:700;">${escapeHtml(nextLoc)}</span>
      </div>
    `;
  }

  const promoterHintHtml =
    overlappingSeminars > 1 && state.settings.promoter === 'ALL'
      ? `<div class="promoter-hint">
           <span>Widzisz ${overlappingSeminars} seminaria naraz. Wybierz swojego promotora:</span>
           <button class="btn btn-sm" data-action="open-settings">Wybierz ⚙</button>
         </div>`
      : '';

  const statusPillClass = event.type === 'E' ? 'status-pill exam' : isLive ? 'status-pill live' : 'status-pill';
  const statusPillText = isLive
    ? '● TRWAJĄ TERAZ'
    : event.type === 'E'
      ? '⚡ NADCHODZĄCY EGZAMIN'
      : '⏱ NAJBLIŻSZE ZAJĘCIA';

  el.heroCard.innerHTML = `
    <div class="hero-top">
      <span class="${statusPillClass}">${statusPillText}</span>
      <span class="hero-date">${formatDateNice(event.dateKey)}</span>
    </div>
    <div class="countdown-box">
      <div class="countdown-timer">${formatCountdown(msDiff)}</div>
      <div class="countdown-label">${isLive ? 'do końca zajęć' : 'do rozpoczęcia'} • ${event.startHM}–${event.endHM}</div>
    </div>
    ${isLive ? `<div class="progress-track"><div class="progress-fill" style="width:${pct.toFixed(1)}%"></div></div>` : ''}
    <h2 class="hero-subject">${escapeHtml(event.subject)}</h2>
    <div class="hero-meta">
      <span class="cat-badge" style="color:${cat.color}; background:${cat.bg};">${escapeHtml(cat.label)}</span>
      ${locHtml}
      ${event.teacher ? `<span>👤 ${escapeHtml(event.teacher)}</span>` : ''}
    </div>
    <div class="hero-actions">${navButtons.join('')}</div>
    ${nextStripHtml}
    ${promoterHintHtml}
  `;

  el.heroCard.querySelector('[data-action="locate"]')?.addEventListener('click', (e) => {
    const b = e.currentTarget.dataset.building;
    highlightBuilding(b, { zoom: true, contextEvent: event, switchToMapOnMobile: true });
  });
  el.heroCard.querySelector('[data-action="open-settings"]')?.addEventListener('click', openSettingsModal);
}

/* =========================================================
 *  LISTA ZJAZDÓW I ZAJĘĆ
 * ========================================================= */

function getVisibleDates() {
  const todayKey = formatDateKey(new Date());
  const dateMap = new Map();
  for (const ev of state.filteredEvents) {
    if (state.scope === 'upcoming' && ev.dateKey < todayKey) continue;
    if (!dateMap.has(ev.dateKey)) {
      dateMap.set(ev.dateKey, { dateKey: ev.dateKey, hasExam: false, count: 0 });
    }
    const entry = dateMap.get(ev.dateKey);
    entry.count++;
    if (ev.type === 'E') entry.hasExam = true;
  }
  return Array.from(dateMap.values());
}

function renderDatePills() {
  const dates = getVisibleDates();
  const todayKey = formatDateKey(new Date());

  if (dates.length === 0) {
    el.datePills.innerHTML = '';
    return;
  }

  if (!dates.some((d) => d.dateKey === state.selectedDateKey)) {
    state.selectedDateKey = dates[0].dateKey;
  }

  el.datePills.innerHTML = dates
    .map((d) => {
      const [y, m, day] = d.dateKey.split('-').map(Number);
      const dt = new Date(y, m - 1, day);
      const dayName = POLISH_DAYS_SHORT[dt.getDay()];
      const active = d.dateKey === state.selectedDateKey ? ' active' : '';
      const exam = d.hasExam ? ' exam-day' : '';
      const past = d.dateKey < todayKey ? ' past' : '';
      return `
        <button class="date-pill${active}${exam}${past}" data-date="${d.dateKey}" type="button">
          <div class="dp-day">${dayName}${d.hasExam ? ' • EGZ' : ''}</div>
          <div class="dp-date">${String(day).padStart(2, '0')}.${String(m).padStart(2, '0')}</div>
        </button>
      `;
    })
    .join('');

  el.datePills.querySelectorAll('.date-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedDateKey = btn.dataset.date;
      renderDatePills();
      renderClassList();
    });
  });

  // Przewiń aktywną pigułkę do widoku
  const activePill = el.datePills.querySelector('.date-pill.active');
  if (activePill) {
    activePill.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }
}

function renderClassList() {
  const dayEvents = state.filteredEvents.filter((e) => e.dateKey === state.selectedDateKey);
  if (dayEvents.length === 0) {
    el.classList.innerHTML = `<div class="empty-state">Brak zajęć w wybranym dniu (sprawdź filtry w ⚙).</div>`;
    return;
  }

  const now = new Date();
  el.classList.innerHTML = dayEvents
    .map((ev) => {
      const cat = CONFIG.categoryInfo[ev.type] || { label: ev.type, color: '#94a3b8', bg: 'rgba(148,163,184,0.16)' };
      const isNow = ev.start <= now && ev.end > now;
      const isSelected = ev.uid === state.selectedEventUid;
      const locChip = ev.isRemote
        ? `<span class="loc-chip remote">💻 Zdalnie</span>`
        : `<span class="loc-chip campus">📍 ${escapeHtml(ev.building || '')} • sala ${escapeHtml(ev.room || ev.location)}</span>`;

      const mapsLink = ev.building
        ? `<a class="btn btn-sm btn-cyan" href="${getGoogleMapsUrl(ev.building)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">🧭 Trasa</a>`
        : '';
      const classroomLink = ev.classroomUrl
        ? `<a class="btn btn-sm" href="${escapeHtml(ev.classroomUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">🎓 Classroom</a>`
        : '';

      return `
        <article class="class-card${isNow ? ' now' : ''}${isSelected ? ' selected' : ''}" data-uid="${escapeHtml(ev.uid)}" style="border-left-color:${cat.color};">
          <div class="class-card-top">
            <span class="class-time">${ev.startHM} – ${ev.endHM}${isNow ? ' • TERAZ' : ''}</span>
            <span class="cat-badge" style="color:${cat.color}; background:${cat.bg};">${escapeHtml(cat.label)}${ev.subgroup ? ' • PG ' + escapeHtml(ev.subgroup) : ''}</span>
          </div>
          <h3 class="class-title">${escapeHtml(ev.subject)}</h3>
          <div class="class-teacher">${escapeHtml(ev.teacher || 'Prowadzący wg harmonogramu')}</div>
          <div class="class-footer">
            ${locChip}
            <div class="card-links">${classroomLink}${mapsLink}</div>
          </div>
        </article>
      `;
    })
    .join('');

  el.classList.querySelectorAll('.class-card').forEach((card) => {
    card.addEventListener('click', () => {
      const uid = card.dataset.uid;
      const ev = dayEvents.find((item) => item.uid === uid);
      if (!ev) return;
      state.selectedEventUid = uid;
      renderClassList();
      if (ev.building && BUILDINGS[ev.building]) {
        highlightBuilding(ev.building, { zoom: true, contextEvent: ev, switchToMapOnMobile: true });
      } else if (ev.isRemote) {
        showRemoteOnMapBar(ev);
      }
    });
  });
}

/* =========================================================
 *  INTERAKTYWNA MAPA KAMPUSU A (SVG OVERLAY + PAN/ZOOM)
 * ========================================================= */

function initMapSvg() {
  const svgNS = 'http://www.w3.org/2000/svg';
  el.buildingsLayer.innerHTML = '';

  for (const [code, b] of Object.entries(BUILDINGS)) {
    const g = document.createElementNS(svgNS, 'g');
    g.classList.add('bldg-group');
    g.dataset.code = code;
    g.setAttribute('aria-label', b.name);

    for (const polyPts of b.polygons) {
      const poly = document.createElementNS(svgNS, 'polygon');
      poly.classList.add('bldg-poly');
      poly.setAttribute('points', polyPts.map((p) => `${p[0]},${p[1]}`).join(' '));
      g.appendChild(poly);
    }

    g.addEventListener('click', (e) => {
      if (state.justDraggedMap) return;
      e.stopPropagation();
      highlightBuilding(code, { zoom: false });
    });

    el.buildingsLayer.appendChild(g);
  }

  fitMapToViewport();
  initMapGestures();
}

function markBuildingsWithClasses() {
  const used = new Set(state.filteredEvents.map((e) => e.building).filter(Boolean));
  el.buildingsLayer.querySelectorAll('.bldg-group').forEach((g) => {
    g.classList.toggle('has-classes', used.has(g.dataset.code));
  });
}

function showRemoteOnMapBar(ev) {
  el.mapActiveBadge.textContent = '💻 Zajęcia zdalne';
  el.mapInfoTitle.textContent = `Zajęcia zdalne — ${ev.subject}`;
  el.mapInfoSub.textContent = `${ev.dateKey} • ${ev.startHM}–${ev.endHM} • ${ev.teacher || ''}`;
  el.mapInfoActions.innerHTML = ev.classroomUrl
    ? `<a class="btn btn-primary" href="${escapeHtml(ev.classroomUrl)}" target="_blank" rel="noopener">🎓 Otwórz Google Classroom</a>`
    : '';
}

function highlightBuilding(code, opts = {}) {
  const b = BUILDINGS[code];
  if (!b) return;
  state.activeBuilding = code;

  el.buildingsLayer.querySelectorAll('.bldg-group').forEach((g) => {
    g.classList.toggle('active', g.dataset.code === code);
  });

  // Animacja radaru i etykiety w środku budynku
  const [cx, cy] = b.center;
  const svgNS = 'http://www.w3.org/2000/svg';
  el.radarLayer.innerHTML = '';

  const r1 = document.createElementNS(svgNS, 'circle');
  r1.setAttribute('cx', cx);
  r1.setAttribute('cy', cy);
  r1.setAttribute('r', '20');
  r1.classList.add('radar-ring');

  const r2 = document.createElementNS(svgNS, 'circle');
  r2.setAttribute('cx', cx);
  r2.setAttribute('cy', cy);
  r2.setAttribute('r', '20');
  r2.classList.add('radar-ring', 'radar-ring-2');

  const dot = document.createElementNS(svgNS, 'circle');
  dot.setAttribute('cx', cx);
  dot.setAttribute('cy', cy);
  dot.setAttribute('r', '10');
  dot.setAttribute('fill', '#10b981');
  dot.setAttribute('stroke', '#ffffff');
  dot.setAttribute('stroke-width', '4');

  el.radarLayer.append(r1, r2, dot);

  el.mapActiveBadge.textContent = `📍 ${code}`;

  // Informacja na dolnym pasku mapy
  const now = new Date();
  const nextInBldg =
    opts.contextEvent ||
    state.filteredEvents.find((e) => e.building === code && e.end > now) ||
    state.filteredEvents.find((e) => e.building === code);

  el.mapInfoTitle.textContent = `${b.name} (${b.street})`;
  if (nextInBldg) {
    el.mapInfoSub.textContent = `Sala ${nextInBldg.room || '—'} • ${nextInBldg.subject} (${nextInBldg.dateKey}, ${nextInBldg.startHM}–${nextInBldg.endHM})`;
  } else {
    el.mapInfoSub.textContent = 'Brak zaplanowanych zajęć Twojej grupy w tym budynku w bieżącym semestrze.';
  }

  el.mapInfoActions.innerHTML = `
    <a class="btn btn-primary" href="${getGoogleMapsUrl(code)}" target="_blank" rel="noopener">
      🧭 Prowadź do ${escapeHtml(code)}
    </a>
  `;

  if (opts.switchToMapOnMobile && window.innerWidth < 960) {
    switchMobileTab('map');
    requestAnimationFrame(() => {
      if (opts.zoom) focusBuildingOnMap(code);
    });
  } else if (opts.zoom) {
    focusBuildingOnMap(code);
  }
}

function applyMapTransform() {
  const { x, y, scale } = state.mapTransform;
  el.mapStage.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
}

function fitMapToViewport() {
  const rect = el.mapViewport.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const scale = Math.min(rect.width / MAP_SIZE.width, rect.height / MAP_SIZE.height);
  const x = (rect.width - MAP_SIZE.width * scale) / 2;
  const y = (rect.height - MAP_SIZE.height * scale) / 2;
  state.mapTransform = { x, y, scale };
  applyMapTransform();
}

function focusBuildingOnMap(code) {
  const b = BUILDINGS[code];
  if (!b) return;
  const rect = el.mapViewport.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const baseFit = Math.min(rect.width / MAP_SIZE.width, rect.height / MAP_SIZE.height);
  const targetScale = Math.max(baseFit * 2.15, 0.72);
  const [cx, cy] = b.center;
  const x = rect.width / 2 - cx * targetScale;
  const y = rect.height / 2 - cy * targetScale;
  state.mapTransform = { x, y, scale: targetScale };
  applyMapTransform();
}

function zoomAtCenter(factor) {
  const rect = el.mapViewport.getBoundingClientRect();
  const cx = rect.width / 2;
  const cy = rect.height / 2;
  zoomAtPoint(factor, cx, cy);
}

function zoomAtPoint(factor, px, py) {
  const prev = state.mapTransform;
  const minScale = Math.min(el.mapViewport.clientWidth / MAP_SIZE.width, el.mapViewport.clientHeight / MAP_SIZE.height) * 0.85;
  const nextScale = Math.min(3.2, Math.max(minScale, prev.scale * factor));
  const ratio = nextScale / prev.scale;
  state.mapTransform = {
    scale: nextScale,
    x: px - (px - prev.x) * ratio,
    y: py - (py - prev.y) * ratio
  };
  applyMapTransform();
}

function initMapGestures() {
  const pointers = new Map();
  let lastDist = null;
  let lastMid = null;
  let dragDistance = 0;

  el.mapViewport.addEventListener('pointerdown', (e) => {
    if (pointers.size === 0) {
      dragDistance = 0;
      state.justDraggedMap = false;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });

  el.mapViewport.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const prevPt = pointers.get(e.pointerId);
    const currPt = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, currPt);

    if (pointers.size === 1) {
      const dx = currPt.x - prevPt.x;
      const dy = currPt.y - prevPt.y;
      dragDistance += Math.hypot(dx, dy);
      if (dragDistance > 8) {
        state.justDraggedMap = true;
      }
      state.mapTransform.x += dx;
      state.mapTransform.y += dy;
      applyMapTransform();
    } else if (pointers.size === 2) {
      const pts = Array.from(pointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const rect = el.mapViewport.getBoundingClientRect();
      const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
      const midY = (pts[0].y + pts[1].y) / 2 - rect.top;

      if (lastDist && lastMid) {
        state.mapTransform.x += midX - lastMid.x;
        state.mapTransform.y += midY - lastMid.y;
        zoomAtPoint(dist / lastDist, midX, midY);
      }
      lastDist = dist;
      lastMid = { x: midX, y: midY };
    }
  });

  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) {
      lastDist = null;
      lastMid = null;
    }
  };
  el.mapViewport.addEventListener('pointerup', endPointer);
  el.mapViewport.addEventListener('pointercancel', endPointer);
  el.mapViewport.addEventListener('pointerleave', endPointer);

  el.mapViewport.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = el.mapViewport.getBoundingClientRect();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    zoomAtPoint(factor, e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });

  window.addEventListener('resize', () => {
    if (state.activeBuilding) {
      // Zachowaj proporcje przy zmianie rozmiaru ekranu
      fitMapToViewport();
    } else {
      fitMapToViewport();
    }
  });
}

/* =========================================================
 *  ZAKŁADKI MOBILE I MODAL USTAWIEŃ
 * ========================================================= */

function switchMobileTab(tab) {
  el.appLayout.dataset.tab = tab;
  el.navSchedule.classList.toggle('active', tab === 'schedule');
  el.navMap.classList.toggle('active', tab === 'map');
  if (tab === 'map') {
    requestAnimationFrame(() => {
      fitMapToViewport();
      if (state.activeBuilding) focusBuildingOnMap(state.activeBuilding);
    });
  }
}

function openSettingsModal() {
  populatePromoterOptions();
  el.chkHideRemoteFri.checked = !!state.settings.hideRemoteFri;
  el.inputWorkerUrl.value = state.settings.workerUrl || '';
  el.settingsModal.classList.add('open');
}

function closeSettingsModal() {
  el.settingsModal.classList.remove('open');
}

function bindEvents() {
  el.btnRefresh.addEventListener('click', () => syncFromNetwork());
  el.btnSettings.addEventListener('click', openSettingsModal);
  el.btnCloseModal.addEventListener('click', closeSettingsModal);
  el.settingsModal.addEventListener('click', (e) => {
    if (e.target === el.settingsModal) closeSettingsModal();
  });

  el.btnCloseDiff.addEventListener('click', () => {
    localStorage.removeItem(CONFIG.storageKeys.pendingDiffs);
    el.diffBanner.classList.add('hidden');
  });

  el.btnScopeUpcoming.addEventListener('click', () => {
    state.scope = 'upcoming';
    el.btnScopeUpcoming.classList.add('active');
    el.btnScopeAll.classList.remove('active');
    renderDatePills();
    renderClassList();
  });

  el.btnScopeAll.addEventListener('click', () => {
    state.scope = 'all';
    el.btnScopeAll.classList.add('active');
    el.btnScopeUpcoming.classList.remove('active');
    renderDatePills();
    renderClassList();
  });

  el.btnZoomIn.addEventListener('click', () => zoomAtCenter(1.28));
  el.btnZoomOut.addEventListener('click', () => zoomAtCenter(0.78));
  el.btnResetMap.addEventListener('click', () => fitMapToViewport());
  el.btnFocusActive.addEventListener('click', () => {
    if (state.activeBuilding) {
      focusBuildingOnMap(state.activeBuilding);
    } else {
      const next = getCurrentOrNextEvent();
      if (next?.event?.building) {
        highlightBuilding(next.event.building, { zoom: true, contextEvent: next.event });
      }
    }
  });

  el.navSchedule.addEventListener('click', () => switchMobileTab('schedule'));
  el.navMap.addEventListener('click', () => switchMobileTab('map'));

  el.btnSaveSettings.addEventListener('click', async () => {
    const prevWorker = state.settings.workerUrl;
    state.settings.promoter = el.selectPromoter.value;
    state.settings.hideRemoteFri = el.chkHideRemoteFri.checked;
    state.settings.workerUrl = el.inputWorkerUrl.value.trim();
    saveSettings();

    applyFilters();
    markBuildingsWithClasses();
    renderDatePills();
    renderClassList();
    renderHeroCountdown();
    closeSettingsModal();

    if (prevWorker !== state.settings.workerUrl && state.settings.workerUrl) {
      await syncFromNetwork();
    }
  });

  el.inputLocalIcs.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || '');
        parseICS(text); // walidacja
        localStorage.setItem(CONFIG.storageKeys.icsCache, text);
        applyIcsData(text, true);
        setSyncStatus('ok', `Wczytano ręcznie: ${file.name}`);
        closeSettingsModal();
      } catch (err) {
        alert('Nie udało się odczytać pliku .ics: ' + err.message);
      }
    };
    reader.readAsText(file, 'utf-8');
  });

  el.btnResetCache.addEventListener('click', async () => {
    localStorage.removeItem(CONFIG.storageKeys.icsCache);
    localStorage.removeItem(CONFIG.storageKeys.pendingDiffs);
    closeSettingsModal();
    await syncFromNetwork();
  });
}

// Rejestracja Service Workera (PWA offline)
if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Start aplikacji
initMapSvg();
bindEvents();
loadInitialAndSync();
setInterval(() => {
  if (state.allEvents.length > 0) {
    renderHeroCountdown();
  }
}, 1000);

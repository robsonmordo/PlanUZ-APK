/**
 * Parser plików iCalendar (.ics) generowanych przez system plan.uz.zgora.pl
 * + silnik wykrywania zmian między starą a nową wersją planu.
 */

function parseIcsDateLocal(raw) {
  if (!raw) return null;
  const clean = raw.trim();
  const m = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (z === 'Z') {
    return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s));
  }
  // Czas lokalny Europe/Warsaw — unikamy przesunięcia UTC
  return new Date(+y, +mo - 1, +d, +h, +mi, +s);
}

function unescapeIcsText(text) {
  if (!text) return '';
  return text
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\n/gi, '\n')
    .replace(/\\\\/g, '\\')
    .trim();
}

export function formatDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatTimeHM(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function parseICS(icsText) {
  if (!icsText || !icsText.includes('BEGIN:VCALENDAR')) {
    throw new Error('Nieprawidłowy format pliku ICS.');
  }

  // Rozwijanie połamanych linii RFC 5545
  const unfolded = icsText.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const blocks = unfolded.split('BEGIN:VEVENT').slice(1);
  const events = [];

  for (const block of blocks) {
    const endIdx = block.indexOf('END:VEVENT');
    const body = endIdx >= 0 ? block.slice(0, endIdx) : block;
    const fields = {};

    for (const line of body.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx === -1) continue;
      const keyPart = trimmed.slice(0, colonIdx).split(';')[0].toUpperCase();
      const valPart = trimmed.slice(colonIdx + 1);
      fields[keyPart] = valPart;
    }

    const start = parseIcsDateLocal(fields.DTSTART);
    const end = parseIcsDateLocal(fields.DTEND);
    if (!start || !end) continue;

    const rawSummary = unescapeIcsText(fields.SUMMARY || 'Zajęcia');
    const rawLocation = unescapeIcsText(fields.LOCATION || '');
    const rawDesc = unescapeIcsText(fields.DESCRIPTION || '');
    const rawCategory = (fields.CATEGORIES || '').trim();

    // Parsowanie SUMMARY: "Nazwa przedmiotu (W): prowadzący (PG: A)"
    let subject = rawSummary;
    let type = rawCategory;
    let teacher = '';
    let subgroup = null;

    const pgMatch = rawSummary.match(/\(PG:\s*([^)]+)\)/i);
    if (pgMatch) {
      subgroup = pgMatch[1].trim();
    }

    const summaryWithoutPg = rawSummary.replace(/\s*\(PG:\s*[^)]+\)/gi, '').trim();
    const sumMatch = summaryWithoutPg.match(/^(.+?)\s*\(([^)]+)\):\s*(.+)$/);
    if (sumMatch) {
      subject = sumMatch[1].trim();
      if (!type) type = sumMatch[2].trim();
      teacher = sumMatch[3].trim();
    } else {
      const colonSplit = summaryWithoutPg.split(':');
      if (colonSplit.length >= 2) {
        subject = colonSplit[0].trim();
        teacher = colonSplit.slice(1).join(':').trim();
      }
    }

    // Parsowanie LOCATION: np. "214 A-29", "025/025a A-0", "02b C-2", "9 A-5"
    let building = null;
    let room = null;
    let isRemote = false;

    if (rawLocation) {
      const bMatch = rawLocation.match(/\b([A-Z]-\d+)\b/i);
      if (bMatch) {
        building = bMatch[1].toUpperCase();
        room = rawLocation.replace(bMatch[0], '').trim() || null;
      } else {
        room = rawLocation;
      }
    } else {
      isRemote = true;
    }

    // Link do Google Classroom z DESCRIPTION
    let classroomUrl = null;
    const hrefMatch = rawDesc.match(/href=["'](https?:\/\/[^"']+)["']/i);
    if (hrefMatch) {
      classroomUrl = hrefMatch[1];
    } else {
      const urlMatch = rawDesc.match(/https?:\/\/[^\s<>"']+/i);
      if (urlMatch) classroomUrl = urlMatch[0];
    }

    const isSeminar = type === 'S' || /seminarium/i.test(subject);

    events.push({
      uid: fields.UID || `${start.getTime()}_${subject}`,
      start,
      end,
      dateKey: formatDateKey(start),
      startHM: formatTimeHM(start),
      endHM: formatTimeHM(end),
      subject,
      type: type || 'Z',
      teacher,
      subgroup,
      location: rawLocation,
      building,
      room,
      isRemote,
      isSeminar,
      classroomUrl
    });
  }

  events.sort((a, b) => a.start - b.start || a.subject.localeCompare(b.subject, 'pl'));
  return events;
}

/**
 * Wykrywa różnice między poprzednim a nowym planem dla nadchodzących zajęć.
 */
export function diffSchedules(oldEvents, newEvents, referenceDate = new Date()) {
  if (!oldEvents || !oldEvents.length) return [];

  const cutoff = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const oldUpcoming = oldEvents.filter((e) => e.end >= cutoff);
  const newUpcoming = newEvents.filter((e) => e.end >= cutoff);

  const oldMap = new Map(oldUpcoming.map((e) => [e.uid, e]));
  const newMap = new Map(newUpcoming.map((e) => [e.uid, e]));
  const changes = [];

  for (const [uid, nev] of newMap.entries()) {
    const oev = oldMap.get(uid);
    if (!oev) {
      changes.push({
        kind: 'added',
        dateKey: nev.dateKey,
        text: `Dodano: ${nev.subject} (${nev.dateKey}, ${nev.startHM}–${nev.endHM}${nev.location ? ', ' + nev.location : ', zdalnie'})`
      });
    } else {
      if (oev.location !== nev.location) {
        changes.push({
          kind: 'location',
          dateKey: nev.dateKey,
          text: `Zmiana sali (${nev.dateKey} ${nev.startHM}): ${nev.subject} — ${oev.location || 'zdalnie'} → ${nev.location || 'zdalnie'}`
        });
      }
      if (oev.startHM !== nev.startHM || oev.endHM !== nev.endHM) {
        changes.push({
          kind: 'time',
          dateKey: nev.dateKey,
          text: `Zmiana godzin (${nev.dateKey}): ${nev.subject} — ${oev.startHM}–${oev.endHM} → ${nev.startHM}–${nev.endHM}`
        });
      }
    }
  }

  for (const [uid, oev] of oldMap.entries()) {
    if (!newMap.has(uid)) {
      changes.push({
        kind: 'removed',
        dateKey: oev.dateKey,
        text: `Usunięto/przeniesiono: ${oev.subject} (${oev.dateKey}, ${oev.startHM}–${oev.endHM})`
      });
    }
  }

  return changes;
}

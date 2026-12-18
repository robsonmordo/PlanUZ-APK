export const CONFIG = {
  groupCode: '22BN-AI-ND',
  groupSubtitle: 'Bezpieczeństwo Narodowe • II st. niestacjonarne',
  uzPlanPageUrl: 'https://plan.uz.zgora.pl/grupy_plan.php?ID=31640#details',
  uzIcsDirectUrl: 'https://plan.uz.zgora.pl/grupy_ics.php?ID=31640&KIND=GG&S=0',

  // Domyślny plik ICS w repozytorium (automatycznie aktualizowany przez GitHub Actions co 2 godziny)
  localSyncedIcsUrl: './data/plan.ics',

  // Opcjonalnie: wklej tu adres swojego Cloudflare Workera (np. 'https://plan-uz.twoja-nazwa.workers.dev'),
  // aby pobierać plan bezpośrednio z serwera UZ w chwili otwarcia aplikacji.
  defaultWorkerUrl: '',

  storageKeys: {
    icsCache: 'uz_22bn_ics_raw_v1',
    syncMeta: 'uz_22bn_sync_meta_v1',
    settings: 'uz_22bn_settings_v1',
    pendingDiffs: 'uz_22bn_diffs_v1'
  },

  categoryInfo: {
    W: { label: 'Wykład', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.14)' },
    'Ć': { label: 'Ćwiczenia', color: '#a78bfa', bg: 'rgba(167, 139, 250, 0.14)' },
    L: { label: 'Laboratorium', color: '#34d399', bg: 'rgba(52, 211, 153, 0.14)' },
    P: { label: 'Projekt', color: '#fbbf24', bg: 'rgba(251, 191, 36, 0.14)' },
    S: { label: 'Seminarium', color: '#f472b6', bg: 'rgba(244, 114, 182, 0.14)' },
    E: { label: 'Egzamin', color: '#fb7185', bg: 'rgba(251, 113, 133, 0.20)' }
  }
};

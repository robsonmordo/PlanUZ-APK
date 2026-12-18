/**
 * Opcjonalny, darmowy pośrednik (Cloudflare Worker) omijający blokadę CORS.
 * Jeśli chcesz pobierać plan bezpośrednio z plan.uz.zgora.pl w momencie otwarcia aplikacji:
 * 1. Wejdź na https://dash.cloudflare.com -> Workers & Pages -> Create Worker
 * 2. Wklej poniższy kod i kliknij Deploy.
 * 3. Otrzymany adres (https://...workers.dev) wklej w aplikacji w Ustawieniach (⚙)
 *    lub na stałe w pliku js/config.js (pole defaultWorkerUrl).
 */

export default {
  async fetch(request) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    const targetUrl = 'https://plan.uz.zgora.pl/grupy_ics.php?ID=31640&KIND=GG&S=0';

    try {
      const response = await fetch(targetUrl, {
        headers: { 'User-Agent': 'PlanUZ-22BN/1.0' },
        cf: { cacheTtl: 0, cacheEverything: false }
      });

      if (!response.ok) {
        return new Response('Błąd pobierania planu z serwera UZ', {
          status: response.status,
          headers: corsHeaders
        });
      }

      const icsText = await response.text();

      return new Response(icsText, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'text/calendar; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate'
        }
      });
    } catch (err) {
      return new Response('Błąd połączenia: ' + err.message, {
        status: 502,
        headers: corsHeaders
      });
    }
  }
};

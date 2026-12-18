# Plan zajęć UZ — 22BN-AI-ND (Android APK + PWA)

Kompletna aplikacja z planem zajęć grupy **22BN-AI-ND** (Uniwersytet Zielonogórski), odliczaniem na żywo, wykrywaniem zmian oraz interaktywną mapą Kampusu A z pulsującym konturem budynku.

## Funkcje aplikacji
- **Odliczanie na żywo:** czas do rozpoczęcia zajęć lub pasek postępu trwającego bloku z podglądem przerwy i następnej sali.
- **Pobieranie planu prosto z UZ (w APK):** aplikacja Android korzysta z natywnego `CapacitorHttp` (bez blokady CORS), więc przy każdym uruchomieniu sama sprawdza najświeższy plik `.ics` z `plan.uz.zgora.pl` i pokazuje żółty baner, jeśli zmieniła się sala lub godzina.
- **Interaktywna mapa Kampusu A:** wyczyszczona mapa z precyzyjnymi konturami SVG wszystkich 25 budynków, animacją pulsowania/radaru, obsługą powiększania (pinch-to-zoom) i przyciskiem **Prowadź** w Google Maps.
- **Filtr promotora:** w Ustawieniach (⚙) wybierasz swojego promotora, aby ukryć nakładające się seminaria pozostałych prowadzących.
- **Tryb offline:** działa bez internetu z ostatniej zapisanej kopii planu.

## Jak zbudować plik APK na GitHubie
1. Wrzuć zawartość tego archiwum do pustego repozytorium na GitHubie (upewnij się, że w głównym folderze są `package.json`, `capacitor.config.json`, `index.html`, a w `.github/workflows/` są `build-apk.yml` i `sync-plan.yml`).
2. Wejdź w zakładkę **Actions** → **Buduj aplikację Android (APK)** → **Run workflow → Run workflow**.
3. Po ok. 2–3 minutach kliknij zakończone zadanie, zjedź na dół do **Artifacts** i pobierz **`Plan-UZ-22BN-APK`**.
4. Rozpakuj archiwum i zainstaluj plik **`Plan-UZ-22BN.apk`** na telefonie z Androidem.

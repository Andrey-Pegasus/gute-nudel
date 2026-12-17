# Gute Nudel

Haushalts-App für zwei: regelmäßige und spontane Aufgaben, Einkaufsliste und ein Verlauf,
wer was wann erledigt hat. Läuft als Web-App (PWA) auf iPhone und Android.

## Lokal ausprobieren

```bash
npm install
npm run dev
```

Ohne Supabase-Zugangsdaten läuft die App im **Testmodus**: Daten liegen nur im Browser dieses Geräts.

## Supabase einrichten (Sync zwischen beiden Handys)

1. Auf [supabase.com](https://supabase.com) ein kostenloses Projekt anlegen (Region z. B. Frankfurt).
2. Im Dashboard **SQL Editor** öffnen, den Inhalt von `supabase/schema.sql` einfügen und ausführen.
3. Unter **Authentication → Sign In / Providers → Email** „Confirm email“ ausschalten
   (sonst müsst ihr beide erst eine Bestätigungsmail anklicken).
4. Unter **Project Settings → API** die *Project URL* und den *anon public key* kopieren.
5. `.env.example` nach `.env.local` kopieren und beide Werte eintragen.
6. App starten, beide registrieren sich einmal mit E-Mail und Passwort.
7. **Wichtig:** Danach unter **Authentication → Sign In / Providers** „Allow new users to sign up“
   ausschalten. Jeder angemeldete Nutzer sieht den gemeinsamen Haushalt – so bleibt er bei euch beiden.

## Auf die Handys bringen

Die App muss unter einer HTTPS-Adresse erreichbar sein. `npm run build` erzeugt den Ordner `dist/`,
der sich bei jedem Static-Hoster hochladen lässt (Netlify, Vercel, Cloudflare Pages, GitHub Pages).
Die beiden `VITE_…`-Werte müssen beim Build gesetzt sein.

- **iPhone:** Adresse in Safari öffnen → Teilen → „Zum Home-Bildschirm“.
- **Pixel:** Adresse in Chrome öffnen → Menü ⋮ → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“.

## Aufbau

- `src/App.tsx` – Oberfläche (Aufgaben, Einkauf, Verlauf, Anmeldung)
- `src/store.ts` – Datenzugriff: Supabase oder lokaler Testmodus
- `supabase/schema.sql` – Tabellen und Zugriffsregeln
- `public/` – Manifest, Icons, Service Worker

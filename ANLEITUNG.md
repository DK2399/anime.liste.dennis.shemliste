# Anime & Manga Liste (mit automatischem GitHub-Radar)

Mit diesem Paket läuft deine Anime-Liste kostenlos auf **GitHub Pages** und **GitHub Actions** prüft jeden Tag automatisch im Hintergrund alle 60 Animes auf neue Fortsetzungen. Beim Öffnen der Seite lädt alles sofort – ohne Wartezeit!

## Einrichtung in 5 Schritten

1. **Neues Repository auf GitHub erstellen**
   - Gehe auf [github.com/new](https://github.com/new), vergib einen Namen (z. B. `anime-liste`), wähle **Public** und klicke auf **Create repository**.

2. **Dateien aus diesem Paket hochladen**
   - Entpacke diese ZIP-Datei auf deinem PC.
   - Lade alle Dateien und Ordner (`index.html`, `radar-cache.json`, `scripts/update-radar.mjs` und `.github/workflows/update-radar.yml`) in das Hauptverzeichnis deines Repositories hoch (wichtig: die Ordnerstruktur `.github/workflows/...` und `scripts/...` muss erhalten bleiben!).
   - *Tipp:* Wenn du über den Browser hochlädst („uploading an existing file“), ziehe einfach den kompletten entpackten Inhalt inkl. der Ordner `.github` und `scripts` in das Upload-Feld.

3. **GitHub Pages aktivieren**
   - Gehe im Repository auf **Settings → Pages**.
   - Wähle unter *Build and deployment* → *Branch*: **`main`** und **`/ (root)`**, dann **Save**.
   - Nach ca. 1 Minute ist deine Seite unter `https://DEIN-NAME.github.io/anime-liste/` erreichbar.

4. **Ersten automatischen Scan starten**
   - Gehe oben im Repository auf den Tab **Actions**.
   - Klicke links auf **Anime Fortsetzungen-Radar aktualisieren** und rechts auf **Run workflow**.
   - Nach ca. 2 Minuten erstellt der GitHub-Server automatisch deine fertige `radar-cache.json`. Ab jetzt passiert das jeden Tag um 04:00 Uhr UTC vollautomatisch!

5. **Später neue Animes hinzufügen**
   - Füge neue Animes wie gewohnt direkt auf deiner Seite hinzu.
   - Klicke danach auf **Import / Backup → Fertige index.html herunterladen** und ersetze die `index.html` in deinem GitHub-Repository.
   - Durch das Hochladen startet der GitHub-Server automatisch einen neuen Scan für deine aktualisierte Liste.

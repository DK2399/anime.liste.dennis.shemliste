name: Anime Fortsetzungen-Radar aktualisieren

on:
  schedule:
    # Läuft automatisch jeden Tag um 04:00 Uhr UTC (05:00/06:00 Uhr deutscher Zeit)
    - cron: '0 4 * * *'
  push:
    # Läuft auch sofort, wenn du eine neue index.html hochlädst
    paths:
      - 'index.html'
      - 'scripts/update-radar.mjs'
  workflow_dispatch:
    # Ermöglicht manuelles Starten per Knopfdruck im "Actions"-Tab

permissions:
  contents: write

jobs:
  update-radar:
    runs-on: ubuntu-latest
    steps:
      - name: Repository auschecken
        uses: actions/checkout@v4

      - name: Node.js einrichten
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: AniList-Scan ausführen
        run: node scripts/update-radar.mjs

      - name: Aktualisierte radar-cache.json speichern
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add radar-cache.json
          if git diff --cached --quiet; then
            echo "Keine Änderungen in radar-cache.json."
          else
            git commit -m "Auto-Update: AniList Fortsetzungen-Radar"
            git push
          fi

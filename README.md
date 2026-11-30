# MadBasen 📸🍽️

Tag et billede af din mad – AI'en finder retterne og regner kalorier, protein, kulhydrat og fedt ud.

- **App:** `index.html` (single-file, GitHub Pages)
- **AI-server:** `worker/` (Cloudflare Worker med Workers AI – ingen API-nøgler)

## Opsætning
1. **GitHub Pages:** Settings → Pages → Branch `main`, folder `/ (root)`.
2. **Worker:** Cloudflare → Workers & Pages → Create → Import a repository → vælg `madbasen`, sæt *Root directory* til `worker`. Navnet bliver `madbasen-ai`.
3. Åbn appen → Profil → "Test forbindelse".

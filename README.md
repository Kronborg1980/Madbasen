# MadBasen 📸🍽️

Tag et billede af din mad – AI'en finder retterne og regner kalorier, protein, kulhydrat og fedt ud.

- **App:** `index.html` (single-file, GitHub Pages)
- **AI-server:** `worker/` (Cloudflare Worker med Workers AI – ingen API-nøgler)

## Funktioner
- 📸 Foto → AI finder retter, gram, kcal og makroer · 🔁 "Ret med AI" hvis den gætter forkert
- ✍️ Skriv hvad du spiste · 🏷️ Stregkode (Open Food Facts) · ⚡ Hurtig kcal · ⭐ Favoritter · ↻ Som i går
- 🍳 Køkkenet: foto af køleskabet → råvarer → 4 sunde opskrifter (▶ YouTube-video, 📖 inspirationsbog, 🍽️ log portion, 📋 indkøbsliste)
- 💧 Vand (glas + 250/500 ml) · 💡 Dagens tip · 🔥 Streak · 🏆 12 trofæer · 📷 Fotodagbog
- 📊 Statistik 7/30/90 dage, makrofordeling · ⚖️ Vægtudvikling med 7-dages trend, tempo, målvægt + ETA og historik
- ☁️ Google-login + Firestore-synk (lokal først, virker offline) · 🟢/🔴 online-prik · 📲 installérbar PWA

### v3
- 💬 Dagens citat · 🤳 Ugebilleder med før/efter-skyder og ▶ afspil rejsen · 🗓️ Månedskalender (ramt/under/over)
- 🤖 AI-coach chat med dine tal · 📋 Ugentligt check-in (reelt forbrug fra logs + vægttrend → nyt mål)
- 🎤 Indtal mad · 🧾 Scan næringsdeklaration · 🛡️ Streak-skjold pr. 7 dage · 📬 Ugens rapport

### v4 – Træning
- 🏋️ 20 hjemmeøvelser uden udstyr med egne animationer · programmer: 7 dage mave, 7 dage ben & balder, 14 dage hele kroppen
- ⚡ Hurtige træninger (morgen, HIIT, kontor, core, stræk) · afspiller der tæller med (dansk stemme), pauser, skærm holdes tændt
- 🔥 Forbrændte kalorier (valgfrit lagt til dagsmålet) · træningsdage i kalenderen · nye trofæer

## Opsætning
1. **GitHub Pages:** Settings → Pages → Branch `main`, folder `/ (root)`.
2. **Worker:** Cloudflare → Workers & Pages → Create → Import a repository → vælg `madbasen`, sæt *Root directory* til `worker`. Navnet bliver `madbasen-ai`.
3. Åbn appen → Profil → "Test forbindelse".

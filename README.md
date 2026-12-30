# Barchoba — GitHub Pages Webes Verzió

100% statikus, szerver nélküli magyar Barchoba játék (219 elem, 62 kérdés, kérdés-gráf, öntanulás `localStorage`-ba, böngészős felolvasás és hangfelismerés).

## Fájlok
- `index.html` — Gyerekbarát, sötét módú felület
- `data.js` — Tudásbázis (219 dolog, 62 kérdés)
- `app.js` — Játéklogika, kérdés-gráf, `audio/` Noémi hang lejátszás + TTS/STT fallback és `localStorage` mentés
- `audio/` — Előre legenerált `hu-HU-NoemiNeural` MP3 hangfájlok (kérdések, tippek, reakciók)

## Feltöltés GitHub Pages-re
1. Hozz létre egy új repót a GitHubon (pl. `barchoba`).
2. Töltsd fel ennek a mappának a tartalmát (`index.html`, `data.js`, `app.js`, `README.md`, `audio/`).
3. A repó **Settings → Pages** menüpontjában válaszd a **Deploy from a branch** → `main` / `/ (root)` opciót.
4. Pár másodperc múlva elérhető lesz a `https://<felhasznalonev>.github.io/barchoba/` címen (HTTPS-sel, így Chrome/Edge alatt a mikrofon is működik mobilon és PC-n!).

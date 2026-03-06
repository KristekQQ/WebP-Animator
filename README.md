# WebP Animator

Webová aplikace pro skládání timeline z obrázků a export do animovaného `WebP`.

## Funkce

- drag and drop nebo upload obrázků do asset knihovny
- časová osa jako pravítko (X = čas) s klipy v sekundách
- každý klip má vlastní `start` a `end` (délku)
- markery `Start` a `End` pro exportní rozsah, posuvné tažením
- drag and drop assetu přímo na časovou osu v konkrétním čase
- manipulace obrázku v klipu (přesun ve stage, scale, rotace, opacity)
- přehrání rozsahu mezi `Start` a `End` (`Play`)
- export do animovaného `WebP` přes `ffmpeg.wasm`

## Spuštění

```bash
npm install
npm run dev
```

Aplikace poběží na URL, kterou vypíše Vite (typicky `http://localhost:5173`).

## Build

```bash
npm run build
npm run preview
```

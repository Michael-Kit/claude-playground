# weather-api

Current weather by city name. Express 5 + TypeScript, data from [Open-Meteo](https://open-meteo.com/) (no API key).
Includes a small web page at `/` (Ukrainian by default, English switch).
The page calls Open-Meteo from the browser (`public/weather.js`, a copy of `src/openMeteo.ts`), so it also works as static files:
it is published on GitHub Pages at https://michael-kit.github.io/claude-playground/.

## Run

Requires Node.js 22+.

```sh
npm install
npm run dev        # watch mode on http://localhost:3000
# or
npm run build && npm start
```

Set `PORT` to use another port. If the port is busy or `PORT` is not a valid port number, the server prints the error and exits with code 1.

Other scripts: `npm test`, `npm run typecheck`.

## API

`GET /weather?city=<name>[&lang=uk|en]`

```sh
curl "http://localhost:3000/weather?city=Kyiv"
```

```json
{ "city": "Kyiv", "country": "Ukraine", "temperature": -1.9, "unit": "C", "observedAt": "2026-12-15T13:30:00.000Z" }
```

| Status | When |
| ------ | ---- |
| 200 | City found. `observedAt` is UTC. |
| 400 | `city` is missing, empty or repeated; `lang` is not `uk` or `en`. |
| 404 | No populated place with exactly this name. |
| 502 | Open-Meteo failed, sent an unexpected response or took longer than 5 s. |

### How a city is found

- Names with Cyrillic letters are searched in Ukrainian, all others in English.
- The first 100 geocoder results are checked. Only existing populated places count: GeoNames `PPL*`, except abandoned, destroyed and historical ones (`PPLQ`, `PPLW`, `PPLH`, `PPLCH`).
- The name must match exactly. Case, Latin diacritics, apostrophe variants (`'`, `’`, `ʼ`), dash variants and repeated spaces are ignored. So `paris` matches `París`, and `Камʼянське` matches `Кам'янське`. The geocoder also returns prefix matches (`Kyev` → `Kyevaluki`, Kenya); these give 404.
- If several places match, the first one wins. Open-Meteo usually lists the largest first, but this is not guaranteed.
- `lang` sets the language of `city` and `country` in the response. Without it, they are in the search language. If the translation call fails, the response keeps the search-language names instead of failing.

### Known limits

- Some old or alternative names lead to the wrong place. For example, `Kiev` finds a village named Kiev in Russia, not Kyiv. This comes from the GeoNames data behind Open-Meteo.
- No caching: each request makes 2–3 calls to Open-Meteo.

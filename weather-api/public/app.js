const STRINGS = {
  uk: {
    pageTitle: "Погода",
    title: "Погода зараз",
    cityLabel: "Місто",
    cityPlaceholder: "Наприклад, Київ",
    submit: "Показати",
    loading: "Завантаження…",
    observed: "Станом на",
    400: "Введіть назву міста.",
    404: "Місто не знайдено.",
    502: "Сервіс погоди зараз недоступний. Спробуйте пізніше.",
    error: "Не вдалося отримати погоду. Спробуйте ще раз.",
  },
  en: {
    pageTitle: "Weather",
    title: "Weather now",
    cityLabel: "City",
    cityPlaceholder: "For example, Kyiv",
    submit: "Show",
    loading: "Loading…",
    observed: "As of",
    400: "Enter a city name.",
    404: "City not found.",
    502: "The weather service is unavailable. Try again later.",
    error: "Could not get the weather. Try again.",
  },
};

// Temperature (°C) -> background colour; values in between are blended.
const SKY_STOPS = [
  [-10, [30, 58, 138]], // dark blue
  [0, [96, 165, 250]], // light blue
  [15, [20, 184, 166]], // teal
  [30, [249, 115, 22]], // orange
];

const $ = (id) => document.getElementById(id);
const form = $("search");
const input = $("city");
const submit = form.querySelector("button[type=submit]");
const els = {
  temperature: $("temperature"),
  place: $("place"),
  observed: $("observed"),
  message: $("message"),
};

let lang = localStorage.getItem("lang") === "en" ? "en" : "uk";
let lastCity = null;
let lastShown = null; // { kind: "weather", data } | { kind: "message", key }
let requestId = 0;

function skyColor(temperature) {
  const first = SKY_STOPS[0];
  const last = SKY_STOPS[SKY_STOPS.length - 1];
  if (temperature <= first[0]) return first[1];
  if (temperature >= last[0]) return last[1];
  for (let i = 1; i < SKY_STOPS.length; i++) {
    const [t1, c1] = SKY_STOPS[i];
    if (temperature <= t1) {
      const [t0, c0] = SKY_STOPS[i - 1];
      const k = (temperature - t0) / (t1 - t0);
      return c0.map((v, j) => Math.round(v + (c1[j] - v) * k));
    }
  }
  return last[1];
}

function show(which) {
  for (const [name, el] of Object.entries(els)) {
    el.hidden = !which.includes(name);
  }
}

function render() {
  if (!lastShown) {
    show([]);
    return;
  }
  const t = STRINGS[lang];
  if (lastShown.kind === "message") {
    els.message.textContent = t[lastShown.key];
    show(["message"]);
    return;
  }
  const { city, country, temperature, observedAt } = lastShown.data;
  const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(temperature);
  const time = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(observedAt),
  );
  els.temperature.textContent = `${number}°C`;
  els.place.textContent = country ? `${city}, ${country}` : city;
  els.observed.textContent = `${t.observed} ${time}`;
  show(["temperature", "place", "observed"]);
}

function applyLanguage() {
  const t = STRINGS[lang];
  document.documentElement.lang = lang;
  document.title = t.pageTitle;
  for (const el of document.querySelectorAll("[data-i18n]")) {
    el.textContent = t[el.dataset.i18n];
  }
  for (const el of document.querySelectorAll("[data-i18n-placeholder]")) {
    el.placeholder = t[el.dataset.i18nPlaceholder];
  }
  for (const button of document.querySelectorAll("[data-lang]")) {
    button.setAttribute("aria-pressed", String(button.dataset.lang === lang));
  }
  if (submit.disabled) submit.textContent = t.loading;
  render();
}

async function load(city) {
  const id = ++requestId;
  lastCity = city;
  submit.disabled = true;
  submit.textContent = STRINGS[lang].loading;
  let shown;
  try {
    const params = new URLSearchParams({ city, lang });
    const response = await fetch(`/weather?${params}`);
    if (response.ok) {
      shown = { kind: "weather", data: await response.json() };
    } else {
      const key = [400, 404, 502].includes(response.status) ? response.status : "error";
      shown = { kind: "message", key };
    }
  } catch {
    shown = { kind: "message", key: "error" };
  }
  // Only the latest request may change the page: checked after every await
  // above, so an older response finishing late cannot overwrite a newer one.
  if (id !== requestId) return;

  lastShown = shown;
  if (shown.kind === "weather") {
    const sky = skyColor(shown.data.temperature);
    document.documentElement.style.setProperty("--sky", `rgb(${sky})`);
  }
  submit.disabled = false;
  submit.textContent = STRINGS[lang].submit;
  render();
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const city = input.value.trim();
  if (city) load(city);
});

for (const button of document.querySelectorAll("[data-lang]")) {
  button.addEventListener("click", () => {
    if (button.dataset.lang === lang) return;
    lang = button.dataset.lang;
    localStorage.setItem("lang", lang);
    applyLanguage();
    // Refetch so the city and country names come back in the new language:
    // for a shown result, and for one still loading in the old language.
    const loading = submit.disabled;
    if (lastCity && (loading || lastShown?.kind === "weather")) load(lastCity);
  });
}

applyLanguage();

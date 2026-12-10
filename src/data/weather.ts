import type { FileAdapter } from '../platform';
import { region } from './region';
import type { Settings } from './settings';

/** Weather from Open-Meteo, which needs no account. It's only told the coordinates of the chosen city. */

export interface WeatherPlace {
  name: string;
  region: string;
  latitude: number;
  longitude: number;
}
export interface DayForecast {
  /** "2026-12-08" */
  date: string;
  code: number;
  high: number;
  low: number;
  rainChance: number | null;
}
export interface Weather {
  temperature: number;
  feelsLike: number;
  code: number;
  isDay: boolean;
  wind: number | null;
  fahrenheit: boolean;
  days: DayForecast[];
  place: string;
  fetchedAt: number;
}

export const placeLabel = (p: WeatherPlace): string => (p.region ? `${p.name}, ${p.region}` : p.name);

/** Words and a symbol for a WMO weather code. */
export function describeWeather(code: number, isDay = true): [text: string, emoji: string] {
  switch (code) {
    case 0: return ['Clear', isDay ? '☀️' : '🌙'];
    case 1: return ['Mostly clear', isDay ? '🌤️' : '🌙'];
    case 2: return ['Partly cloudy', isDay ? '⛅' : '☁️'];
    case 3: return ['Cloudy', '☁️'];
    case 45: case 48: return ['Fog', '🌫️'];
    case 51: case 53: case 55: return ['Drizzle', '🌦️'];
    case 56: case 57: return ['Freezing drizzle', '🌧️'];
    case 61: return ['Light rain', '🌦️'];
    case 63: return ['Rain', '🌧️'];
    case 65: return ['Heavy rain', '🌧️'];
    case 66: case 67: return ['Freezing rain', '🌧️'];
    case 71: return ['Light snow', '🌨️'];
    case 73: return ['Snow', '🌨️'];
    case 75: return ['Heavy snow', '❄️'];
    case 77: return ['Snow grains', '🌨️'];
    case 80: case 81: return ['Showers', '🌦️'];
    case 82: return ['Heavy showers', '⛈️'];
    case 85: case 86: return ['Snow showers', '🌨️'];
    case 95: return ['Thunderstorms', '⛈️'];
    case 96: case 99: return ['Storms with hail', '⛈️'];
    default: return ['Unknown', '🌡️'];
  }
}

interface Forecast {
  current?: { temperature_2m?: number; apparent_temperature?: number; weather_code?: number; is_day?: number; wind_speed_10m?: number };
  daily?: { time?: string[]; weather_code?: (number | null)[]; temperature_2m_max?: (number | null)[]; temperature_2m_min?: (number | null)[]; precipitation_probability_max?: (number | null)[] };
}

/** Null when the essentials are missing. */
export function parseForecast({ current, daily }: Forecast, fahrenheit: boolean, place: string, now: number): Weather | null {
  const temperature = current?.temperature_2m;
  if (typeof temperature !== 'number') return null;
  return {
    temperature, feelsLike: current!.apparent_temperature ?? temperature, code: current!.weather_code ?? -1, isDay: (current!.is_day ?? 1) === 1,
    wind: current!.wind_speed_10m ?? null, fahrenheit, place, fetchedAt: now,
    days: (daily?.time ?? []).flatMap((date, i) => {
      const [high, low] = [daily!.temperature_2m_max?.[i], daily!.temperature_2m_min?.[i]];
      return high == null || low == null ? [] : [{ date, code: daily!.weather_code?.[i] ?? -1, high, low, rainChance: daily!.precipitation_probability_max?.[i] ?? null }];
    }),
  };
}

interface Found {
  results?: { name: string; latitude: number; longitude: number; admin1?: string; country?: string; country_code?: string }[];
}
export const parsePlaces = ({ results = [] }: Found): WeatherPlace[] =>
  results.map((r) => ({
    name: r.name, latitude: r.latitude, longitude: r.longitude,
    region: r.country_code === 'US' && r.admin1 ? r.admin1 : [r.admin1, r.country].filter(Boolean).join(', '),
  }));

async function get<T>(url: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(10_000), credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    throw new Error("Couldn't update the weather. Check your connection.");
  }
  if (!response.ok) throw new Error('The weather service is unavailable right now.');
  return (await response.json()) as T;
}

export async function searchPlaces(query: string): Promise<WeatherPlace[]> {
  if (query.trim().length < 2) return [];
  const params = new URLSearchParams({ name: query.trim(), count: '8', language: navigator.language.split('-')[0] || 'en', format: 'json' });
  return parsePlaces(await get<Found>(`https://geocoding-api.open-meteo.com/v1/search?${params}`));
}

export const usesFahrenheit = (settings: Settings): boolean => settings.get('weather_fahrenheit') ?? ['US', 'LR', 'MM', 'BS', 'BZ', 'KY', 'PW', 'FM', 'MH'].includes(region());

/** The chosen city. The Kotlin app could also follow the phone, which this app can't. */
export function chosenPlace(settings: Settings): WeatherPlace | null {
  if (settings.get('weather_mode') !== 'CITY') return null;
  try {
    const place = JSON.parse(settings.get('weather_place') ?? '') as WeatherPlace;
    return typeof place.latitude === 'number' && typeof place.longitude === 'number' ? place : null;
  } catch {
    return null;
  }
}

const CACHE = 'cache/weather.json';
const MAX_AGE = 20 * 60_000;

/** The last forecast for this place, however old, to show at once and offline. */
export async function savedWeather(files: FileAdapter, place: WeatherPlace, fahrenheit: boolean): Promise<Weather | null> {
  try {
    if (!(await files.list('cache')).includes('weather.json')) return null;
    const saved = JSON.parse(new TextDecoder().decode(await files.read(CACHE))) as Weather;
    return saved.place === placeLabel(place) && saved.fahrenheit === fahrenheit ? saved : null;
  } catch {
    return null;
  }
}
export const isFresh = (w: Weather, now = Date.now()): boolean => now - w.fetchedAt < MAX_AGE;

export async function fetchWeather(files: FileAdapter, place: WeatherPlace, fahrenheit: boolean): Promise<Weather> {
  const params = new URLSearchParams({
    latitude: place.latitude.toFixed(4), longitude: place.longitude.toFixed(4),
    current: 'temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'auto', forecast_days: '6', wind_speed_unit: fahrenheit ? 'mph' : 'kmh', temperature_unit: fahrenheit ? 'fahrenheit' : 'celsius',
  });
  const weather = parseForecast(await get<Forecast>(`https://api.open-meteo.com/v1/forecast?${params}`), fahrenheit, placeLabel(place), Date.now());
  if (!weather) throw new Error('The weather service sent something unexpected. Try again later.');
  await files.write(CACHE, new TextEncoder().encode(JSON.stringify(weather)));
  return weather;
}

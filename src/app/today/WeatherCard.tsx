import { useCallback, useEffect, useState } from 'react';
import { chosenPlace, describeWeather, fetchWeather, isFresh, placeLabel, savedWeather, searchPlaces, usesFahrenheit, type Weather, type WeatherPlace } from '../../data/weather';
import { fromDateInput, startOfDay } from '../../data/dates';
import { messageOf } from '../messageOf';
import { useDebounced, useNow, useSession } from '../session';
import { report, run, show } from '../ui/host';
import { Button, Drawer, IconButton } from '../ui/overlays';
import { Choices, rowClass } from '../ui/parts';

const degrees = (value: number) => `${Math.round(value)}°`;

/** `onChange` runs after the choices in settings changed. */
export function WeatherCard({ onChange }: { onChange: () => void }) {
  const { platform, settings } = useSession();
  const now = useNow();
  const fahrenheit = usesFahrenheit(settings);
  const place = chosenPlace(settings);
  const key = place && JSON.stringify(place);
  const [weather, setWeather] = useState<Weather | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(
    async (show: (w: Weather) => void) => {
      const at = key && (JSON.parse(key) as WeatherPlace);
      if (!at) return;
      const saved = await savedWeather(platform.files, at, fahrenheit);
      if (saved) show(saved);
      if (!saved || !isFresh(saved)) show(await fetchWeather(platform.files, at, fahrenheit));
    },
    [platform, key, fahrenheit],
  );
  useEffect(() => {
    let current = true;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      load((w) => {
        if (!current) return;
        setWeather(w);
        setProblem(null);
      }).catch((error: unknown) => current && setProblem(messageOf(error)));
    };
    refresh();
    const timer = setInterval(refresh, 20 * 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      current = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);

  const choose = () => show((close) => <WeatherChoices close={close} onChange={onChange} />);
  if (!place) {
    return (
      <div className="flex items-center gap-3 rounded-card bg-card py-4 pr-3 pl-5">
        <p className="min-w-0 flex-1 text-on-surface-variant">Choose a city to see its weather here.</p>
        <Button kind="soft" onClick={choose}>Choose a city</Button>
      </div>
    );
  }
  const shown = weather?.place === placeLabel(place) && weather.fahrenheit === fahrenheit ? weather : null;
  const [text, emoji] = describeWeather(shown?.code ?? -1, shown?.isDay);
  const today = startOfDay(now);
  const days = (shown?.days ?? []).filter((d) => (fromDateInput(d.date) ?? 0) >= today).slice(0, 5);
  return (
    <div className="rounded-card bg-card px-5 py-4">
      <div className="flex items-center gap-4">
        {shown ? (
          <>
            <span aria-hidden className="text-[40px] leading-none">{emoji}</span>
            <span className="text-[34px] leading-none font-semibold tracking-tight">{degrees(shown.temperature)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{text}</span>
              <span className="block truncate text-sm text-on-surface-variant">Feels like {degrees(shown.feelsLike)}</span>
            </span>
          </>
        ) : (
          <span role="status" className="flex-1 py-2 text-on-surface-variant">{problem ?? 'Getting the weather…'}</span>
        )}
        <IconButton icon="settings" label="Weather settings" onClick={choose} className="-mr-2" />
      </div>
      {days.length > 0 && (
        <ol aria-label="Next days" className="mt-4 grid grid-cols-5 text-center text-sm">
          {days.map((d) => {
            const at = fromDateInput(d.date)!;
            return (
              <li key={d.date}>
                <span className="block text-on-surface-variant">{at === today ? 'Today' : new Date(at).toLocaleDateString(undefined, { weekday: 'short' })}</span>
                <span role="img" aria-label={describeWeather(d.code)[0]} className="my-1 block text-xl">{describeWeather(d.code)[1]}</span>
                <span className="block font-medium">{degrees(d.high)}</span>
                <span className="block text-on-surface-variant">{degrees(d.low)}</span>
                {d.rainChance !== null && d.rainChance >= 20 && <span className="block text-[13px] text-on-surface-variant">{d.rainChance}% rain</span>}
              </li>
            );
          })}
        </ol>
      )}
      {shown && (
        <p className="mt-3 text-[13px] text-on-surface-variant">
          {shown.place}
          {problem ? `. ${problem}` : ' · Open-Meteo'}
        </p>
      )}
    </div>
  );
}

function WeatherChoices({ close, onChange }: { close: () => void; onChange: () => void }) {
  const { settings } = useSession();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<WeatherPlace[] | null>(null);
  const [fahrenheit, setFahrenheit] = useState(() => usesFahrenheit(settings));
  const settled = useDebounced(query.trim(), 350);
  const place = chosenPlace(settings);
  useEffect(() => {
    let current = true;
    searchPlaces(settled).then((places) => current && setFound(settled.length < 2 ? null : places), report);
    return () => {
      current = false;
    };
  }, [settled]);
  const pick = (p: WeatherPlace) =>
    run(async () => {
      await settings.set('weather_place', JSON.stringify(p));
      await settings.set('weather_mode', 'CITY');
      onChange();
      close();
    });
  return (
    <Drawer title="Weather" onClose={close}>
      <div className="space-y-4">
        <Choices
          label="Temperature" value={fahrenheit ? 'F' : 'C'} options={[['F', 'Fahrenheit'], ['C', 'Celsius']] as const}
          onChange={(unit) => {
            setFahrenheit(unit === 'F');
            settings.set('weather_fahrenheit', unit === 'F').then(onChange, report);
          }}
        />
        <input className="field" type="search" aria-label="City" placeholder={place ? placeLabel(place) : 'Search for a city'} data-autofocus value={query} onChange={(e) => setQuery(e.target.value)} />
        {found?.length === 0 && <p className="text-center text-on-surface-variant">No city with that name.</p>}
        <div className="-mx-3">
          {found?.map((p) => (
            <button key={`${p.latitude} ${p.longitude}`} type="button" onClick={pick(p)} className={rowClass()}>
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{p.name}</span> <span className="text-on-surface-variant">{p.region}</span>
              </span>
            </button>
          ))}
        </div>
        <p className="text-sm text-on-surface-variant">The weather comes from open-meteo.com, which is told where the city is and nothing else.</p>
      </div>
    </Drawer>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { chosenPlace, describeWeather, fetchWeather, isFresh, placeLabel, savedWeather, searchPlaces, usesFahrenheit, type Weather, type WeatherPlace } from '../../data/weather';
import { fromDateInput, startOfDay } from '../../data/dates';
import { messageOf } from '../messageOf';
import { useDebounced, useNow, useSession } from '../session';
import { report, run, show } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Button, Drawer } from '../ui/overlays';
import { Choices, rowClass } from '../ui/parts';

/** Deep enough for white text in any weather. Nights are the darkest. */
function sky(w: Weather | null): string {
  const [from, to] =
    !w || !w.isDay ? ['#14203f', '#33457c']
    : w.code >= 51 ? ['#22344c', '#46607d']
    : w.code >= 2 ? ['#24385f', '#48659a']
    : ['#173a78', '#2f68b8'];
  return `linear-gradient(135deg, ${from}, ${to})`;
}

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
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (show: (w: Weather) => void, force = false) => {
      const at = key && (JSON.parse(key) as WeatherPlace);
      if (!at) return;
      const saved = await savedWeather(platform.files, at, fahrenheit);
      if (saved) show(saved);
      if (force || !saved || !isFresh(saved)) show(await fetchWeather(platform.files, at, fahrenheit));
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
      <div className="flex items-center gap-3 rounded-3xl py-4 pr-4 pl-5 text-white" style={{ background: sky(null) }}>
        <p className="min-w-0 flex-1">Choose a city to see its weather here.</p>
        <Button kind="soft" onClick={choose}>Choose a city</Button>
      </div>
    );
  }
  const shown = weather?.place === placeLabel(place) && weather.fahrenheit === fahrenheit ? weather : null;
  const [text, emoji] = describeWeather(shown?.code ?? -1, shown?.isDay);
  const today = startOfDay(now);
  const days = (shown?.days ?? []).filter((d) => (fromDateInput(d.date) ?? 0) >= today);
  const current = days.find((d) => fromDateInput(d.date) === today);
  const next = days.filter((d) => d !== current).slice(0, 5);
  const reload = () => {
    setLoading(true);
    load((w) => {
      setWeather(w);
      setProblem(null);
    }, true)
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setLoading(false));
  };
  return (
    <div className="rounded-3xl px-5 py-4 text-white" style={{ background: sky(shown) }}>
      <div className="flex items-center gap-1">
        <button type="button" onClick={choose} title="Weather settings" className="-ml-1 flex min-h-8 min-w-0 flex-1 items-center gap-1 rounded-full text-left text-sm font-semibold focus-visible:outline-white">
          <Icon name="place" size={16} />
          <span className="truncate">{placeLabel(place)}</span>
        </button>
        <button type="button" aria-label="Refresh weather" title="Refresh weather" disabled={loading} onClick={reload} className="-mr-2 grid size-9 shrink-0 place-items-center rounded-full hover:bg-white/15 focus-visible:outline-white">
          <Icon name="refresh" size={18} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      {shown ? (
        <div className="mt-1 flex items-center gap-4">
          <span aria-hidden className="text-[44px] leading-none">{emoji}</span>
          <span className="text-[52px] leading-[60px] font-light">{degrees(shown.temperature)}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{text}</span>
            <span className="block text-[13px] leading-[18px] text-white/90">
              {current && `H ${degrees(current.high)}  L ${degrees(current.low)} · `}Feels {degrees(shown.feelsLike)}
            </span>
            {current?.rainChance ? <span className="block text-[13px] leading-[18px] text-white/90">{current.rainChance}% chance of rain</span> : null}
          </span>
        </div>
      ) : (
        <p role="status" className="py-3 text-white/90">{problem ?? 'Getting the forecast…'}</p>
      )}
      {next.length > 0 && (
        <ol aria-label="Next days" className="mt-2.5 flex justify-between text-center">
          {next.map((d) => (
            <li key={d.date}>
              <span className="block text-xs font-medium text-white/90">{new Date(fromDateInput(d.date)!).toLocaleDateString(undefined, { weekday: 'short' })}</span>
              <span role="img" aria-label={describeWeather(d.code)[0]} className="my-0.5 block text-xl leading-7">{describeWeather(d.code)[1]}</span>
              <span className="block text-xs font-medium">{degrees(d.high)} {degrees(d.low)}</span>
            </li>
          ))}
        </ol>
      )}
      {shown && problem && <p className="mt-1.5 text-xs text-white/85">{problem}</p>}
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

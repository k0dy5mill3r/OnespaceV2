/** Money and distance in the device region's own units, like the Kotlin app: the database stores neither. */

export function region(): string {
  const tag = typeof navigator === 'undefined' ? 'en-US' : navigator.language;
  try {
    return new Intl.Locale(tag).maximize().region ?? 'US';
  } catch {
    return 'US';
  }
}

export const isUS = (): boolean => region() === 'US';

const EURO = 'AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'.split(' ');
const CURRENCIES: Record<string, string> = {
  CA: 'CAD', GB: 'GBP', AU: 'AUD', NZ: 'NZD', JP: 'JPY', IN: 'INR', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK',
  PL: 'PLN', CZ: 'CZK', MX: 'MXN', BR: 'BRL', ZA: 'ZAR', KR: 'KRW', CN: 'CNY', SG: 'SGD',
};

export function formatMoney(cents: number): string {
  const r = region();
  const currency = CURRENCIES[r] ?? (EURO.includes(r) ? 'EUR' : 'USD');
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(cents / 100);
}

/** "1,299.99" uses commas for thousands; "129,99" uses a decimal comma. Null when there's no number. */
export function parseMoney(input: string): number | null {
  let text = input.replace(/[^\d.,]/g, '');
  text = text.includes('.') && text.includes(',') ? text.replaceAll(',', '') : text.replaceAll(',', '.');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const [whole = '', part = ''] = text.split('.');
  return Number(whole) * 100 + Number(part.slice(0, 2).padEnd(2, '0'));
}

/** An amount as someone would type it, or empty. */
export const moneyInput = (cents: number | null): string => (cents === null ? '' : (cents / 100).toFixed(2).replace(/\.00$/, ''));

export const distanceUnit = (country = region()): 'mi' | 'km' =>
  ['US', 'GB', 'LR', 'MM', 'PR', 'VI', 'GU', 'AS', 'MP'].includes(country) ? 'mi' : 'km';

export const formatDistance = (value: number, unit = distanceUnit()): string => `${value.toLocaleString()} ${unit}`;

const CHINA_REGIONS = new Set(['CN', 'HK', 'MO', 'TW']);

export function getCountryCode(request, locals) {
  const cfCountry = locals?.runtime?.cf?.country || request?.cf?.country;
  const headerCountry = request?.headers?.get('cf-ipcountry');
  return String(cfCountry || headerCountry || '').trim().toUpperCase();
}

export function shouldUseChinese(request, cookies, locals) {
  const pref = cookies?.get('lang_pref')?.value;
  if (pref === 'zh') return true;
  if (pref === 'en') return false;
  const country = getCountryCode(request, locals);
  return CHINA_REGIONS.has(country);
}

export const WEATHER_COND = Object.freeze({ SUN: "sun", CLOUD: "cloud", RAIN: "rain", SNOW: "snow" });
export const DEFAULT_WEATHER_CITY = "Seoul";
export const SAMPLE_HOURS = Object.freeze([6, 9, 12, 15, 18, 21]);

const WEATHER_API = Object.freeze({
  GEOCODE_URL: "https://geocoding-api.open-meteo.com/v1/search",
  FORECAST_URL: "https://api.open-meteo.com/v1/forecast",
  TIMEOUT_MS: 8000,
  DAY_HOURS: 24,
});

const WMO_CODE = Object.freeze({ CLEAR_MAX: 1, SNOW_MIN: 71, SNOW_MAX: 77, RAIN_MIN: 51, RAIN_MAX: 67, SHOWER_MIN: 80, SHOWER_MAX: 99 });

function mapWmoCodeToCondition(code) {
  if (code <= WMO_CODE.CLEAR_MAX) return WEATHER_COND.SUN;
  if (code >= WMO_CODE.SNOW_MIN && code <= WMO_CODE.SNOW_MAX) return WEATHER_COND.SNOW;
  if ((code >= WMO_CODE.RAIN_MIN && code <= WMO_CODE.RAIN_MAX) || (code >= WMO_CODE.SHOWER_MIN && code <= WMO_CODE.SHOWER_MAX)) {
    return WEATHER_COND.RAIN;
  }
  return WEATHER_COND.CLOUD;
}

export async function fetchOpenMeteoWeather(cityName, { signal } = {}) {
  const query = (cityName || DEFAULT_WEATHER_CITY).trim() || DEFAULT_WEATHER_CITY;
  const timeout = AbortSignal.timeout(WEATHER_API.TIMEOUT_MS);
  const reqSignal = signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout;

  const geoParams = new URLSearchParams({ name: query, count: "1", language: "ko", format: "json" });
  const geoRes = await fetch(`${WEATHER_API.GEOCODE_URL}?${geoParams}`, { signal: reqSignal });
  if (!geoRes.ok) throw new Error(`도시 검색 실패 (HTTP ${geoRes.status})`);
  const place = (await geoRes.json()).results?.[0];
  if (!place) throw new Error(`도시를 찾을 수 없습니다: ${query}`);

  const wxParams = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    current: "temperature_2m,relative_humidity_2m,weather_code",
    hourly: "temperature_2m,precipitation_probability",
    daily: "temperature_2m_max,temperature_2m_min",
    timezone: "auto",
    forecast_days: "1",
  });
  const wxRes = await fetch(`${WEATHER_API.FORECAST_URL}?${wxParams}`, { signal: reqSignal });
  if (!wxRes.ok) throw new Error(`날씨 조회 실패 (HTTP ${wxRes.status})`);
  const wx = await wxRes.json();

  const temp = Math.round(wx.current.temperature_2m);
  const minT = Math.round(wx.daily.temperature_2m_min[0]);
  const maxT = Math.round(wx.daily.temperature_2m_max[0]);
  const precip = Math.max(...(wx.hourly.precipitation_probability || [0]).slice(0, WEATHER_API.DAY_HOURS));
  const humidity = Math.round(wx.current.relative_humidity_2m);

  return {
    city: (place.name || query).toUpperCase(),
    temp,
    cond: mapWmoCodeToCondition(wx.current.weather_code),
    minmax: `최저 ${minT}°C / 최고 ${maxT}°C`,
    extra: `강수 ${precip}% · 습도 ${humidity}%`,
    hourly: SAMPLE_HOURS.map((h) => ({ label: `${String(h).padStart(2, "0")}h`, temp: Math.round(wx.hourly.temperature_2m[h] ?? temp) })),
  };
}

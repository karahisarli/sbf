// Wind for the simulator: live from Open-Meteo or set by the person. Speeds in knots.
import { tx } from './lang.js';
export const KN = 1.943844;
export const BFT = [1, 4, 7, 11, 17, 22, 28, 34, 41, 48, 56, 64];
export const bft = kn => { const i = BFT.findIndex(v => kn < v); return i < 0 ? 12 : i; };
const ROSE = [['N', 'N'], ['NO', 'NE'], ['O', 'E'], ['SO', 'SE'], ['S', 'S'], ['SW', 'SW'], ['W', 'W'], ['NW', 'NW']];
export const rose = deg => tx(...ROSE[Math.round(deg / 45) % 8]);
/** Lights on the shore: 40 flashes a minute for strong wind, 90 for storm. Derived from the gusts, not an official warning. */
export const warningFor = gustKn => gustKn >= 34 ? 90 : gustKn >= 25 ? 40 : 0;

export async function liveWeather(lat, lon) {
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,temperature_2m&wind_speed_unit=kn&timezone=Europe%2FBerlin`;
  const res = await fetch(u, { signal: AbortSignal.timeout(8000), referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error('weather ' + res.status);
  const c = (await res.json()).current;
  if (![c?.wind_speed_10m, c?.wind_direction_10m, c?.wind_gusts_10m].every(Number.isFinite)) throw new Error('weather data');
  const [h, m] = c.time.slice(11, 16).split(':').map(Number);
  return { dir: c.wind_direction_10m, speed: c.wind_speed_10m, gust: Math.max(c.wind_gusts_10m, c.wind_speed_10m), cloud: (c.cloud_cover ?? 30) / 100, temp: c.temperature_2m, hour: h + m / 60, time: c.time.slice(11, 16) };
}

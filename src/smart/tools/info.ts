// Read-only info tools: calendar, weather (provider data in the DataHub) and the clock.

import { getHub, upcomingEvents } from "../../engine/DataHub";
import type { CalendarData, WeatherData } from "../../types/halo";
import { json, oneOf, type ToolRun } from "./util";

const RANGES = ["today", "tomorrow", "week"] as const;
const DAY = 86_400_000;

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Local "YYYY-MM-DD HH:MM" (or the date alone for all-day events). */
function local(iso: string, dateOnly: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return dateOnly ? date : `${date} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** WMO weather code -> English condition (Open-Meteo). */
function condition(code: number | null): string {
  if (code === null) return "unknown";
  if (code === 0) return "clear";
  if (code === 1) return "mainly clear";
  if (code === 2) return "partly cloudy";
  if (code === 3) return "overcast";
  if (code === 45 || code === 48) return "fog";
  if (code >= 51 && code <= 57) return "drizzle";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95) return "thunderstorm";
  return "unknown";
}

export const infoTools = {
  get_calendar: async (args) => {
    const range = oneOf(args, "range", RANGES) ?? "today";
    const calendar = getHub().providers.calendar;
    if (!(calendar?.data as CalendarData | null | undefined)?.events) {
      return calendar?.status === "unconfigured" || !calendar ? "No calendar is connected in Halo." : "Calendar events are not available right now.";
    }
    const now = Date.now();
    const today = startOfDay(now);
    const [from, to] = range === "today" ? [now, today + DAY] : range === "tomorrow" ? [today + DAY, today + 2 * DAY] : [now, now + 7 * DAY];
    const events = upcomingEvents(now)
      .map((u) => u.event)
      .filter((e) => {
        const start = new Date(e.start).getTime();
        const end = new Date(e.end).getTime();
        return start < to && end > from;
      })
      .map((e) => ({
        title: e.title,
        start: local(e.start, e.allDay),
        end: e.allDay ? undefined : local(e.end, false),
        allDay: e.allDay || undefined,
        location: e.location ?? undefined,
      }));
    if (!events.length) return `No events ${range === "week" ? "in the next 7 days" : range === "today" ? "for the rest of today" : "tomorrow"}.`;
    return json(events);
  },

  get_weather: async () => {
    const weather = getHub().providers.weather;
    const w = weather?.data as WeatherData | null | undefined;
    if (!w) return weather?.status === "unconfigured" || !weather ? "Weather is not set up in Halo (no city configured)." : "Weather is not available right now.";
    const unit = `°${w.unit}`;
    return json({
      city: w.city,
      unit,
      now: w.current,
      condition: condition(w.code),
      high: w.high,
      low: w.low,
      nextHours: w.hourly.slice(0, 6).map((h) => ({ time: h.time.slice(11, 16) || h.time, temp: h.temp, condition: condition(h.code), precipMm: h.precip ?? undefined })),
      nextDays: w.daily?.slice(1, 4).map((d) => ({ date: d.date, high: d.high, low: d.low, condition: condition(d.code) })),
    });
  },

  get_datetime: async () => {
    const now = new Date();
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const offset = -now.getTimezoneOffset();
    const sign = offset >= 0 ? "+" : "-";
    const p = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, "0");
    return json({
      local: `${local(now.toISOString(), false)}:${p(now.getSeconds())}`,
      weekday: now.toLocaleDateString("en-US", { weekday: "long" }),
      timeZone: tz,
      utcOffset: `${sign}${p(offset / 60)}:${p(offset % 60)}`,
      iso: now.toISOString(),
    });
  },
} satisfies Record<string, ToolRun>;

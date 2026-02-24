import datetime
import re
from typing import Optional

import requests


def _now_iso() -> str:
    return datetime.datetime.utcnow().replace(microsecond=0).isoformat() + "Z"


def _extract_city(query: str) -> Optional[str]:
    q = query.lower()
    # Russian: "погода в <city>" / "погода <city>".
    m = re.search(r"погода\s+в\s+([\w\-\s]+)$", q)
    if m:
        return m.group(1).strip().title()
    m = re.search(r"погода\s+([\w\-\s]+)$", q)
    if m:
        return m.group(1).strip().title()
    # Common Kazakhstan cities
    for city in ["Астана", "Алматы", "Шымкент", "Караганда", "Кызылорда"]:
        if city.lower() in q:
            return city
    return None


def _fetch_usd_kzt() -> Optional[float]:
    # Free, no-key endpoint.
    url = "https://open.er-api.com/v6/latest/USD"
    r = requests.get(url, timeout=6)
    if r.status_code != 200:
        return None
    js = r.json()
    rates = js.get("rates") or {}
    rate = rates.get("KZT")
    return float(rate) if rate is not None else None


def _fetch_weather(city: str, lang: str = "ru") -> Optional[str]:
    # Geocode
    geo_url = "https://geocoding-api.open-meteo.com/v1/search"
    geo = requests.get(
        geo_url,
        params={"name": city, "count": 1, "language": lang, "format": "json"},
        timeout=6,
    )
    if geo.status_code != 200:
        return None
    gjs = geo.json()
    res = (gjs.get("results") or [])
    if not res:
        return None
    lat = res[0].get("latitude")
    lon = res[0].get("longitude")
    tz = res[0].get("timezone") or "auto"
    if lat is None or lon is None:
        return None

    forecast_url = "https://api.open-meteo.com/v1/forecast"
    fc = requests.get(
        forecast_url,
        params={
            "latitude": lat,
            "longitude": lon,
            "timezone": tz,
            "current": "temperature_2m,relative_humidity_2m,wind_speed_10m",
        },
        timeout=6,
    )
    if fc.status_code != 200:
        return None
    fjs = fc.json()
    cur = fjs.get("current") or {}
    t = cur.get("temperature_2m")
    h = cur.get("relative_humidity_2m")
    w = cur.get("wind_speed_10m")
    parts = []
    if t is not None:
        parts.append(f"{t}°C")
    if h is not None:
        parts.append(f"влажн. {h}%")
    if w is not None:
        parts.append(f"ветер {w} м/с")
    if not parts:
        return None
    return ", ".join(parts)


def build_live_context(query: str, language: str) -> str:
    """Fetch small pieces of live context for common questions.

    Returns a short multi-line string or empty string.
    Must be safe to call inside request handlers (timeouts + errors handled).
    """

    q = (query or "").strip()
    if not q:
        return ""
    ql = q.lower()
    out = []

    # FX rates
    if ("курс" in ql or "rate" in ql) and ("доллар" in ql or "usd" in ql):
        try:
            kzt = _fetch_usd_kzt()
            if kzt is not None:
                out.append(
                    f"FX (live): 1 USD ≈ {kzt:.2f} KZT. Источник: open.er-api.com. Время: {_now_iso()}."
                )
        except Exception:
            pass

    # Weather
    if "погода" in ql or "weather" in ql:
        try:
            lang = "ru" if ("russian" in language.lower() or "ru" in language.lower()) else "en"
            city = _extract_city(q) or "Астана"
            weather = _fetch_weather(city, lang=lang)
            if weather:
                out.append(
                    f"Погода (live): {city}: {weather}. Источник: open-meteo.com. Время: {_now_iso()}."
                )
        except Exception:
            pass

    return "\n".join(out)

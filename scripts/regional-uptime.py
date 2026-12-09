#!/usr/bin/env python3
"""Read-only, unauthenticated regional HTTPS checks; no customer data."""
import concurrent.futures
import json
import os
import re
import time
import urllib.request
import urllib.error

API = "https://api.globalping.io/v1/measurements"
TARGETS = {
    "Vercel": ("vanta-nu.vercel.app", "/login"),
    "Railway frontend": ("vanta-frontend-production-26cc360d.up.railway.app", "/login"),
    "Railway API": ("vanta-production-7f6d.up.railway.app", "/health/live"),
}
COUNTRIES = ("NG", "ZA", "GB", "US", "IN", "SG")

def request(url, payload=None):
    headers = {"Accept": "application/json", "User-Agent": "VANTA-regional-uptime/1.0"}
    token = os.environ.get("GLOBALPING_TOKEN")
    if token:
        headers["Authorization"] = "Bearer " + token
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode()
    with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=headers), timeout=15) as response:
        return json.load(response)

def check(label, host, path, country):
    try:
        result = request(API, {"type": "http", "target": host, "locations": [{"country": country, "limit": 1}],
                               "measurementOptions": {"protocol": "HTTPS", "request": {"method": "GET", "path": path}}})
        mid = result.get("id", "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", mid):
            return (label, country, "UNKNOWN", "invalid measurement ID")
        for _ in range(15):
            time.sleep(2)
            result = request(API + "/" + mid)
            if result.get("status") != "in-progress":
                break
        if result.get("status") != "finished":
            return (label, country, "UNKNOWN", "measurement incomplete")
        rows = [r for r in result.get("results", []) if r.get("probe", {}).get("country") == country]
        if not rows:
            return (label, country, "UNKNOWN", "no matching regional probe")
        probe = rows[0].get("result", {})
        code = probe.get("statusCode")
        if probe.get("status") == "offline":
            return (label, country, "UNKNOWN", "probe offline")
        if probe.get("status") == "finished" and isinstance(code, int) and 200 <= code < 300:
            return (label, country, "OK", f"HTTP {code}")
        if probe.get("status") in ("finished", "failed"):
            return (label, country, "FAIL", f"HTTP {code}" if isinstance(code, int) else "HTTPS request failed")
        return (label, country, "UNKNOWN", "unrecognized result")
    except urllib.error.HTTPError as exc:
        return (label, country, "UNKNOWN", f"monitor provider HTTP {exc.code}")
    except Exception:
        return (label, country, "UNKNOWN", "monitor unavailable")

def main():
    tasks = [(label, host, path, country) for label, (host, path) in TARGETS.items() for country in COUNTRIES]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        rows = list(pool.map(lambda args: check(*args), tasks))
    lines = ["| Target | Probe country | Status | Detail |", "|---|---|---|---|"]
    for label, country, status, detail in rows:
        lines.append(f"| {label} | {country} | {status} | {detail} |")
    report = "\n".join(lines)
    print(report)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as out:
            out.write(report + "\n")
    # An unknown probe is not evidence of downtime, but coverage failures
    # must also be visible rather than silently passing a check.
    return int(any(row[2] != "OK" for row in rows))

if __name__ == "__main__":
    raise SystemExit(main())

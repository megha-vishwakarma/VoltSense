# VoltSense - EV Battery Intelligence & Charging Optimisation (prototype)

## Run
    python -m venv .venv
    source .venv/bin/activate          # Windows: .venv\Scripts\activate
    pip install -r requirements.txt
    uvicorn app.main:app --reload

Open http://127.0.0.1:8000 (interactive API docs: /docs). Run tests with `python -m pytest`.

## Real charging stations
1. Sign in at https://openchargemap.org, then My Profile > My Apps, and create a free API key.
2. Copy `.env.example` to `.env`, set `OCM_API_KEY`, restart the server.

Without a key the app shows fictional "Demo Charge Hub" stations, labelled as simulated.

## Features
| Requirement | Where |
|---|---|
| Temperature, voltage, cycle analysis | Battery health tab, `app/battery.py` |
| State of health (SOH) | Coulomb counting + internal resistance + cycle-fade model |
| Charging requirement prediction | Demand forecast tab, `app/charging.py` |
| Charging station API | Open Charge Map, `app/providers.py` |
| Route and range based recommendations | Trip tab, `app/planner.py` (map: Leaflet + OpenStreetMap, routing: OSRM) |

Advanced: thermal and cell-imbalance alerts, safety score, remaining-life projection, live WebSocket
stream, CSV upload, multi-stop planning with charge taper, range effects of speed/temperature/AC/load,
off-peak charging scheduler, printable report.

## CSV format
Columns: `t` (seconds), `voltage` (pack V), `current` (A, positive = discharging), `temperature` (°C),
`soc` (%), optional `cell_min`, `cell_max` (V). See `sample_telemetry.csv`.
Choose the matching vehicle before uploading.

## How it works
- **SOH** = weighted mix of measured capacity (65%), resistance (15%) and cycle model (20%),
  re-weighted if a part cannot be measured from the data.
- **Remaining life** extrapolates fade against the square root of cycles down to 80% SOH.
- **Station score** = progress along the leg (40), power (30), short detour (15), availability (15).

## Limits (mention these in your demo)
- Telemetry is simulated by the same kind of model that analyses it, so matching SOH values show the
  code is consistent, not that it is accurate on real batteries.
- Vehicle specs, thresholds and tariffs are illustrative.
- Open Charge Map gives operational status, not live free plugs. That needs a charging network or OCPI feed.
- Range ignores elevation and traffic.
- The public OSRM and OpenStreetMap tile servers are for light use only. Use a paid or self-hosted
  provider in production. If the router fails, distance is estimated and labelled.
- To use Google Maps instead, replace the Leaflet code in `static/app.js` (needs a billed API key).

## Next steps
Train SOH/RUL models on public datasets (NASA, CALCE), read real data over OBD-II/CAN,
add elevation-aware range, and add user accounts with stored history.

## Demo
<img width="1280" height="977" alt="ev-dashboard-preview" src="https://github.com/user-attachments/assets/dbb1e97a-faa9-4752-a75d-9d739fbbf8a9" />


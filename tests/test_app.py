import pytest
from fastapi.testclient import TestClient

from app import battery, config, providers
from app.main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    """Tests never touch the internet."""
    monkeypatch.setattr(config, "OCM_API_KEY", "")
    monkeypatch.setattr(config, "OSRM_URL", "http://127.0.0.1:9")
    providers._cache.clear()


@pytest.mark.parametrize("vehicle", config.VEHICLES)
def test_scenarios(vehicle):
    results = {s: client.get(f"/api/analyse?vehicle={vehicle}&scenario={s}").json() for s in battery.SCENARIOS}
    assert results["healthy"]["soh"]["soh"] > results["aged"]["soh"]["soh"]
    assert not results["healthy"]["anomalies"]
    assert any(a["code"].startswith("TEMP") for a in results["overheating"]["anomalies"])
    for name, r in results.items():
        assert abs(r["soh"]["soh"] - battery.SCENARIOS[name]["soh"] * 100) < 6


def test_csv_roundtrip_and_errors():
    text = client.get("/api/sample.csv").text
    assert client.post("/api/analyse/csv", content=text).status_code == 200
    assert client.post("/api/analyse/csv", content="a,b\n1,2").status_code == 400
    assert client.post("/api/analyse/csv", content=text.replace("\n30,", "\nnan,")).status_code == 400
    assert client.post("/api/analyse/csv", content="x" * 2_100_000).status_code == 413


def trip(**extra):
    body = {"start": {"lat": 18.5204, "lon": 73.8567}, "end": {"lat": 19.076, "lon": 72.8777}, **extra}
    return client.post("/api/trip", json=body).json()


def test_trip_plans_stops_above_reserve():
    d = trip(soc=40)
    assert d["plan"]["feasible"] and d["plan"]["stops"]
    assert all(s["arrival_soc"] >= 14.9 for s in d["plan"]["stops"])
    assert d["plan"]["arrival_soc"] >= 14.9
    assert d["route"]["source"].startswith("ESTIMATE")
    assert d["station_source"].startswith("SIMULATED")


def test_trip_direct_and_infeasible():
    assert trip(soc=100)["plan"]["stops"] == []
    assert trip(soc=16)["plan"]["feasible"] is False


def test_schedule():
    d = client.post("/api/schedule", json={"soc": 25, "target": 80, "plug_in_hour": 18, "ready_by_hour": 8}).json()
    assert d["feasible"] and d["smart_cost"] < d["charge_now_cost"]
    assert client.post("/api/schedule", json={"soc": 80, "target": 50}).status_code == 400
    short = client.post("/api/schedule", json={"soc": 0, "target": 100, "plug_in_hour": 7, "ready_by_hour": 8}).json()
    assert short["feasible"] is False


def test_demand():
    d = client.post("/api/demand", json={"daily_km": [40] * 14, "soc": 60}).json()
    assert len(d["forecast"]) == 7 and d["charge_needed_on_day"]
    assert client.post("/api/demand", json={"daily_km": [40]}).status_code == 422


def test_ocm_parsing_and_websocket():
    s = providers.parse_ocm({"ID": 1, "AddressInfo": {"Title": "A", "Latitude": 1, "Longitude": 2},
                             "Connections": [{"ConnectionTypeID": 33, "PowerKW": 60, "Quantity": 2}]})
    assert s["power_kw"] == 60 and s["connectors"] == ["CCS2"] and s["free_plugs"] is None
    with client.websocket_connect("/ws/telemetry") as ws:
        assert "voltage" in ws.receive_json()

"""Writes the small seeded datasets used by tests. Usage: python fixtures/data/generate.py"""
from pathlib import Path

import numpy as np
import pandas as pd

OUT = Path(__file__).resolve().parent


def housing(n: int = 600, seed: int = 7) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    city = rng.choice(["Leeds", "Bath", "York", "Hull"], n, p=[0.4, 0.25, 0.25, 0.1])
    area = rng.normal(90, 25, n).clip(25, 220)
    rooms = np.clip((area / 25 + rng.normal(0, 0.8, n)).round(), 1, 9)
    age = rng.integers(1, 80, n).astype(float)
    income = np.exp(rng.normal(10.8, 0.5, n))
    bonus = {"Leeds": 0.0, "Bath": 25.0, "York": 10.0, "Hull": -15.0}
    price = 1.8 * area + 6.0 * rooms - 0.4 * age + np.array([bonus[c] for c in city]) + rng.normal(0, 12, n)
    frame = pd.DataFrame({"id": np.arange(n), "area": area.round(1), "rooms": rooms, "age": age, "income": income.round(0), "city": city, "price": price.round(1)})
    frame["expensive"] = (frame["price"] > frame["price"].median()).astype(int)
    frame["moved_in"] = (pd.Timestamp("2015-01-01") + pd.to_timedelta(rng.integers(0, 2000, n), unit="D")).strftime("%Y-%m-%d")
    frame.loc[rng.random(n) < 0.12, "age"] = np.nan
    frame.loc[rng.random(n) < 0.05, "city"] = None
    frame.loc[rng.choice(n, 6, replace=False), "income"] *= 40  # a few outliers
    return frame


def customers(n: int = 400, seed: int = 11) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    centres = np.array([[25, 30, 80], [45, 90, 20], [60, 50, 50], [35, 70, 90]], dtype=float)
    label = rng.integers(0, 4, n)
    x = centres[label] + rng.normal(0, 7, (n, 3))
    return pd.DataFrame({"customer_id": np.arange(n), "age": x[:, 0].round(1), "income": x[:, 1].round(1), "spend": x[:, 2].round(1), "segment": np.array(list("ABCD"))[label]})


def churn(n: int = 900, seed: int = 21) -> pd.DataFrame:
    """Customers of a subscription, and whether they left. Used by the guided first project."""
    rng = np.random.default_rng(seed)
    plan = rng.choice(["basic", "standard", "premium"], n, p=[0.45, 0.35, 0.2])
    months = np.clip(rng.exponential(20, n).round(), 1, 72).astype(int)
    fee = np.array([{"basic": 12.0, "standard": 22.0, "premium": 38.0}[p] for p in plan]) + rng.normal(0, 2, n)
    calls = rng.poisson(1.4, n)
    away = rng.exponential(14, n).round().astype(int)
    pays = rng.choice(["card", "bank transfer", "invoice"], n, p=[0.55, 0.3, 0.15])
    push = -2.6 + 0.55 * calls + 0.07 * away - 0.05 * months + 0.9 * (pays == "invoice") + 1.3 * ((plan == "premium") & (months < 12))
    left = rng.random(n) < 1 / (1 + np.exp(-1.8 * push))
    frame = pd.DataFrame({
        "customer_id": np.arange(10_001, 10_001 + n), "age": rng.integers(18, 80, n).astype(float), "plan": plan, "months_with_us": months,
        "monthly_fee": fee.round(2), "support_calls": calls, "days_since_login": away, "pays_by": pays, "left": np.where(left, "yes", "no"),
    })
    frame.loc[rng.random(n) < 0.08, "age"] = np.nan
    frame.loc[rng.random(n) < 0.03, "pays_by"] = None
    repeats = frame.sample(12, random_state=seed)
    return pd.concat([frame, repeats]).sample(frac=1, random_state=seed)


def deliveries(n: int = 700, seed: int = 33) -> pd.DataFrame:
    """Delivery times with the problems real files have, for practising the first steps: repeated rows,
    a "?" for a missing number, gaps, rows with no answer, an id, a column that never changes, a
    nearly empty one, and a few impossible values."""
    rng = np.random.default_rng(seed)
    km = rng.gamma(2.2, 2.4, n).clip(0.3, 30)
    items = rng.integers(1, 9, n)
    vehicle = rng.choice(["bike", "scooter", "van"], n, p=[0.4, 0.35, 0.25])
    weather = rng.choice(["clear", "rain", "snow"], n, p=[0.65, 0.28, 0.07])
    pace = np.array([{"bike": 3.6, "scooter": 2.4, "van": 2.9}[v] for v in vehicle])
    slow = np.array([{"clear": 1.0, "rain": 1.2, "snow": 1.6}[w] for w in weather])
    minutes = 8 + pace * slow * km + 1.1 * items + rng.normal(0, 3, n)
    ordered = pd.Timestamp("2026-01-05") + pd.to_timedelta(rng.integers(0, 90 * 24 * 60, n), unit="min")
    frame = pd.DataFrame({
        "order_id": [f"ORD-{i}" for i in range(5_000, 5_000 + n)], "ordered_at": ordered.strftime("%Y-%m-%d %H:%M"), "distance_km": km.round(1).astype(str),
        "items": items.astype(float), "vehicle": vehicle, "weather": weather, "country": "UK", "note": None, "minutes": minutes.round(0),
    })
    frame.loc[rng.random(n) < 0.05, "distance_km"] = "?"
    frame.loc[rng.random(n) < 0.1, "weather"] = None
    frame.loc[rng.random(n) < 0.04, "minutes"] = np.nan
    noted = rng.random(n) < 0.06
    frame.loc[noted, "note"] = rng.choice(["left with a neighbour", "gate code needed", "call first"], noted.sum())
    frame.loc[rng.choice(n, 5, replace=False), "items"] = 400
    repeats = frame.sample(25, random_state=seed)
    return pd.concat([frame, repeats]).sample(frac=1, random_state=seed)


def bookings(n: int = 240, seed: int = 5) -> pd.DataFrame:
    """Bookings in no order, with the day before the month in the dates and gaps in a yes/no answer."""
    rng = np.random.default_rng(seed)
    days = pd.Timestamp("2026-01-01") + pd.to_timedelta(rng.permutation(n), unit="D")
    guests = rng.integers(1, 9, n)
    came = pd.Series(guests + days.month + rng.normal(0, 2, n) > 11, dtype=object)
    came[rng.random(n) < 0.1] = None
    return pd.DataFrame({"day": days.strftime("%d/%m/%Y"), "guests": guests, "came": came})


def workbook(path: Path) -> None:
    """The samples as a person might keep them: a cover sheet, and a title above each table."""
    import openpyxl

    book = openpyxl.Workbook()
    book.active.title = "About"
    for name, title, frame in (("Homes", "Homes sold", housing()), ("Customers", "Our customers", customers())):
        sheet = book.create_sheet(name)
        sheet.append([title])
        sheet.append([])
        sheet.append(list(frame.columns))
        for row in frame.astype(object).where(frame.notna(), None).itertuples(index=False):
            sheet.append(list(row))
    book.save(path)


if __name__ == "__main__":
    housing().to_csv(OUT / "housing_small.csv", index=False)
    customers().to_csv(OUT / "customers_small.csv", index=False)
    churn().to_csv(OUT / "churn.csv", index=False)
    deliveries().to_csv(OUT / "deliveries.csv", index=False)
    bookings().to_csv(OUT / "bookings_small.csv", index=False)
    workbook(OUT / "samples.xlsx")
    print("wrote housing_small.csv, customers_small.csv, churn.csv, deliveries.csv, bookings_small.csv and samples.xlsx")

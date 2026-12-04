#!/usr/bin/env python3
"""
ETF Momentum Screener — GitHub Actions
Genera Borsa/data/etf_latest.json amb:
  - Composite momentum (1m, 3m, 6m, 12m) dels 8 ETFs
  - FRED indicators (T10Y3M, OAS)
  - Fase/mode detection
  - Top 3 selection
  - Evolution history (últims 4 mesos)
  - Forces relatives (avg expansió vs defensiu)
"""

import json, os, sys
from datetime import datetime, timedelta
from pathlib import Path

import yfinance as yf
import pandas as pd

# ═══════════════════════════════════════════════════════
# CONFIGURACIÓ
# ═══════════════════════════════════════════════════════

# 8 ETFs del sistema híbrid
ETF_UNIVERSE = [
    {"etf": "HC",   "ticker": "XLV", "inExp": True,  "inDef": True,
     "ucitsTicker": "XDWH.DE", "ucitsIsin": "IE00BM67HK77", "ucitsName": "Xtrackers MSCI World HC Acc"},
    {"etf": "ENRG", "ticker": "XLE", "inExp": True,  "inDef": True,
     "ucitsTicker": "IUES.DE", "ucitsIsin": "IE00B42NKQ00", "ucitsName": "iShares S&P 500 Energy Acc"},
    {"etf": "STAP", "ticker": "XLP", "inExp": False, "inDef": True,
     "ucitsTicker": "XDWS.DE", "ucitsIsin": "IE00BM67HN09", "ucitsName": "Xtrackers MSCI World Staples Acc"},
    {"etf": "UTIL", "ticker": "XLU", "inExp": False, "inDef": True,
     "ucitsTicker": "XDWU.DE", "ucitsIsin": "IE00BM67HQ30", "ucitsName": "Xtrackers MSCI World Utilities Acc"},
    {"etf": "QQQ",  "ticker": "QQQ", "inExp": True,  "inDef": False,
     "ucitsTicker": "EQQB.DE", "ucitsIsin": "IE00BFZXGZ54", "ucitsName": "Invesco Nasdaq 100 UCITS Acc"},
    {"etf": "SEMI", "ticker": "SMH", "inExp": True,  "inDef": False,
     "ucitsTicker": "SMH",     "ucitsIsin": "IE00BMC38736", "ucitsName": "VanEck Semiconductor UCITS"},
    {"etf": "TECH", "ticker": "XLK", "inExp": True,  "inDef": False,
     "ucitsTicker": "QDVE.DE", "ucitsIsin": "IE00B3WJKG14", "ucitsName": "iShares S&P 500 IT Sector Acc"},
    {"etf": "GOLD", "ticker": "GLD", "inExp": False, "inDef": True,
     "ucitsTicker": "8PSG.DE", "ucitsIsin": "IE00B579F325", "ucitsName": "Invesco Physical Gold ETC"},
]

# Thresholds
T10Y3M_TH = 0.50
OAS_TH = 4.0

# FRED series
FRED_T10Y3M = "T10Y3M"
FRED_OAS = "BAMLH0A0HYM2"

# Output
OUTPUT_DIR = Path("Borsa/data")
OUTPUT_FILE = OUTPUT_DIR / "etf_latest.json"

# ═══════════════════════════════════════════════════════
# FRED DATA
# ═══════════════════════════════════════════════════════

def fetch_fred_csv(series_id, retries=3):
    """Fetch last value from FRED CSV endpoint (no API key needed)."""
    import urllib.request
    import time
    url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}&cosd=2024-01-01"
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": "Mozilla/5.0 (compatible; ETFScreener/1.0)",
                "Accept": "text/csv,text/plain,*/*",
            })
            with urllib.request.urlopen(req, timeout=30) as resp:
                text = resp.read().decode("utf-8")
            lines = text.strip().split("\n")
            if len(lines) < 2:
                return None
            # Walk backwards to find last non-empty numeric value
            for line in reversed(lines[1:]):
                parts = line.split(",")
                if len(parts) >= 2:
                    try:
                        val = float(parts[1])
                        return {"value": round(val, 2), "date": parts[0]}
                    except ValueError:
                        continue
            return None
        except Exception as e:
            print(f"  ⚠️ FRED {series_id} attempt {attempt+1}/{retries}: {e}")
            if attempt < retries - 1:
                time.sleep(2)
    return None

# ═══════════════════════════════════════════════════════
# MOMENTUM CALCULATION
# ═══════════════════════════════════════════════════════

def compute_momentum(prices, months):
    """Compute percentage return over N months from the most recent price."""
    if prices is None or len(prices) < 2:
        return None
    today_price = prices.iloc[-1]
    target_date = prices.index[-1] - pd.DateOffset(months=months)
    # Find closest available date
    mask = prices.index <= target_date
    if not mask.any():
        return None
    past_price = prices[mask].iloc[-1]
    if past_price == 0:
        return None
    return round(((today_price / past_price) - 1) * 100, 2)

def main():
    print("=" * 60)
    print("ETF MOMENTUM SCREENER")
    print("=" * 60)

    # ── 1. Download ETF prices ──
    print("\n📥 Descarregant preus ETFs...")
    tickers = [e["ticker"] for e in ETF_UNIVERSE]
    # Need 13 months of data for 12m momentum
    start = (datetime.now() - timedelta(days=400)).strftime("%Y-%m-%d")

    data = yf.download(tickers, start=start, auto_adjust=True, progress=False)
    if data.empty:
        print("❌ No s'han pogut descarregar dades")
        sys.exit(1)

    close = data["Close"] if "Close" in data.columns.get_level_values(0) else data

    # ── 1b. Retry failed tickers individually ──
    # yfinance batch download can fail for some tickers (e.g. SQLite 'database is locked')
    # Retry missing ones individually with no cache
    missing_tickers = [t for t in tickers if t not in close.columns]
    if missing_tickers:
        print(f"  ⚠️ Tickers no descarregats en batch: {missing_tickers}")
        import time
        for t in missing_tickers:
            for attempt in range(3):
                try:
                    print(f"  🔄 Reintentant {t} individualment (intent {attempt+1}/3)...")
                    time.sleep(2)  # Small delay to avoid conflicts
                    single = yf.download(t, start=start, auto_adjust=True, progress=False)
                    if not single.empty:
                        single_close = single["Close"] if "Close" in single.columns else single
                        if isinstance(single_close, pd.DataFrame):
                            single_close = single_close.iloc[:, 0]
                        close[t] = single_close
                        print(f"  ✅ {t} descarregat OK ({len(single_close)} dades)")
                        break
                    else:
                        print(f"  ⚠️ {t} intent {attempt+1}: dades buides")
                except Exception as e:
                    print(f"  ⚠️ {t} intent {attempt+1}: {e}")
                    if attempt < 2:
                        time.sleep(3)

    last_date = close.index[-1].strftime("%Y-%m-%d")
    print(f"  ✅ Dades fins: {last_date}")

    # ── 2. Compute momentum for each ETF ──
    print("\n📊 Calculant momentum...")
    ranking = []
    for etf_def in ETF_UNIVERSE:
        ticker = etf_def["ticker"]
        if ticker not in close.columns:
            print(f"  ⚠️ {ticker} no trobat, saltant")
            continue

        prices = close[ticker].dropna()
        if len(prices) < 20:
            print(f"  ⚠️ {ticker} poques dades ({len(prices)}), saltant")
            continue

        mom1m = compute_momentum(prices, 1)
        mom3m = compute_momentum(prices, 3)
        mom6m = compute_momentum(prices, 6)
        mom12m = compute_momentum(prices, 12)

        # Composite score = average of available momentums
        moms = [m for m in [mom1m, mom3m, mom6m, mom12m] if m is not None]
        score = round(sum(moms) / len(moms), 2) if moms else 0.0

        last_price = float(prices.iloc[-1])

        ranking.append({
            "etf": etf_def["etf"],
            "ticker": ticker,
            "mom1m": mom1m,
            "mom3m": mom3m,
            "mom6m": mom6m,
            "mom12m": mom12m,
            "score": score,
            "inExp": etf_def["inExp"],
            "inDef": etf_def["inDef"],
            "isTop3": False,  # will be set later
            "ucitsTicker": etf_def["ucitsTicker"],
            "ucitsIsin": etf_def["ucitsIsin"],
            "ucitsName": etf_def["ucitsName"],
            "lastPrice": last_price,
        })
        print(f"  {etf_def['etf']:5s} ({ticker}): 1m={mom1m}, 3m={mom3m}, 6m={mom6m}, 12m={mom12m} → score={score}")

    # Sort by score descending
    ranking.sort(key=lambda x: x["score"], reverse=True)

    # ── 3. Fetch FRED data ──
    print("\n📡 Obtenint dades FRED...")
    t10 = fetch_fred_csv(FRED_T10Y3M)
    oas = fetch_fred_csv(FRED_OAS)
    print(f"  T10Y3M: {t10}")
    print(f"  OAS:    {oas}")

    # Fallback: if FRED fetch failed, use previous JSON values
    if (t10 is None or oas is None) and OUTPUT_FILE.exists():
        try:
            with open(OUTPUT_FILE) as f:
                old_data = json.load(f)
            old_fred = old_data.get("fred", {})
            if t10 is None and old_fred.get("t10y3m"):
                t10 = old_fred["t10y3m"]
                print(f"  ⚠️ T10Y3M fallback from previous: {t10}")
            if oas is None and old_fred.get("oas"):
                oas = old_fred["oas"]
                print(f"  ⚠️ OAS fallback from previous: {oas}")
        except Exception:
            pass

    # ── 4. Determine phase and mode ──
    fase = "unknown"
    mode = "hibrid_a8"  # Default safest: all 8 ETFs
    if t10 and oas:
        if t10["value"] > T10Y3M_TH:
            fase = "danger"
            if oas["value"] >= OAS_TH:
                mode = "cash"
            else:
                mode = "hibrid_a8"
        else:
            fase = "safe"
            mode = "expansio"
    elif t10:
        if t10["value"] > T10Y3M_TH:
            fase = "danger"
            mode = "hibrid_a8"
        else:
            fase = "safe"
            mode = "expansio"
    else:
        print("  ⚠️ No FRED data available — defaulting to hibrid_a8 (safest)")
    print(f"\n🔮 Fase: {fase} | Mode: {mode}")

    # ── 5. Select top 3 based on mode ──
    if mode == "cash":
        top3 = []
    elif mode == "expansio":
        # Top 3 from expansion ETFs only (inExp=True)
        exp_sorted = [r for r in ranking if r["inExp"]]
        top3_items = exp_sorted[:3]
        top3 = [r["etf"] for r in top3_items]
    elif mode == "defensiu":
        # Top 3 from defensive ETFs only (inDef=True)
        def_sorted = [r for r in ranking if r["inDef"]]
        top3_items = def_sorted[:3]
        top3 = [r["etf"] for r in top3_items]
    else:
        # hibrid_a8: top 3 from ALL 8 ETFs
        top3_items = ranking[:3]
        top3 = [r["etf"] for r in top3_items]

    # Mark isTop3
    for r in ranking:
        r["isTop3"] = r["etf"] in top3

    print(f"  Top 3: {top3}")

    # ── 6. Mode label ──
    mode_labels = {
        "expansio": "EXPANSIÓ (5 ETFs Growth)",
        "hibrid_a8": "HÍBRID-A8 (Tots 8 ETFs)",
        "defensiu": "DEFENSIU (5 ETFs)",
        "cash": "CASH PUR",
    }
    mode_label = mode_labels.get(mode, mode)

    # ── 7. Forces relatives ──
    exp_scores = [r["score"] for r in ranking if r["inExp"] and r["score"] is not None]
    def_scores = [r["score"] for r in ranking if r["inDef"] and r["score"] is not None]
    avg_exp = round(sum(exp_scores) / len(exp_scores), 2) if exp_scores else None
    avg_def = round(sum(def_scores) / len(def_scores), 2) if def_scores else None
    print(f"\n⚖️ Forces: Exp={avg_exp}, Def={avg_def}")

    # ── 8. Evolution: load existing + append current ──
    evolution = []
    if OUTPUT_FILE.exists():
        try:
            with open(OUTPUT_FILE) as f:
                old_data = json.load(f)
            evolution = old_data.get("evolution", [])
        except Exception:
            pass

    # Create current snapshot
    current_evo = {
        "date": last_date,
        "topExp": [{"etf": r["etf"], "score": r["score"]}
                   for r in sorted([x for x in ranking if x["inExp"]], key=lambda x: x["score"], reverse=True)[:3]],
        "topDef": [{"etf": r["etf"], "score": r["score"]}
                   for r in sorted([x for x in ranking if x["inDef"]], key=lambda x: x["score"], reverse=True)[:3]],
        "topHibrid": [{"etf": r["etf"], "score": r["score"]}
                      for r in ranking[:3]],
    }

    # Replace if same date exists, else prepend
    dates_in_evo = [e["date"] for e in evolution]
    if last_date in dates_in_evo:
        idx = dates_in_evo.index(last_date)
        evolution[idx] = current_evo
    else:
        evolution.insert(0, current_evo)

    # Keep last 4 months
    evolution = evolution[:4]

    # ── 9. Build output JSON ──
    output = {
        "data": last_date,
        "generatedAt": datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%S"),
        "fred": {
            "t10y3m": t10,
            "oas": oas,
        },
        "thresholds": {
            "t10y3m": T10Y3M_TH,
            "oas": OAS_TH,
        },
        "fase": fase,
        "mode": mode,
        "modeLabel": mode_label,
        "dca": 10000,
        "top3": top3,
        "ranking": ranking,
        "evolution": evolution,
        "forces": {
            "avgExp": avg_exp,
            "avgDef": avg_def,
        },
    }

    # ── 10. Write JSON ──
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"\n✅ JSON generat: {OUTPUT_FILE}")
    print(f"   Mida: {OUTPUT_FILE.stat().st_size:,} bytes")
    print(f"   Data: {last_date}")
    print(f"   Top 3: {top3}")
    print(f"   Fase: {fase} / Mode: {mode}")

if __name__ == "__main__":
    main()

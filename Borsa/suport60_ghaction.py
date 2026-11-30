#!/usr/bin/env python3
"""
Suport 60d â GitHub Actions screener
Genera data/suport60_latest.json amb senyals de compra/venda.

EstratÃ¨gia validada per backtest (1996-2024):
  - Support = mÃ­nim del close en 60 dies
  - Threshold = 5% (compra quan preu dins del 5% del suport)
  - Hold = 5 dies laborables
  - NUM_POS = 1
  - Univers = 71 accions de qualitat (sectors S&P 500)
  - ~30% CAGR, Max DD -52%, Calmar 0.57
"""

import json, os, sys
from datetime import datetime, timedelta

try:
    import yfinance as yf
    import pandas as pd
    import numpy as np
except ImportError:
    os.system(f"{sys.executable} -m pip install yfinance pandas numpy -q")
    import yfinance as yf
    import pandas as pd
    import numpy as np

# ââââââââââââââââââââââââââââââââââââââââââââââââââââââââââââââ
# CONFIGURACIÃ â NO TOCAR (validada per backtest exhaustiu)
# ââââââââââââââââââââââââââââââââââââââââââââââââââââââââââââââ
SUPPORT_WINDOW   = 60
SUPPORT_THRESHOLD = 0.05
HOLD_DAYS        = 5
NUM_POS          = 1
COMMISSION       = 0.00035
SMA_PERIOD       = 50
MIN_PRICE        = 5.0
LOOKBACK_DAYS    = 120
NEAR_THRESHOLD   = 0.08   # senyals "a prop" (5-8%)

# ââââââââââââââââââââââââââââââââââââââââââââââââââââââââââââââ
# UNIVERS â 71 accions de qualitat (11 sectors S&P 500)
# ââââââââââââââââââââââââââââââââââââââââââââââââââââââââââââââ
SECTOR_STOCKS = {
    "Technology":       ["AAPL","MSFT","NVDA","AVGO","CRM","AMD","ADBE","CSCO","ORCL","ACN","INTC","TXN","QCOM","AMAT","INTU","NOW"],
    "Healthcare":       ["UNH","JNJ","LLY","ABBV","MRK","TMO","ABT","PFE","DHR","BMY","AMGN","GILD","SYK","BSX","ISRG","VRTX","REGN"],
    "Financials":       ["JPM","V","MA","BAC","WFC","GS","BLK","AXP","SCHW","MS","CB","MMC","PGR","AIG","MET"],
    "Consumer Disc.":   ["AMZN","TSLA","HD","MCD","LOW","BKNG","TJX","NKE","SBUX","CMG","ORLY","ROST"],
    "Industrials":      ["CAT","DE","UNP","HON","GE","RTX","LMT","ETN","EMR","ITW","WM","GD","NSC"],
    "Communication":    ["GOOGL","META","NFLX","DIS","CMCSA","VZ","T","TMUS","EA","TTWO"],
    "Consumer Staples": ["PG","KO","PEP","WMT","COST","PM","MO","CL","MDLZ","KDP"],
    "Energy":           ["XOM","CVX","COP","EOG","SLB","OXY","MPC","PSX","VLO","HAL"],
    "Utilities":        ["NEE","SO","DUK","CEG","SRE","AEP","D","EXC","XEL","ED","WEC","PCG","ES","AWK"],
    "Real Estate":      ["PLD","AMT","EQIX","CCI","PSA","SPG","O","DLR","WELL","VICI"],
    "Materials":        ["LIN","APD","ECL","NEM","FCX","NUE","DOW","DD","PPG","VMC"],
}

SECTOR_FOR_TICKER = {}
ALL_TICKERS = []
for sector, tickers in SECTOR_STOCKS.items():
    for t in tickers:
        if t not in SECTOR_FOR_TICKER:
            SECTOR_FOR_TICKER[t] = sector
            ALL_TICKERS.append(t)

# noms d'empreses
COMPANY_NAMES = {
    "AAPL":"Apple","MSFT":"Microsoft","NVDA":"NVIDIA","AVGO":"Broadcom","CRM":"Salesforce",
    "AMD":"AMD","ADBE":"Adobe","CSCO":"Cisco","ORCL":"Oracle","ACN":"Accenture",
    "INTC":"Intel","TXN":"Texas Instruments","QCOM":"Qualcomm","AMAT":"Applied Materials",
    "INTU":"Intuit","NOW":"ServiceNow","UNH":"UnitedHealth","JNJ":"Johnson & Johnson",
    "LLY":"Eli Lilly","ABBV":"AbbVie","MRK":"Merck","TMO":"Thermo Fisher","ABT":"Abbott",
    "PFE":"Pfizer","DHR":"Danaher","BMY":"Bristol-Myers","AMGN":"Amgen","GILD":"Gilead",
    "SYK":"Stryker","BSX":"Boston Scientific","ISRG":"Intuitive Surgical","VRTX":"Vertex",
    "REGN":"Regeneron","JPM":"JPMorgan","V":"Visa","MA":"Mastercard","BAC":"Bank of America",
    "WFC":"Wells Fargo","GS":"Goldman Sachs","BLK":"BlackRock","AXP":"American Express",
    "SCHW":"Charles Schwab","MS":"Morgan Stanley","CB":"Chubb","MMC":"Marsh McLennan",
    "PGR":"Progressive","AIG":"AIG","MET":"MetLife","AMZN":"Amazon","TSLA":"Tesla",
    "HD":"Home Depot","MCD":"McDonald's","LOW":"Lowe's","BKNG":"Booking","TJX":"TJX",
    "NKE":"Nike","SBUX":"Starbucks","CMG":"Chipotle","ORLY":"O'Reilly Auto","ROST":"Ross Stores",
    "CAT":"Caterpillar","DE":"Deere","UNP":"Union Pacific","HON":"Honeywell","GE":"GE Aerospace",
    "RTX":"RTX","LMT":"Lockheed Martin","ETN":"Eaton","EMR":"Emerson","ITW":"Illinois Tool Works",
    "WM":"Waste Management","GD":"General Dynamics","NSC":"Norfolk Southern",
    "GOOGL":"Alphabet","META":"Meta","NFLX":"Netflix","DIS":"Disney","CMCSA":"Comcast",
    "VZ":"Verizon","T":"AT&T","TMUS":"T-Mobile","EA":"Electronic Arts","TTWO":"Take-Two",
    "PG":"Procter & Gamble","KO":"Coca-Cola","PEP":"PepsiCo","WMT":"Walmart","COST":"Costco",
    "PM":"Philip Morris","MO":"Altria","CL":"Colgate-Palmolive","MDLZ":"Mondelez","KDP":"Keurig Dr Pepper",
    "XOM":"Exxon Mobil","CVX":"Chevron","COP":"ConocoPhillips","EOG":"EOG Resources",
    "SLB":"Schlumberger","OXY":"Occidental","MPC":"Marathon Petroleum","PSX":"Phillips 66",
    "VLO":"Valero","HAL":"Halliburton","NEE":"NextEra","SO":"Southern Co","DUK":"Duke Energy",
    "CEG":"Constellation Energy","SRE":"Sempra","AEP":"American Electric Power","D":"Dominion",
    "EXC":"Exelon","XEL":"Xcel Energy","ED":"Con Edison","WEC":"WEC Energy","PCG":"PG&E",
    "ES":"Eversource","AWK":"American Water","PLD":"Prologis","AMT":"American Tower",
    "EQIX":"Equinix","CCI":"Crown Castle","PSA":"Public Storage","SPG":"Simon Property",
    "O":"Realty Income","DLR":"Digital Realty","WELL":"Welltower","VICI":"VICI Properties",
    "LIN":"Linde","APD":"Air Products","ECL":"Ecolab","NEM":"Newmont","FCX":"Freeport-McMoRan",
    "NUE":"Nucor","DOW":"Dow","DD":"DuPont","PPG":"PPG Industries","VMC":"Vulcan Materials",
}


def download_data(tickers, lookback=LOOKBACK_DAYS):
    """Descarrega dades histÃ²riques per tots els tickers."""
    end = datetime.now()
    start = end - timedelta(days=lookback + 30)  # marge extra per weekends/festius

    print(f"Descarregant {len(tickers)} tickers...")
    data = yf.download(tickers, start=start.strftime('%Y-%m-%d'),
                       end=end.strftime('%Y-%m-%d'), progress=False, threads=True)

    if data.empty:
        print("ERROR: No s'han pogut descarregar dades")
        return None, None

    # Gestionar MultiIndex (quan hi ha mÃºltiples tickers)
    if isinstance(data.columns, pd.MultiIndex):
        close = data['Close']
    else:
        close = data[['Close']]
        close.columns = [tickers[0]] if len(tickers) == 1 else close.columns

    return close, data


def calculate_signals(close_df):
    """Calcula senyals de suport per cada ticker."""
    signals = []
    near_signals = []

    for ticker in close_df.columns:
        try:
            prices = close_df[ticker].dropna()
            if len(prices) < SUPPORT_WINDOW + 10:
                continue

            current_price = float(prices.iloc[-1])
            if current_price < MIN_PRICE or pd.isna(current_price):
                continue

            # Support = mÃ­nim dels Ãºltims 60 dies
            support = float(prices.iloc[-SUPPORT_WINDOW:].min())
            if support <= 0:
                continue

            # DistÃ ncia al suport (%)
            distance_pct = (current_price - support) / support * 100

            # SMA50
            sma50 = float(prices.iloc[-SMA_PERIOD:].mean()) if len(prices) >= SMA_PERIOD else None
            above_sma50 = current_price > sma50 if sma50 else None

            entry = {
                "sym": ticker,
                "nom": COMPANY_NAMES.get(ticker, ticker),
                "sector": SECTOR_FOR_TICKER.get(ticker, ""),
                "price": round(current_price, 2),
                "support": round(support, 2),
                "distance_pct": round(distance_pct, 2),
                "sma50": round(sma50, 2) if sma50 else None,
                "above_sma50": above_sma50,
            }

            if distance_pct <= SUPPORT_THRESHOLD * 100:
                # Senyal actiu (dins del 5%)
                signals.append(entry)
            elif distance_pct <= NEAR_THRESHOLD * 100:
                # Senyal proper (5-8%)
                near_signals.append(entry)

        except Exception as e:
            print(f"  Error amb {ticker}: {e}")
            continue

    # Ordenar per distÃ ncia ascendent (mÃ©s a prop = millor senyal)
    signals.sort(key=lambda x: x["distance_pct"])
    near_signals.sort(key=lambda x: x["distance_pct"])

    return signals, near_signals


def calculate_market_state(close_df):
    """Calcula l'estat del mercat (% d'accions per sobre SMA50)."""
    total = 0
    above = 0

    for ticker in close_df.columns:
        try:
            prices = close_df[ticker].dropna()
            if len(prices) < SMA_PERIOD:
                continue
            total += 1
            current = float(prices.iloc[-1])
            sma = float(prices.iloc[-SMA_PERIOD:].mean())
            if current > sma:
                above += 1
        except:
            continue

    pct = round(above / total * 100, 1) if total > 0 else 0
    return {"total_stocks": total, "above_sma50": above, "pct_above_sma50": pct}


def simulate_model(close_df):
    """Simula el model (1 posiciÃ³, hold 5 dies) per obtenir posiciÃ³ actual i historial recent."""
    # Buscar la posiciÃ³ actual del model
    # Mirem els Ãºltims 30 dies de trading per trobar la darrera entrada

    all_signals_by_date = {}

    for ticker in close_df.columns:
        prices = close_df[ticker].dropna()
        if len(prices) < SUPPORT_WINDOW + 10:
            continue

        for i in range(SUPPORT_WINDOW, len(prices)):
            date = prices.index[i]
            price = float(prices.iloc[i])
            if price < MIN_PRICE:
                continue

            support = float(prices.iloc[i-SUPPORT_WINDOW:i].min())
            if support <= 0:
                continue

            distance = (price - support) / support
            if distance <= SUPPORT_THRESHOLD:
                if date not in all_signals_by_date:
                    all_signals_by_date[date] = []
                all_signals_by_date[date].append({
                    "sym": ticker,
                    "price": price,
                    "support": support,
                    "distance": distance
                })

    # Simular el model: 1 posiciÃ³, hold 5 business days
    dates = sorted(close_df.index)
    position = None
    sell_date_target = None
    history = []

    for date in dates:
        # Vendre si ha passat el hold
        if position and sell_date_target and date >= sell_date_target:
            ticker = position["sym"]
            if ticker in close_df.columns:
                prices = close_df[ticker].dropna()
                if date in prices.index:
                    exit_price = float(prices.loc[date])
                    pl_pct = (exit_price / position["entry_price"] - 1) * 100
                    comm = COMMISSION * 2 * 100  # roundtrip en %

                    history.append({
                        "sym": ticker,
                        "nom": COMPANY_NAMES.get(ticker, ticker),
                        "entry_date": position["entry_date"].strftime("%Y-%m-%d"),
                        "exit_date": date.strftime("%Y-%m-%d"),
                        "entry_price": round(position["entry_price"], 2),
                        "exit_price": round(exit_price, 2),
                        "pl_pct": round(pl_pct - comm, 2),
                        "days_held": (date - position["entry_date"]).days,
                    })
                    position = None
                    sell_date_target = None

        # Comprar si no hi ha posiciÃ³ i hi ha senyal
        if position is None and date in all_signals_by_date:
            sigs = all_signals_by_date[date]
            sigs.sort(key=lambda x: x["distance"])
            best = sigs[0]

            # Calcular data de venda (5 business days)
            bdays = pd.bdate_range(date, periods=HOLD_DAYS + 1)
            sell_target = bdays[-1] if len(bdays) > HOLD_DAYS else date + timedelta(days=7)

            position = {
                "sym": best["sym"],
                "entry_price": best["price"],
                "entry_date": date,
                "support": best["support"],
                "distance_pct": round(best["distance"] * 100, 2),
            }
            sell_date_target = sell_target

    # PosiciÃ³ actual del model
    model_position = None
    if position:
        ticker = position["sym"]
        current_price = None
        if ticker in close_df.columns:
            prices = close_df[ticker].dropna()
            if len(prices) > 0:
                current_price = float(prices.iloc[-1])

        bdays_held = len(pd.bdate_range(position["entry_date"], dates[-1])) - 1

        model_position = {
            "sym": ticker,
            "nom": COMPANY_NAMES.get(ticker, ticker),
            "sector": SECTOR_FOR_TICKER.get(ticker, ""),
            "entry_price": round(position["entry_price"], 2),
            "entry_date": position["entry_date"].strftime("%Y-%m-%d"),
            "current_price": round(current_price, 2) if current_price else None,
            "pl_pct": round((current_price / position["entry_price"] - 1) * 100, 2) if current_price else None,
            "support": round(position["support"], 2),
            "bdays_held": bdays_held,
            "hold_days": HOLD_DAYS,
            "ready_to_sell": bdays_held >= HOLD_DAYS,
            "sell_date": sell_date_target.strftime("%Y-%m-%d") if sell_date_target else None,
        }

    # MÃ¨triques de l'historial recent (Ãºltims 30 trades)
    recent = history[-30:] if len(history) > 30 else history
    metrics = {}
    if recent:
        wins = [t for t in recent if t["pl_pct"] >= 0]
        losses = [t for t in recent if t["pl_pct"] < 0]
        metrics = {
            "total_trades": len(recent),
            "win_rate": round(len(wins) / len(recent) * 100, 1) if recent else 0,
            "avg_pl": round(sum(t["pl_pct"] for t in recent) / len(recent), 2) if recent else 0,
            "avg_win": round(sum(t["pl_pct"] for t in wins) / len(wins), 2) if wins else 0,
            "avg_loss": round(sum(t["pl_pct"] for t in losses) / len(losses), 2) if losses else 0,
            "best": round(max(t["pl_pct"] for t in recent), 2) if recent else 0,
            "worst": round(min(t["pl_pct"] for t in recent), 2) if recent else 0,
        }

    return model_position, history[-20:], metrics  # Ãºltims 20 trades


def main():
    print("=" * 60)
    print("SUPORT 60d â Generador de dades")
    print("=" * 60)

    # Descarregar dades
    close_df, raw_data = download_data(ALL_TICKERS)
    if close_df is None:
        sys.exit(1)

    print(f"Dades: {len(close_df)} dies, {len(close_df.columns)} tickers")

    # Calcular senyals
    signals, near_signals = calculate_signals(close_df)
    print(f"Senyals actius (â¤5%): {len(signals)}")
    print(f"Senyals propers (5-8%): {len(near_signals)}")

    # Estat del mercat
    market = calculate_market_state(close_df)
    print(f"Mercat: {market['pct_above_sma50']}% per sobre SMA50")

    # Simular model
    model_position, model_history, model_metrics = simulate_model(close_df)
    if model_position:
        print(f"Model: {model_position['sym']} @ ${model_position['entry_price']} "
              f"({model_position['bdays_held']}/{HOLD_DAYS} dies)")
    else:
        print("Model: Sense posiciÃ³")

    # Construir JSON
    result = {
        "generatedAt": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
        "date": datetime.now().strftime("%Y-%m-%d"),
        "params": {
            "support_window": SUPPORT_WINDOW,
            "support_threshold": SUPPORT_THRESHOLD,
            "hold_days": HOLD_DAYS,
            "num_pos": NUM_POS,
            "commission": COMMISSION,
            "sma_period": SMA_PERIOD,
            "min_price": MIN_PRICE,
            "near_threshold": NEAR_THRESHOLD,
            "universe_size": len(ALL_TICKERS),
        },
        "market": market,
        "model_position": model_position,
        "signals": signals,
        "near_signals": near_signals,
        "model_history": model_history,
        "model_metrics": model_metrics,
        "signals_total": len(signals),
        "near_total": len(near_signals),
    }

    # Guardar JSON
    out_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "suport60_latest.json")

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)

    print(f"\nâ Generat: {out_path}")
    print(f"   Senyals: {len(signals)} | Propers: {len(near_signals)}")
    if model_position:
        pl = model_position.get('pl_pct', 0)
        print(f"   Model: {model_position['sym']} {'+' if pl>=0 else ''}{pl}%")

    return result


if __name__ == "__main__":
    main()

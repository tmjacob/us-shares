"""Write one CSV file for every trading day that is newer than the ones the page holds: python update_days.py [OUTPUT_FOLDER] [LAST_DAY_IN_THE_PAGE]

GitHub runs this once a day (update.yml holds a copy). The page then reads the files by itself.
  YYYY-MM-DD.csv   Date, Ticker, Open, High, Low, Close, Volume and the split that took effect that day, prices as traded
  tickers.csv      Ticker, Exchange, Type, Industry, CIK and Name, used for shares that were listed after the page was made
  index.json       the days in the folder, each with a short code that changes when the file changes
Prices: defeatbeta/yahoo-finance-data (Hugging Face, ODC-BY, from Yahoo Finance). Exchanges: the list of the US Securities and Exchange Commission.
"""
import collections, csv, datetime as dt, hashlib, json, math, pathlib, re, sys, urllib.request
import duckdb

HF = "https://huggingface.co/datasets/"
SOURCES = {"prices.parquet": HF + "defeatbeta/yahoo-finance-data/resolve/main/data/US/stock_prices.parquet",
           "splits.parquet": HF + "defeatbeta/yahoo-finance-data/resolve/main/data/US/stock_split_events.parquet",
           "profile.parquet": HF + "defeatbeta/yahoo-finance-data/resolve/main/data/US/stock_profile.parquet",
           "sec.parquet": HF + "DenyTranDFW/SEC_Company_Tickers_Exchange/resolve/main/company_tickers_exchange.parquet"}
MARKET = {"NYSE": "NYSE", "Nasdaq": "Nasdaq", "OTC": "OTC", "TXSE": "Other", "CBOE": "Other"}
Row = collections.namedtuple("Row", "o h l c v")


def fetch(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name, url in SOURCES.items():
        if not (folder / name).exists():
            urllib.request.urlretrieve(url, folder / name)


def kind(ticker, name=""):
    """C common shares and ADRs, P preferred shares and notes, W warrants, rights and units"""
    if re.search(r"-(WT|UN|RI)[A-Z]?$", ticker):
        return "W"
    if re.search(r"american depositary|depositary receipt", name, re.I) or re.search(r"\bfund\b", name, re.I) and "%" not in name:
        return "C"
    if re.search(r"\b(warrants?|rights?)\b", name, re.I) or re.search(r"\bunits?\b", name, re.I) and not re.search(r"common units|partner|\bL\.?P\.?\b|depositary units|beneficial|trust units", name, re.I):
        return "W"
    if re.search(r"-P[A-Z]*$", ticker) or re.search(r"preferred|preference|\bnotes?\b|debentures?|\bpfd\b", name, re.I):
        return "P"
    return "C"


def as_traded(folder, first):
    """{ticker: {day: Row}} as the prices were on the day itself, {ticker: [(day, old shares, new shares)]}, and the trading days.

    The source rescales the days before a split, but not for every share and not always on every day: about 8% of the splits are
    missing from its prices. The step from one day to the next shows which case it is."""
    q = duckdb.sql
    rows = q(f"select symbol, report_date, open::double, high::double, low::double, close::double, volume from '{folder}/prices.parquet' where report_date >= '{first}' and close > 0 and volume > 0 order by 1, 2").fetchall()
    n = collections.Counter(r[1] for r in rows)
    days = sorted(d for d in n if n[d] > max(n.values()) / 2)  # on a holiday the source repeats a few hundred stale quotes
    ok, px, splits = set(days), collections.defaultdict(dict), collections.defaultdict(list)
    for s, d, o, h, l, c, v in rows:
        if d in ok:
            px[s][d] = Row(o or c, h or c, l or c, c, v)
    listed = {}
    for s, d, f in q(f"select distinct symbol, report_date, split_factor from '{folder}/splits.parquet' where report_date > '{first}' order by 2 desc").fetchall():
        new, old = map(float, f.split(":"))
        if s not in px or not new or not old or new == old or d > days[-1]:
            continue
        if s in listed and listed[s][0] == new / old and (dt.date.fromisoformat(listed[s][1]) - dt.date.fromisoformat(d)).days <= 21:
            continue  # the same split, listed again under a second date
        listed[s] = (new / old, d)
        r, before = new / old, [x for x in px[s] if x < d]
        after = [x for x in px[s] if x >= d]
        if not before or not after:
            continue
        step = math.log(r)
        later = math.log(px[s][min(after)].o) + step  # the opening after the split, in prices from before it
        done = None
        for x in reversed(before):  # from the split backwards: is this day rescaled already?
            p = px[s][x]
            as_is, back = abs(math.log(p.c) - later), abs(math.log(p.c) + step - later)
            if done is None:
                done = abs(step) < 0.18 or back <= as_is
            elif abs(step) >= 0.18:  # single days can differ from their neighbours
                same, other = (back, as_is) if done else (as_is, back)
                done = done != (same > 0.7 * abs(step) and other < 0.3 * abs(step))
            if done:  # put the traded prices back
                p = px[s][x] = Row(p.o * r, p.h * r, p.l * r, p.c * r, p.v / r)
            later = math.log(p.o)
        splits[s].append((min(after), old, new))
    return px, splits, days


def listing(folder):
    """{ticker: (exchange, type, industry, CIK, name)} for every ticker the Commission places on an exchange or over the counter"""
    q, ind = duckdb.sql, {}
    for s, i in q(f"select symbol, industry from '{folder}/profile.parquet'").fetchall():
        ind[s] = i or ""
    out = {}
    for cik, name, s, e in q(f"select cik, name, ticker, exchange from '{folder}/sec.parquet'").fetchall():
        if e not in MARKET:
            continue
        t = kind(s, "")
        if t == "C" and e == "Nasdaq" and len(s) == 5 and s[-1] in "WUR":
            t = "W"
        fund = not ind.get(s) and t == "C" and e != "OTC" and (e in ("NYSE", "CBOE") or re.search(r"\bETF|\bETN|BARCLAYS|\bfund\b", name, re.I))  # exchange-traded funds and notes
        if not fund:
            out[s] = (MARKET[e], t, ind.get(s, ""), int(cik), " ".join(name.split()))
    return out


num = lambda x: f"{x:.4f}".rstrip("0").rstrip(".")


def main(out, base):
    out, src = pathlib.Path(out), pathlib.Path("/tmp/us-prices")
    fetch(src)
    first = (dt.date.fromisoformat(base) - dt.timedelta(days=14)).isoformat()
    px, splits, days = as_traded(src, first)
    known = listing(src)
    new = [d for d in days if d > base]
    out.mkdir(parents=True, exist_ok=True)
    fresh = new[-3:]  # the newest three are written again, because late prices still arrive
    for d in new:
        f = out / f"{d}.csv"
        if f.exists() and d not in fresh:
            continue
        with open(f, "w", newline="") as fh:
            w = csv.writer(fh, lineterminator="\n")
            w.writerow(["Date", "Ticker", "Open", "High", "Low", "Close", "Volume", "Split"])
            for s in sorted(px):
                p = px[s].get(d)
                if p:
                    w.writerow([d, s, num(p.o), num(p.h), num(p.l), num(p.c), round(p.v), next((f"{num(n)}:{num(o)}" for x, o, n in splits[s] if x == d), "")])
    with open(out / "tickers.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh, lineterminator="\n")
        w.writerow(["Ticker", "Exchange", "Type", "Industry", "CIK", "Name"])
        w.writerows([s, *known[s]] for s in sorted(known) if s in px)
    code = lambda f: hashlib.sha256(f.read_bytes()).hexdigest()[:10]
    held = sorted(f for f in out.glob("????-??-??.csv"))
    (out / "index.json").write_text(json.dumps({"base": base, "days": [[f.stem, code(f)] for f in held], "tickers": code(out / "tickers.csv")}, indent=0) + "\n")
    print(f"{len(held)} days after {base}; newest {held[-1].stem if held else base}")


if __name__ == "__main__":
    main(*(sys.argv[1:] + ["daily", "LAST_DAY"][len(sys.argv) - 1:]))

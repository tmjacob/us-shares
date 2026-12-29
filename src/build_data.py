"""Pack the daily prices of all US shares into one compressed block for the page.

Usage: python build_data.py SOURCES data.txt sectors.json [last N days]         (needs duckdb)

SOURCES holds the four files that update_days.py downloads and, for exact exchanges, names and types,
nyse.json, nasdaq.json and amex.json from github.com/rreichel3/US-Stock-Symbols (Nasdaq's own list of all listed shares).
"""
import base64, collections, datetime as dt, gzip, json, pathlib, re, sys
from update_days import as_traded, fetch, kind, listing

MARKETS = ["NYSE", "Nasdaq", "American", "OTC", "Other"]
SECTORS = json.loads((pathlib.Path(__file__).parent / "industries.json").read_text())


def official(src):
    """Nasdaq's list: {Yahoo ticker: (exchange, name, industry)}"""
    out = {}
    for f, m in (("nyse", "NYSE"), ("nasdaq", "Nasdaq"), ("amex", "American")):
        for r in json.loads((src / f"{f}.json").read_text()):
            s = r["symbol"].strip().replace("^", "-P").replace("/", "-").replace(".", "-")
            for a, b in (("-U", "-UN"), ("-WS", "-WT"), ("-R", "-RI")):
                s = s[:-len(a)] + b if s.endswith(a) else s
            out[s] = (m, " ".join(r["name"].split()), r["industry"])
    return out


def shorten(name):
    return re.sub(r"[\s,]*\b(Class A )?(Common Stock|Common Shares?|Ordinary Shares?|Common Units?)( ?\(.*\))?$", lambda m: " " + m[1].strip() if m[1] else "", name, flags=re.I).strip() or name


def shares(src, px, days):
    """{ticker: dict(m, name, type, ind, cik, est)}"""
    sec, nas, out = listing(src), official(src), {}
    import duckdb
    ind = {s: i or "" for s, i in duckdb.sql(f"select symbol, industry from '{src}/profile.parquet'").fetchall()}
    cik = {s: int(c) for s, c in duckdb.sql(f"select ticker, cik from '{src}/sec.parquet'").fetchall()}
    noexch = {s: n for s, n in duckdb.sql(f"select ticker, name from '{src}/sec.parquet' where exchange is null or exchange = 'NaN'").fetchall()}
    for s in px:
        a, b = sec.get(s), nas.get(s)
        if a and b:
            m = "American" if a[0] == "NYSE" and b[0] == "American" else a[0]
        elif b:
            m = b[0]
        elif a:
            m = a[0]
        elif (s in noexch or re.fullmatch(r"[A-Z]{4}[FYQDEK]", s)) and ind.get(s) and max(px[s]) >= days[-5]:
            m = "OTC"  # still trading, and on no exchange
        else:
            continue
        name = shorten(b[1]) if b else a[4] if a else noexch.get(s, s)
        if b and s not in cik and max(px[s]) < days[-5]:
            continue  # left the exchange after the list was made
        t = kind(s, b[1]) if b else a[1] if a else kind(s)
        if b and t == "C" and a and a[1] == "W":
            t = "W"
        out[s] = dict(m=m, name=name, type=t, ind=ind.get(s) or "", cik=cik.get(s, 0), nas=b[2] if b else "")
    seen = {}  # the same series under two tickers, for example during a change of ticker
    for s in sorted(out, key=lambda s: (s not in cik, s not in nas, s)):
        k = tuple(sorted(px[s].items())[-10:])
        if len(k) == 10 and k in seen and sum(r.v for _, r in k) > 5000:
            del out[s]
        else:
            seen[k] = s
    return out


def sectors(L):
    """Industry from the share itself, else from another ticker of the same company, else estimated from Nasdaq's industry"""
    of = {i: n for n, x in enumerate(SECTORS["industries"]) for i in x}
    by_cik, by_root, vote = {}, {}, collections.defaultdict(collections.Counter)
    for s, r in sorted(L.items(), key=lambda x: x[1]["type"] != "C"):
        if r["ind"]:
            if r["cik"]:
                by_cik.setdefault(r["cik"], r["ind"])
            by_root.setdefault((r["m"], s.split("-")[0]), r["ind"])
            if r["nas"]:
                vote[r["nas"]][r["ind"]] += 1
    n, est = collections.Counter(), {}
    for s, r in L.items():
        if r["ind"]:
            n["own"] += 1
        elif by_cik.get(r["cik"]) or by_root.get((r["m"], s.split("-")[0])) or r["type"] == "W" and by_root.get((r["m"], s[:-1])):
            r["ind"] = by_cik.get(r["cik"]) or by_root.get((r["m"], s.split("-")[0])) or by_root[r["m"], s[:-1]]
            n["same company"] += 1
        elif vote.get(r["nas"]):
            c = collections.Counter()
            for i, w in vote[r["nas"]].items():
                c[of[i]] += w
            est[s] = c.most_common(1)[0][0]
            n["estimated"] += 1
        else:
            n["none"] += 1
    print("sectors:", dict(n), "; industries without a sector:", {r["ind"] for r in L.values() if r["ind"] and r["ind"] not in of})
    right = tot = 0
    for r in L.values():  # how often the estimate agrees where the answer is known, leaving the share itself out
        if r["ind"] and r["nas"] in vote:
            c = collections.Counter()
            for i, w in vote[r["nas"]].items():
                c[of[i]] += w - (i == r["ind"])
            if sum(c.values()):
                tot += 1
                right += c.most_common(1)[0][0] == of[r["ind"]]
    print(f"estimates right for {100 * right / tot:.0f}% of {tot} shares with a known sector")
    return {"names": SECTORS["names"], "of": of, "est": est}


def varint(out, x):
    while x > 127:
        out.append(x & 127 | 128)
        x >>= 7
    out.append(x)


zig = lambda x: 2 * x if x >= 0 else -2 * x - 1


def pack(px, splits, days, L):
    head, blob = {"days": days, "markets": []}, bytearray()
    for m in MARKETS:
        T = sorted(s for s in L if L[s]["m"] == m and any(d in px[s] for d in days))
        st, scale = collections.OrderedDict((a, bytearray()) for a in ["on", "c", "o", "h", "l", "v"]), []
        for s in T:
            R = [px[s].get(d) for d in days]
            fine = any(r and (r.c < 1 or abs(r.c * 100 - round(r.c * 100)) > 0.02) for r in R)
            k, pc = 10000 if fine else 100, 0
            scale.append(1 if fine else 0)
            for r in R:
                st["on"].append(1 if r else 0)
                if not r:
                    continue
                c = max(1, round(r.c * k))
                varint(st["c"], zig(c - pc))
                pc = c
                for a in "ohl":
                    varint(st[a], zig(max(1, round(getattr(r, a) * k)) - c))
                varint(st["v"], max(1, round(r.v)))
        tidy = lambda x: int(x) if x == int(x) else x
        ev = [[i, d, tidy(old), tidy(new)] for i, s in enumerate(T) for d, old, new in sorted(splits.get(s, ())) if d > days[0]]
        inds = sorted({L[s]["ind"] for s in T})
        head["markets"].append({"id": m, "sym": T, "name": [L[s]["name"] for s in T], "type": "".join(L[s]["type"] for s in T), "cik": [L[s]["cik"] for s in T], "inds": inds,
                                "ind": [inds.index(L[s]["ind"]) for s in T], "fine": scale, "ev": ev, "len": {a: len(b) for a, b in st.items()}})
        for b in st.values():
            blob += b
        print(m, len(T), "tickers", dict(collections.Counter(L[s]["type"] for s in T)), len(ev), "splits")
    j = json.dumps(head, separators=(",", ":"), ensure_ascii=False).encode()
    return gzip.compress(len(j).to_bytes(4, "little") + j + bytes(blob), 9, mtime=0)


if __name__ == "__main__":
    src, n = pathlib.Path(sys.argv[1]), int(sys.argv[4]) if len(sys.argv) > 4 else 127
    fetch(src)
    import duckdb
    last = duckdb.sql(f"select max(report_date) from '{src}/prices.parquet' where symbol = 'AAPL'").fetchall()[0][0]
    px, splits, days = as_traded(src, (dt.date.fromisoformat(last) - dt.timedelta(days=int(n * 1.6))).isoformat())
    days = days[-n:]
    L = shares(src, px, days)
    pathlib.Path(sys.argv[3]).write_text(json.dumps(sectors(L), ensure_ascii=False, separators=(",", ":")))
    z = pack(px, splits, days, L)
    pathlib.Path(sys.argv[2]).write_text(base64.b64encode(z).decode())
    print(len(days), "days", days[0], "to", days[-1], f"{len(z) / 1e6:.2f} MB compressed")

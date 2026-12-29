# EquityLens US

One web page for studying how the percentage change in volume and the percentage change in closing price go together, for every active share on the US stock markets over the last k trading days. It is the US version of [EquityLens for NSE and BSE](https://tmjacob.github.io/nse-bse-scatter/) and has the same three views: a scatter plot, a bivariate histogram with a transparent density surface, and both together. Open `index.html` in a current Chrome, Edge, Firefox or Safari. It is best seen on a big screen.

## Put it on GitHub

1. Create a new public repository, for example `us-shares`. Keep it separate from the Indian page, whose address must not change.
2. Choose **Add file > Upload files**, drag in `index.html` and `README.md`, and choose **Commit changes**. `src` and `tests` are optional.
3. Open **Settings > Pages**, set the source to **Deploy from a branch**, choose `main` and `/ (root)`, and save. After a minute or two the page is live at `https://YOUR-NAME.github.io/us-shares/`.
4. Switch on the daily update. Choose **Add file > Create new file**, type `.github/workflows/update.yml` as the name, paste the whole text of the file `update.yml`, and commit.
5. Open the **Actions** tab, choose **Daily US prices**, then **Run workflow**. A green tick means that it works. From then on it runs by itself every day.

Without steps 4 and 5 the page works, but stays at the last day it was made with, 24 December 2026.

## What it holds

| Market | Tickers |
|---|---|
| NYSE | 2,783 |
| Nasdaq | 4,307 |
| NYSE American | 306 |
| OTC (over the counter) | 2,092 |
| Texas Stock Exchange and Cboe | 15 |

- 9,503 tickers and 127 trading days, 26 June to 24 December 2026, so k can be 1 to 126.
- Common shares, ADRs, preferred shares, listed notes, warrants, rights and units. A list on the page chooses one type.
- Of the 7,345 tickers on Nasdaq's list of all NYSE, Nasdaq and NYSE American shares, 7,335 are here. The source has no recent prices for the other ten.
- Over the counter, it holds companies registered with the US Securities and Exchange Commission. Several thousand other OTC tickers, mostly foreign or very small, are missing.
- Exchange-traded funds and notes are left out, as in the Indian page.

## Differences from the Indian page

- Free US data have no last traded price, average price, turnover or number of trades. In their place are the **typical price**, (high + low + close) / 3, and the **dollar volume**, typical price × volume, which is an estimate.
- The main board and SME choice became a choice of the type of share.
- The details of a share list the other tickers of the same company.
- US shares have no daily price limit, so a large step in the price is never taken as a split. Only the published list of splits is used.

## Method

- Change: `(Y_t − Y_t−k) / Y_t−k × 100`. A share that did not trade on a day takes its previous available value.
- Bin width: Scott's rule for two dimensions, `3.5 s n^(−1/4)`, with `s` the smaller of the standard deviation and IQR / 1.349. Zero is always a border between bins.
- Kernel density: product of two normal kernels with bandwidth `s n^(−1/6)`, and not less than 1/90 of the range shown.
- Volume and dollar volume are placed on the log scale `ln(1 + change / 100)` unless it is switched off.
- Outliers lie more than 1.5 interquartile ranges outside the quartiles, extreme values more than 3.

## Data

| What | From |
|---|---|
| Daily prices, volumes, splits, industries | Yahoo Finance, through [defeatbeta/yahoo-finance-data](https://huggingface.co/datasets/defeatbeta/yahoo-finance-data), ODC-BY |
| Exchange of each ticker | US Securities and Exchange Commission, through [SEC_Company_Tickers_Exchange](https://huggingface.co/datasets/DenyTranDFW/SEC_Company_Tickers_Exchange) |
| Names and types of listed shares, NYSE American | Nasdaq's list, through [US-Stock-Symbols](https://github.com/rreichel3/US-Stock-Symbols), 16 December 2026 |

- **Automatic update.** The job in `update.yml` runs on GitHub at 10:53 and 15:17 Indian time. It writes one file for each new trading day into the folder `daily`. The page reads that folder when it opens, every 30 minutes while it stays open, and when you return to it. GitHub can start a job late. If the job fails, GitHub sends you an email.
- New listings are added by the daily job. A new NYSE American share appears under NYSE, and a share that moves to another market stays under the old one, until the page is rebuilt.
- About 8% of the splits are missing from the prices of the source. They are found and corrected from the step in the price. For about 20 very small companies with repeated reverse splits the source itself is inconsistent, and a false jump can remain.
- Dividends and spin-offs are not adjusted.
- Yahoo Finance and the exchanges set the terms for using their data. Check them before using the page beyond teaching and research.

## Market sectors

The 22 sectors are the author's list from the Indian page. `src/industries.json` places each of the 145 US industries in one of them. Of 9,503 tickers, 9,353 take their industry from Yahoo Finance directly or through another ticker of the same company, 53 are estimated from Nasdaq's industry and marked so, and 97 are "Not classified". In a check on shares with a known sector, 82% of such estimates were right.

## Rebuild with fresh data

    pip install duckdb
    python src/build_data.py sources data.txt src/sectors.json 127      ("sources" holds nyse.json, nasdaq.json and amex.json; the rest is downloaded)
    python src/build.py data.txt src/sectors.json index.html update.yml

After a rebuild, replace both `index.html` and `.github/workflows/update.yml` and delete the folder `daily`. Once a year is enough. `tests/` holds the checks of the data, the histogram and each view.

For teaching and research. Not investment advice.

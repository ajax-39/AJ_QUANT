# Import examples

Every dataset in this directory is **synthetic demonstration data**. It is not a live/historical exchange dataset or a record of actual trades.

- `market-demo.csv` — one illustrative stock with 60 one-minute candles and explicit IST timestamps.
- `market-demo.json` — the same dataset in the supported `{ "stocks": [...] }` format.
- `journal-demo.csv` — fictional trades for exploring journal import and calculations. Importing this adds demo entries to your local journal; use a separate browser profile or backup first.

For market files, open **Data source → Choose a CSV or JSON file**. For trades, use **Trading journal → Import CSV**. No broker credentials are required.

See [setup.md](../setup.md#import-requirements) for validation limits and [data-and-calculations.md](../docs/data-and-calculations.md) for analytic rules.

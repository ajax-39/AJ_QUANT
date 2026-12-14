# Verify Kotak Neo access

Sign in as an administrator. Open **Account → Administration → Kotak Neo → token and per-user sharing**. Settings links to the same panel.

1. Confirm **Token configured**, or configure your consumer key. **Change token** opens an empty password field; **Remove token** asks for confirmation. The saved value is never returned to the browser.
2. Under **Verify broker access**, run **Quote / futures OI** with the documented HDFCBANK cash token **1333**. Cash quotes have no futures OI.
3. Choose **Futures contracts / OI**, enter **NIFTY** or a stock underlying, and run the check. The table shows contract tokens, expiry, price and reported OI. A successful sample does not establish rollover aggregation, OI units or whole-universe coverage.
4. Choose **Option chain** and enter an underlying. Leave expiry empty for the broker's nearest expiry or enter its ISO date. The report records the full returned row count and displays up to 20 contract samples.
5. Choose **Historical candles**, use the appropriate NSE segment and token, and select a retained trading date. Verification requests one-minute candles over at most seven days. Missing historical OI remains unavailable.
6. Optionally expand **Optional broker session · TOTP and MPIN**. Enter your registered +91 mobile number, UCC and a current six-digit TOTP. After TOTP is accepted, validate your six-digit MPIN. Then use **Check server IP**. This is the application server's outbound IP, not your phone's address.
7. Download the safe report to share check results. It contains no consumer key, login codes, MPIN or session tokens. **Disconnect verification session** clears this administrator's server-side verification session without deleting the configured key or sharing policies.

Consumer-key market-data requests do not require a TOTP login according to Kotak's current [quotes](https://github.com/Kotak-Neo/kotak-neo-python/blob/main/docs/functions/market_data/quotes.md), [option-chain](https://github.com/Kotak-Neo/kotak-neo-python/blob/main/docs/functions/market_data/option_chain.md) and [history](https://github.com/Kotak-Neo/kotak-neo-python/blob/main/docs/functions/market_data/historical_data.md) documentation. The [server-IP endpoint](https://github.com/Kotak-Neo/kotak-neo-python/blob/main/docs/functions/authentication/whatsmyip.md) requires a completed authenticated session.

## What a passed check means

The broker returned recognizable data for the requested sample. Results record the check time in IST, request duration, row count and observed fields. They do not prove that quotes are from an open market, establish OI unit normalization, or activate continuous streaming. A quote timestamp is preserved as reported by the broker; historical candle timestamps retain their source offset.

The configured local key passed quote, three NIFTY futures contracts with OI, a 42-row NIFTY option chain and 361 historical HDFCBANK candles for 1 December 2026 during development validation. These are sample observations, not a live-feed SLA. Actual account TOTP/MPIN login remains for the account holder to validate. Its transport and UI flow are covered with isolated fixtures.

## Privacy and availability

All verification endpoints require an administrator session, same-origin writes and CSRF protection. Each administrator owns their verification state. Codes are used once and not written to disk. Authentication tokens remain in process memory, expire locally within 30 minutes, and are invalidated by consumer-key changes or restart. The pending TOTP step expires after five minutes. A broker may invalidate its session sooner; rejected authorization requires a fresh login. Successful sample checks do not extend the verification lifetime.

The consumer key remains in the server credential store. Reports and ordinary users cannot read it. Existing default/per-user sharing policies remain enforced separately. **Yahoo remains the shared scanner source** until a Kotak scanning adapter is implemented and explicitly activated. No order endpoint is exposed.

For a failed request, check the consumer key, selected instrument/expiry/date and account API permissions. Network and rate-limit errors are reported separately; no automatic login retry can consume extra TOTP attempts. Use the server-IP result when troubleshooting an account with IP restrictions.

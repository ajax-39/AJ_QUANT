# Quick Start Guide - Upstox Integration

## ✅ What's Changed

Your Orderbook app now **automatically uses Upstox API by default** (when credentials are available), with **improved loading indicators** to show you exactly what's happening.

## 🚀 Starting the App

### Option 1: Windows
```bash
# Double-click start.cmd
# Or in PowerShell:
npm start
```

### Option 2: Command Line
```bash
cd "y:\Open Sorce Dashboard\Orderbook-main"
npm start
```

You'll see:
```
Upstox credentials detected. Using Upstox as default provider.
Orderblock is ready at http://localhost:5173
Upstox API data loads when you open the terminal. Press Ctrl+C to stop.
```

## 📊 What You'll See

### 1. **Top Bar (Session Bar)**
When you first open the app:
- Badge: `UPSTOX API`
- Date: `Loading stocks...`
- Time: `Please wait`
- Status: `🔄 Loading stocks from Upstox API... 50 stocks ready · 50/218 loading`

After loading completes:
- Badge: `UPSTOX API · LIVE WS` (shows WebSocket is connected)
- Date: `14 Dec, 2026`
- Time: `09:45 IST`
- Status: `✅ 218 stocks loaded from Upstox API. 🟢 WebSocket live stream connected.`

### 2. **Data Status Panel**
Click on "Data status" to see:
- Total stocks loaded
- F&O coverage percentage
- WebSocket connection status
- Last fetch time
- Any warnings or issues

## 🔄 Switching Data Sources

You can still manually switch between providers:

1. Click **"Import data"** button in the top right
2. Choose your data source:
   - **Upstox API** - Real-time WebSocket (default)
   - **Yahoo Finance** - Free, no token required
   - **Import CSV/JSON** - Your own data files
   - **Sample Data** - Demo data for testing

## 🛠️ Configuration Files

### Upstox Credentials
Location: `.cache/credentials/upstox.json`

Current setup:
- ✅ API Key configured
- ✅ API Secret configured
- ✅ Access Token configured
- ✅ Saved on: 2026-12-14

### Market Data Cache
- Upstox cache: `.cache/providers/upstox/`
- Yahoo cache: `.cache/yahoo-market.json`
- Historical data: `.cache/historical/`

## 🔍 Troubleshooting

### App won't start?
```bash
# Check Node.js version (needs 22+)
node --version

# Reinstall dependencies
npm ci

# Try again
npm start
```

### No Upstox data loading?
1. Check credentials file exists: `.cache/credentials/upstox.json`
2. Verify access token hasn't expired
3. Check console for error messages
4. App will automatically fall back to Yahoo Finance

### Want to use Yahoo Finance instead?
1. Open http://localhost:5173
2. Click "Import data" button
3. Click "Use Yahoo Finance"
4. Data will reload from Yahoo

### Token expired?
1. Go to Settings → Data providers
2. Update your Upstox access token
3. Click "Check connection" to verify
4. Refresh the page

## 📝 Important Notes

### Real-time Data
- Upstox provides **real-time 1-minute candles**
- WebSocket connection streams live updates
- Look for `🟢 LIVE WS` badge in the top bar

### Market Hours
- During market hours: Data refreshes automatically
- Outside market hours: Shows last session data
- Status bar indicates current market state

### Coverage
- Target: 218 F&O stocks (as per NSE list)
- Coverage shown in status panel
- Missing stocks are listed in expanded status

### Data Storage
- Market data is cached locally
- Snapshots saved every minute during market hours
- Historical sessions available for review

## 🎯 Key Features

1. **Auto-detect Provider**: Uses Upstox if available, else Yahoo
2. **Loading Progress**: See exactly how many stocks are loading
3. **WebSocket Status**: Know when you have live data
4. **Smart Fallback**: Automatic Yahoo fallback if Upstox fails
5. **Manual Override**: Can always manually switch providers

## 📞 Need Help?

### Check Logs
```bash
# Start with verbose logging
npm start
```

### View Current Status
1. Open http://localhost:5173
2. Click on "Data status" dropdown
3. Expand sections to see details

### Verify Credentials
```bash
cat .cache/credentials/upstox.json
```

## 🎉 You're All Set!

Your app is now configured to:
- ✅ Use Upstox API by default
- ✅ Show clear loading indicators
- ✅ Display real-time WebSocket status
- ✅ Automatically fall back to Yahoo if needed
- ✅ Allow manual provider switching anytime

Just run `npm start` and open http://localhost:5173 to see it in action!

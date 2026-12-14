# Visual Changes - Loading Indicators

## Top Bar Status Display

### Before (Yahoo Finance default)
```
┌─────────────────────────────────────────────────────────────┐
│ YAHOO FINANCE                   07 Dec, 2026    09:45 IST   │
│ Latest available NSE session                                │
└─────────────────────────────────────────────────────────────┘
```

### After - Initial Loading State (Upstox)
```
┌─────────────────────────────────────────────────────────────┐
│ UPSTOX API            Loading stocks...        Please wait   │
│ 🔄 Loading stocks...                                         │
└─────────────────────────────────────────────────────────────┘
```

### After - During Loading (Progress)
```
┌─────────────────────────────────────────────────────────────┐
│ UPSTOX API            14 Dec, 2026             09:45 IST     │
│ 🔄 Loading stocks from Upstox API...                         │
│ 50 stocks ready · 50/218 loading                             │
└─────────────────────────────────────────────────────────────┘
```

### After - Fully Loaded (Upstox with Live WebSocket)
```
┌─────────────────────────────────────────────────────────────┐
│ UPSTOX API · LIVE WS  14 Dec, 2026             09:45 IST     │
│ ✅ 218 stocks loaded from Upstox API.                        │
│ 🟢 WebSocket live stream connected.                          │
└─────────────────────────────────────────────────────────────┘
```

## Data Status Panel

### During Loading
```
Data status: 🔄 Loading stocks...
├─ Click to expand
└─ Shows progress and coverage details
```

### After Loading
```
Data status: Data ready
├─ 218 stocks available from Upstox API
├─ 🟢 WebSocket live stream connected
├─ F&O coverage 218/218 (100%) · complete
└─ Fetched 09:45 IST
```

## Console Output

### When Upstox is Available
```bash
$ npm start

Upstox credentials detected. Using Upstox as default provider.
Orderblock is ready at http://localhost:5173
Upstox API data loads when you open the terminal. Press Ctrl+C to stop.
```

### When Upstox is Not Available (Fallback)
```bash
$ npm start

No Upstox credentials found. Using Yahoo Finance as default provider.
Orderblock is ready at http://localhost:5173
Yahoo Finance data loads when you open the terminal. Press Ctrl+C to stop.
```

## Loading States Comparison

### Old Behavior
- Generic "Connecting to Yahoo..." message
- No clear indication of loading progress
- No real-time status updates
- Simple "Updating data" message

### New Behavior
- Clear provider identification (Upstox API or Yahoo Finance)
- Real-time loading progress: "50 stocks ready · 50/218 loading"
- Visual indicators with emoji: 🔄 (loading), ✅ (loaded), 🟢 (live)
- Clear "Loading stocks..." and "Please wait" messages during initial load
- Shows WebSocket connection status for Upstox

## Import Dialog (Unchanged)

Users can still manually switch data sources:
```
┌─────────────────────────────────────────────────┐
│  Your data. Your terminal.                      │
├─────────────────────────────────────────────────┤
│  [Upstox API]  REAL-TIME · WEBSOCKET            │
│  Stream real-time NSE 1-minute candles          │
│  [Use Upstox API]                               │
├─────────────────────────────────────────────────┤
│  [Yahoo Finance]  FREE · NO BROKER TOKEN        │
│  Load the latest available NSE candles          │
│  [Use Yahoo Finance]                            │
├─────────────────────────────────────────────────┤
│  Or import OHLCV candles from a file           │
│  [Choose a CSV or JSON file]                    │
└─────────────────────────────────────────────────┘
```

## Key User Experience Improvements

1. **Clear Loading Feedback**: Users know exactly what's happening
2. **Progress Tracking**: Can see how many stocks are loaded (50/218)
3. **Provider Transparency**: Always shows which provider is active
4. **Live Connection Status**: WebSocket status for real-time data
5. **Smart Fallback**: Automatic Yahoo fallback if Upstox unavailable
6. **No Breaking Changes**: All manual controls still work

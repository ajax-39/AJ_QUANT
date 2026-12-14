# Upstox Default Provider Changes

## Summary
Modified the Orderbook application to use Upstox API as the default data provider instead of Yahoo Finance, with improved loading indicators.

## Changes Made

### 1. Server-side Changes (server.mjs)
- **Added Upstox imports and initialization**
  - Import UpstoxAuth, UpstoxInstrumentMapper, UpstoxProvider, UpstoxLiveFeed
  - Import YahooProvider and Yahoo utilities
  
- **Smart default provider selection**
  - Check if Upstox credentials exist and are valid
  - If Upstox is configured and connected: use Upstox as default
  - If not: fall back to Yahoo Finance
  - Initialize UpstoxLiveFeed for real-time WebSocket data when using Upstox

- **Dynamic startup message**
  - Console log now shows which provider is being used (Upstox API or Yahoo Finance)

### 2. Frontend Changes (public/assets/app.js)
- **Enhanced loading indicators in renderYahooStatus()**
  - When loading: "🔄 Loading stocks from [Provider]... X stocks ready · Y/Z loading"
  - When loaded: "✅ X stocks loaded from [Provider]. 🟢 WebSocket live stream connected." (for Upstox)
  - When waiting: "⏳ Loading market data from [Provider]..."
  - Loading state in health label: "🔄 Loading stocks..."
  - Ready state: "Data ready" instead of generic "Data status"

- **Improved session date/time display**
  - During loading: Shows "Loading stocks..." and "Please wait"
  - After loading: Shows actual session date and time
  - Better user feedback during initial load

### 3. Preserved Functionality
- Manual data source switcher remains unchanged
- Users can still manually switch between:
  - Upstox API
  - Yahoo Finance  
  - Import CSV/JSON files
  - Sample data
- All existing features continue to work

## Technical Details

### Upstox Credentials Location
- Credentials stored in: `.cache/credentials/upstox.json`
- Current credentials include:
  - API Key
  - API Secret
  - Access Token
  - Redirect URI

### Provider Detection Logic
```javascript
if (upstoxAuth.isConnected()) {
  // Use Upstox
  defaultProvider = new UpstoxProvider({...});
  defaultLiveFeed = new UpstoxLiveFeed({...});
} else {
  // Fall back to Yahoo
  defaultProvider = new YahooProvider({...});
}
```

### Live Feed Integration
- When Upstox is active, WebSocket live feed is initialized
- Real-time updates are applied to market data
- Benchmark (NIFTY 50) updates are also streamed
- utility-api.mjs handles the feed setup and connections

## User Experience Improvements

### Top Bar Indicators
When app launches:
1. Shows "Loading stocks..." in session date area
2. Shows "Please wait" in session time area
3. Data status shows "🔄 Loading stocks..."
4. Source badge shows "UPSTOX API · LIVE WS" when connected

### Loading Progress
- Shows stock count: "X stocks ready · Y/Z loading"
- Clear visual feedback with emoji indicators
- Real-time progress updates

### After Loading
- Badge shows: "UPSTOX API · LIVE WS" (when WebSocket is connected)
- Status shows: "✅ X stocks loaded from Upstox API. 🟢 WebSocket live stream connected."
- Session date and time are displayed

## Testing
To test the changes:
1. Ensure Upstox credentials are saved in `.cache/credentials/upstox.json`
2. Run `npm start` or `start.cmd`
3. Check console: Should show "Upstox credentials detected. Using Upstox as default provider."
4. Open http://localhost:5173
5. Observe the loading indicators in the top bar
6. Verify "UPSTOX API · LIVE WS" badge appears when loaded

## Fallback Behavior
If Upstox credentials are missing or invalid:
- App automatically falls back to Yahoo Finance
- Console shows: "No Upstox credentials found. Using Yahoo Finance as default provider."
- No manual intervention needed
- User can still manually switch to Upstox via Data source dialog after adding credentials

## Files Modified
1. `server.mjs` - Default provider initialization
2. `public/assets/app.js` - Loading indicators and status messages

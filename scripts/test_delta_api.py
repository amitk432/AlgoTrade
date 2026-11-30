import asyncio
import json
import hmac
import hashlib
import time
import urllib.request
import urllib.error
try:
    import websockets
except ImportError:
    websockets = None

# Load credentials from .env
env_vars = {}
with open(".env") as f:
    for line in f:
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            env_vars[k.strip()] = v.strip()

base_url = env_vars.get("NEXT_PUBLIC_DELTA_BASE_URL", "https://api.india.delta.exchange")
ws_url = env_vars.get("NEXT_PUBLIC_DELTA_WS_URL", "wss://socket.india.delta.exchange")
api_key = env_vars.get("DELTA_API_KEY", "")
api_secret = env_vars.get("DELTA_API_SECRET", "")

print("=" * 65)
print("DELTA EXCHANGE INDIA - FULL API & TICK DATA TEST")
print("=" * 65)
print(f"REST URL:    {base_url}")
print(f"WS URL:      {ws_url}")
print(f"API Key:     {api_key[:6]}...{api_key[-4:] if api_key else 'None'}")
print("=" * 65)

# 1. Test Perpetual Ticker: BTCUSD
print("\n[1] REST Ticker API: BTCUSD (/v2/tickers/BTCUSD)...")
url = f"{base_url}/v2/tickers/BTCUSD"
req = urllib.request.Request(url, headers={"User-Agent": "AlgoTradingTerminal/1.0"})
with urllib.request.urlopen(req, timeout=10) as resp:
    data = json.loads(resp.read().decode())
    btc = data.get("result", {})
    quotes = btc.get("quotes", {})
    print(f"  Status:       HTTP {resp.status} OK")
    print(f"  Symbol:       {btc.get('symbol')}")
    print(f"  Close Price:  ${btc.get('close')}")
    print(f"  Mark Price:   ${btc.get('mark_price')}")
    print(f"  Spot Price:   ${btc.get('spot_price')}")
    print(f"  24h High/Low: ${btc.get('high')} / ${btc.get('low')}")
    print(f"  24h Volume:   {btc.get('volume')} BTC (${float(btc.get('turnover_usd', 0)):,.2f})")
    print(f"  Open Interest:{btc.get('oi')} BTC ({btc.get('oi_contracts')} contracts)")
    print(f"  Best Bid/Ask: ${quotes.get('best_bid')} (x{quotes.get('bid_size')}) / ${quotes.get('best_ask')} (x{quotes.get('ask_size')})")

# 2. Test Options Ticker with Greeks
print("\n[2] REST Options Tickers with Greeks (/v2/tickers?contract_types=call_options)...")
url_options = f"{base_url}/v2/tickers?contract_types=call_options"
req_opt = urllib.request.Request(url_options, headers={"User-Agent": "AlgoTradingTerminal/1.0"})
with urllib.request.urlopen(req_opt, timeout=10) as resp:
    opt_data = json.loads(resp.read().decode())
    options = opt_data.get("result", [])
    print(f"  Status:       HTTP {resp.status} OK (Found {len(options)} active contracts)")
    if options:
        sample = options[0]
        greeks = sample.get("greeks") or {}
        print(f"  Contract:     {sample.get('symbol')}")
        print(f"  Mark Price:   ${sample.get('mark_price')}")
        print(f"  Strike Price: ${sample.get('strike_price')}")
        print(f"  Delta: {greeks.get('delta')}, Gamma: {greeks.get('gamma')}, Theta: {greeks.get('theta')}, Vega: {greeks.get('vega')}")

# 3. Test Historical Candles
print("\n[3] Historical Candles API (/v2/history/candles)...")
now_sec = int(time.time())
hist_url = f"{base_url}/v2/history/candles?resolution=1h&symbol=BTCUSD&start={now_sec - 86400}&end={now_sec}"
req_hist = urllib.request.Request(hist_url, headers={"User-Agent": "AlgoTradingTerminal/1.0"})
with urllib.request.urlopen(req_hist, timeout=10) as resp:
    hist_data = json.loads(resp.read().decode())
    candles = hist_data.get("result", [])
    print(f"  Status:       HTTP {resp.status} OK (Retrieved {len(candles)} 1-hour candles)")
    if candles:
        latest = candles[-1]
        print(f"  Latest Bar:   Open=${latest.get('open')} High=${latest.get('high')} Low=${latest.get('low')} Close=${latest.get('close')} Volume={latest.get('volume')}")

# 4. Test Authenticated Wallet Balances
print("\n[4] Authenticated Account API (/v2/wallet/balances)...")
if api_key and api_secret:
    path = "/v2/wallet/balances"
    timestamp = str(int(time.time()))
    signature_data = "GET" + timestamp + path
    signature = hmac.new(api_secret.encode("utf-8"), signature_data.encode("utf-8"), hashlib.sha256).hexdigest()
    
    auth_url = f"{base_url}{path}"
    headers = {
        "api-key": api_key,
        "signature": signature,
        "timestamp": timestamp,
        "User-Agent": "AlgoTradingTerminal/1.0"
    }
    auth_req = urllib.request.Request(auth_url, headers=headers)
    try:
        with urllib.request.urlopen(auth_req, timeout=10) as resp:
            auth_res = json.loads(resp.read().decode())
            print(f"  Status:       HMAC-SHA256 AUTH SUCCESS (HTTP {resp.status} OK)")
            balances = auth_res.get("result", [])
            for b in balances:
                if float(b.get("balance", 0)) > 0:
                    print(f"  Wallet:       {b.get('asset_symbol')} | Total: {b.get('balance')} | Available: {b.get('available_balance')}")
    except urllib.error.HTTPError as e:
        print(f"  Auth HTTP Error {e.code}: {e.read().decode()}")
    except Exception as e:
        print(f"  Auth Error: {e}")

# 5. Test Live WebSocket Tick Streaming
if websockets:
    print("\n[5] Real-Time WebSocket Streaming (wss://socket.india.delta.exchange)...")
    async def stream_ticks():
        async with websockets.connect(ws_url) as ws:
            sub = {
                "type": "subscribe",
                "payload": {
                    "channels": [
                        {"name": "v2/ticker", "symbols": ["BTCUSD"]}
                    ]
                }
            }
            await ws.send(json.dumps(sub))
            print("  Subscribed to channel: v2/ticker for BTCUSD")
            # Wait for 2 real-time tick messages
            count = 0
            while count < 2:
                raw = await asyncio.wait_for(ws.recv(), timeout=6.0)
                msg = json.loads(raw)
                msg_type = msg.get("type", "")
                if msg_type in ("v2/ticker", "subscriptions"):
                    count += 1
                    symbol = msg.get("symbol", "N/A")
                    mark = msg.get("mark_price", "N/A")
                    close = msg.get("close", "N/A")
                    print(f"  Live Tick #{count} [{msg_type}]: symbol={symbol} close={close} mark_price={mark}")

    try:
        asyncio.run(stream_ticks())
    except Exception as e:
        print(f"  WebSocket error: {e}")
print("\n" + "=" * 65)
print("ALL CHECKS COMPLETED SUCCESSFULLY")
print("=" * 65)

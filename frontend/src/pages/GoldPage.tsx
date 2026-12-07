import { Link } from "react-router-dom";
import { GoldOptionsBacktest } from "../components/forms/GoldOptionsBacktest";

export default function GoldPage() {
  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Gold (XAUT) Options Straddle Backtest</h1>
          <p className="hint">
            Test short ATM Gold option straddles across real Delta Exchange historical option &amp; spot candles.
          </p>
        </div>
        <div className="actions">
          <Link className="button secondary" to="/backtesting?asset=gold">
            Gold Futures Backtest
          </Link>
          <Link className="button secondary" to="/algo-trade?asset=gold">
            Gold Options Algo (Live / Paper) →
          </Link>
        </div>
      </div>
      <GoldOptionsBacktest />
    </div>
  );
}

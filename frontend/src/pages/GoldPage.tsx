import { Link } from "react-router-dom";
import { GoldOptionsBacktest } from "../components/forms/GoldOptionsBacktest";
import { Icon } from "../components/ui/Icon";
import { PageHero } from "../design/Glass";
import "../design/pages/backtest.css";

export default function GoldPage() {
  return (
    <div className="g-page bt-page">
      <PageHero
        title="Gold Options Straddle Backtest"
        subtitle="Test short ATM Gold option straddles across real Delta Exchange historical option & spot candles."
        actions={
          <>
            <Link className="button g-btn-glass" to="/backtesting?asset=gold">
              <Icon name="sliders" width="15" height="15" /> Gold Futures Backtest
            </Link>
            <Link className="button g-btn-glass" to="/algo-trade?asset=gold">
              Gold Options Algo (Live / Paper) <Icon name="arrowRight" width="15" height="15" />
            </Link>
          </>
        }
      />
      <GoldOptionsBacktest />
    </div>
  );
}

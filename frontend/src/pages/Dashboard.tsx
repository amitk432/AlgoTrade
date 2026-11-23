import { Link } from "react-router-dom";
import QuoteChart from "../components/charts/QuoteChart";
import Records from "../components/tables/Records";
export default function Dashboard() {
  return (
    <>
      <h1>Dashboard</h1>
      <div className="desk-grid">
        <QuoteChart />
        <section className="research-card">
          <span className="section-label">Strategy research</span>
          <h2>BTC ATM short straddle</h2>
          <p>
            Replay same-day call and put entries against one-minute BTC options
            data.
          </p>
          <Link className="action-link" to="/backtesting?strategy=result">
            Open backtest <span aria-hidden="true">↗</span>
          </Link>
        </section>
      </div>
      <h2>Paper exposure</h2>
      <Records resource="positions" />
    </>
  );
}

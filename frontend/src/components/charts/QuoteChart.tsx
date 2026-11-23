import { Link } from "react-router-dom";
import {
  CartesianGrid,
  LineChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  YAxis,
} from "recharts";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/axios";
import type { Quote } from "../../types/trading";
export default function QuoteChart() {
  const quotes = useQuery({
    queryKey: ["chart"],
    queryFn: async () => (await api.get<Quote[]>("/markets")).data,
    retry: false,
  });
  const data = quotes.data
    ?.filter((q) => q.symbol === quotes.data?.[0]?.symbol)
    .reverse();
  if (!data?.length)
    return (
      <section className="quote-card">
        <span className="section-label">Market monitor</span>
        <h2>Sampled mark price</h2>
        <p role="status">
          {quotes.isPending
            ? "Loading quotes…"
            : quotes.isError
              ? "Quote history is unavailable."
              : "Fetch a quote to start the price history."}
        </p>
        <Link to="/markets">View markets →</Link>
      </section>
    );
  return (
    <section className="quote-card">
      <span className="section-label">Market monitor</span>
      <h2>{data[0].symbol} · sampled mark price</h2>
      <ResponsiveContainer width="100%" height={180}>
        <LineChart data={data}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <YAxis domain={["auto", "auto"]} />
          <Tooltip />
          <Line dataKey="price" stroke="var(--accent)" strokeWidth={2} />
        </LineChart>
      </ResponsiveContainer>
    </section>
  );
}

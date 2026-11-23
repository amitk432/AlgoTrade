import { submit } from "../api/marketApi";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import Records from "../components/tables/Records";
export default function Markets() {
  const client = useQueryClient();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <h1>Markets</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const v = (k: string) => String(data.get(k));
          setBusy(true);
          try {
            const result = await submit(v("symbol"));
            setMessage(
              "job_id" in result ? "Queued " + result.job_id : "Saved",
            );
            await client.invalidateQueries();
          } catch {
            setMessage("Request failed. Check inputs and operator token.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Symbol <input name="symbol" required placeholder="BTCUSD" />
        </label>
        <button disabled={busy}>Fetch quote</button>
      </form>
      <p role="status">{message}</p>
      <h2>Quote history</h2>
      <Records resource="markets" />
    </>
  );
}

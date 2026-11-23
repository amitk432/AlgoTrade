import { submit } from "../api/orderApi";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import Records from "../components/tables/Records";
export default function Orders() {
  const client = useQueryClient();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <h1>Orders</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const v = (k: string) => String(data.get(k));
          setBusy(true);
          try {
            const result = await submit(
              v("symbol"),
              v("side"),
              Number(v("quantity")),
            );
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
        <label>
          Side{" "}
          <select name="side">
            <option>buy</option>
            <option>sell</option>
          </select>
        </label>
        <label>
          Quantity <input name="quantity" required placeholder="" />
        </label>
        <button disabled={busy}>Place paper order</button>
      </form>
      <p role="status">{message}</p>
      <h2>Order history</h2>
      <Records resource="orders" />
    </>
  );
}

import { submit } from "../api/strategyApi";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import Records from "../components/tables/Records";
export default function Strategies() {
  const client = useQueryClient();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <h1>Strategies</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const v = (k: string) => String(data.get(k));
          setBusy(true);
          try {
            const result = await submit(v("name"), v("kind"));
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
          Strategy name <input name="name" required placeholder="" />
        </label>
        <label>
          Strategy type{" "}
          <select name="kind">
            <option>moving_average</option>
            <option>rsi</option>
          </select>
        </label>
        <button disabled={busy}>Save strategy</button>
      </form>
      <p role="status">{message}</p>
      <h2>Saved strategies</h2>
      <Records resource="strategies" />
    </>
  );
}

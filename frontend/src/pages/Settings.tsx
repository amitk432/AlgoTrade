import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
export default function Settings() {
  const [saved, setSaved] = useState(false);
  const cache = useQueryClient();
  return (
    <>
      <h1>Settings</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sessionStorage.setItem(
            "operator",
            String(new FormData(e.currentTarget).get("token")),
          );
          cache.clear();
          setSaved(true);
          e.currentTarget.reset();
        }}
      >
        <label>
          Operator token{" "}
          <input
            required
            onChange={() => setSaved(false)}
            type="password"
            name="token"
          />
        </label>
        <button>Save for this session</button>
      </form>
      <p role="status">
        {saved ? "Operator token saved for this session." : ""}
      </p>
    </>
  );
}

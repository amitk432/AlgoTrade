import { downloadCsv } from "../../utils/csv";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/axios";
type RecordRow = { id: number } & Record<string, string | number>;
export default function Records({ resource }: { resource: string }) {
  const q = useQuery({
    queryKey: [resource],
    queryFn: async () => (await api.get<RecordRow[]>("/" + resource)).data,
    refetchInterval: 10000,
    retry: false,
  });
  if (q.isPending)
    return (
      <p className="record-state" role="status">
        Loading {resource}…
      </p>
    );
  if (q.isError)
    return (
      <p className="record-state" role="alert">
        Request failed. Check your operator token in Settings and retry.
      </p>
    );
  if (!q.data.length) return <p className="record-state">No {resource} yet.</p>;
  const keys = Object.keys(q.data[0]);
  return (
    <>
      {["trades", "backtests"].includes(resource) && (
        <button
          type="button"
          className="record-export"
          onClick={() => downloadCsv(q.data, resource + ".csv")}
        >
          Export CSV
        </button>
      )}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {keys.map((k) => (
                <th key={k}>{k.replaceAll("_", " ")}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {q.data.map((row) => (
              <tr key={row.id}>
                {keys.map((k) => (
                  <td key={k}>{row[k]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

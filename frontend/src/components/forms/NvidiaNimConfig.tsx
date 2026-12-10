import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getNimModels } from "../../api/aiApi";
import type { UserProfile } from "../../api/authApi";
import { removeProfileNvidiaNim, saveProfileNvidiaNim } from "../../api/profileApi";
import { CustomSelect } from "../ui/CustomSelect";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import { buildReplaceAiKeyConfirm } from "../modals/profileConfirmPresets";
import { Icon } from "../ui/Icon";
import { DataState, Notice, requestError } from "../ui/Workspace";

export function NvidiaNimConfig({
  profile,
  compact = false,
  onUpdated,
  onMessage,
}: {
  profile?: UserProfile | null;
  compact?: boolean;
  onUpdated?: () => void;
  onMessage?: (msg: { kind: "success" | "error"; text: string }) => void;
}) {
  const qc = useQueryClient();
  const confirm = useConfirmDialog();
  const [refreshCatalog, setRefreshCatalog] = useState(false);
  const catalog = useQuery({
    queryKey: ["nvidia-nim-models", refreshCatalog],
    queryFn: () => getNimModels(refreshCatalog),
    staleTime: 60_000 * 10,
  });

  const savedModel = profile?.nvidia_nim_model || catalog.data?.selected_model || catalog.data?.default_model || "nvidia/nemotron-3-ultra-550b-a55b";
  const [apiKey, setApiKey] = useState("");
  const [selectedModel, setSelectedModel] = useState(savedModel);
  const [customModel, setCustomModel] = useState("");
  const [localMsg, setLocalMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    setSelectedModel(savedModel);
  }, [savedModel]);

  const modelOptions = useMemo(() => {
    const base = (catalog.data?.models ?? []).map((m) => ({
      value: m.id,
      label: m.label,
      description: `${m.category} · ${m.id}`,
    }));
    const hasSaved = base.some((o) => o.value === selectedModel);
    if (selectedModel && selectedModel !== "__custom__" && !hasSaved) {
      base.unshift({
        value: selectedModel,
        label: selectedModel,
        description: "Custom build.nvidia.com model ID",
      });
    }
    base.push({
      value: "__custom__",
      label: "Custom Model ID (paste from build.nvidia.com)…",
      description: "Use any model string from NVIDIA Build catalog",
    });
    return base;
  }, [catalog.data?.models, selectedModel]);

  const effectiveModel = selectedModel === "__custom__" ? customModel.trim() : selectedModel;
  const activeModelMeta = catalog.data?.models.find((m) => m.id === effectiveModel);

  function notify(next: { kind: "success" | "error"; text: string }) {
    setLocalMsg(next);
    onMessage?.(next);
  }

  function invalidateAll() {
    void qc.invalidateQueries({ queryKey: ["user-profile"] });
    void qc.invalidateQueries({ queryKey: ["session-status"] });
    void qc.invalidateQueries({ queryKey: ["nvidia-nim-models"] });
    onUpdated?.();
  }

  const saveMut = useMutation({
    mutationFn: () =>
      saveProfileNvidiaNim({
        api_key: apiKey.trim() || undefined,
        model: effectiveModel || undefined,
      }),
    onSuccess: () => {
      setApiKey("");
      if (selectedModel === "__custom__" && customModel.trim()) {
        setSelectedModel(customModel.trim());
        setCustomModel("");
      }
      notify({
        kind: "success",
        text: apiKey.trim()
          ? "NVIDIA NIM API key verified and model selection saved."
          : "NVIDIA NIM model selection updated.",
      });
      invalidateAll();
    },
    onError: (err) => notify({ kind: "error", text: requestError(err, "Could not save NVIDIA NIM settings.") }),
  });

  const removeMut = useMutation({
    mutationFn: removeProfileNvidiaNim,
    onSuccess: () => {
      notify({ kind: "success", text: "NVIDIA NIM API key removed." });
      invalidateAll();
    },
    onError: (err) => notify({ kind: "error", text: requestError(err, "Could not remove NVIDIA NIM key.") }),
  });

  const configured = Boolean(profile?.nvidia_nim_configured || catalog.data?.configured);

  return (
    <div className="stack">
      <div className="actions spread">
        <div className="summary-meta">
          <span className={configured ? "pill pill-gain" : "pill"}>
            {configured
              ? `NVIDIA NIM · ${profile?.nvidia_nim_key_hint || "Configured"}`
              : "NIM Key Missing"}
          </span>
          {catalog.data && (
            <span className="pill">
              {catalog.data.models.length} models · {catalog.data.source === "live" ? "Live API" : catalog.data.source}
            </span>
          )}
        </div>
        <div className="actions">
          <a
            href={catalog.data?.tutorial.catalog_url || "https://build.nvidia.com/models"}
            target="_blank"
            rel="noreferrer"
            className="button secondary row-action"
          >
            build.nvidia.com/models ↗
          </a>
          <button
            type="button"
            className="secondary row-action"
            disabled={catalog.isFetching}
            onClick={() => {
              setRefreshCatalog(true);
              void catalog.refetch();
            }}
          >
            <Icon name="refresh" width="13" height="13" /> {catalog.isFetching ? "Syncing…" : "Sync Models"}
          </button>
        </div>
      </div>

      {!onMessage && localMsg && <Notice kind={localMsg.kind}>{localMsg.text}</Notice>}

      {catalog.isPending ? (
        <DataState kind="loading" title="Fetching NVIDIA NIM model catalog…" />
      ) : (
        <form
          className="form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!configured && !apiKey.trim()) {
              notify({ kind: "error", text: "Paste your NVIDIA NIM API key (nvapi-...) first." });
              return;
            }
            if (selectedModel === "__custom__" && !customModel.trim()) {
              notify({ kind: "error", text: "Enter a model identifier from build.nvidia.com/models." });
              return;
            }
            if (configured && apiKey.trim()) {
              confirm.ask(buildReplaceAiKeyConfirm(() => saveMut.mutate()));
              return;
            }
            saveMut.mutate();
          }}
        >
          <div className={compact ? "fields fields-2" : "fields fields-2"}>
            <label>
              NVIDIA NIM API Key
              <input
                type="password"
                autoComplete="off"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  profile?.nvidia_nim_key_hint
                    ? `Current: ${profile.nvidia_nim_key_hint} (paste new key to replace)`
                    : "nvapi-..."
                }
              />
            </label>
            <label>
              AI Model (build.nvidia.com)
              <CustomSelect
                ariaLabel="Select NVIDIA NIM model"
                value={selectedModel}
                options={modelOptions}
                onChange={setSelectedModel}
              />
            </label>
            {selectedModel === "__custom__" && (
              <label>
                Custom Model ID
                <input
                  type="text"
                  value={customModel}
                  onChange={(e) => setCustomModel(e.target.value)}
                  placeholder="e.g. nvidia/nemotron-3-ultra-550b-a55b"
                  required
                />
              </label>
            )}
          </div>

          {activeModelMeta && (
            <p className="hint">
              <strong>{activeModelMeta.category}:</strong> {activeModelMeta.summary}
              {activeModelMeta.context_window ? ` (${activeModelMeta.context_window.toLocaleString()} tokens)` : ""}
            </p>
          )}

          <div className="actions end">
            {configured && (
              <button
                type="button"
                className="danger"
                disabled={removeMut.isPending}
                onClick={() =>
                  confirm.ask({
                    tone: "danger",
                    icon: "sparkles",
                    badge: "CREDENTIAL VAULT",
                    title: "Remove NVIDIA NIM API Key?",
                    description: `Delete saved key${profile?.nvidia_nim_key_hint ? ` (${profile.nvidia_nim_key_hint})` : ""} from your profile?`,
                    note: "Personal AI Advisor suggestions and custom NVIDIA NIM email briefs will fall back to server defaults if available.",
                    confirmLabel: "Remove NIM Key",
                    onConfirm: () => removeMut.mutate(),
                  })
                }
              >
                Remove NIM Key
              </button>
            )}
            <button type="submit" disabled={saveMut.isPending}>
              <Icon name="sparkles" width="15" height="15" />{" "}
              {saveMut.isPending
                ? apiKey.trim()
                  ? "Verifying with NVIDIA NIM…"
                  : "Saving…"
                : apiKey.trim()
                  ? "Verify & Save NIM Key"
                  : "Save Model Selection"}
            </button>
          </div>
        </form>
      )}

      {catalog.data?.tutorial && (
        <details className="disclosure">
          <summary>
            NVIDIA NIM Setup Guide &amp; API Details{" "}
            <span className="hint">(from build.nvidia.com/models)</span>
          </summary>
          <div className="stack nim-tutorial">
            <ol className="nim-steps">
              {catalog.data.tutorial.steps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
            <pre className="nim-code mono">{catalog.data.tutorial.curl_example}</pre>
          </div>
        </details>
      )}
      {confirm.dialog}
    </div>
  );
}

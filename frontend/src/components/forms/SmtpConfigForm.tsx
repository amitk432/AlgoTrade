import { type FormEvent, useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { UserProfile } from "../../api/authApi";
import { deleteSmtpConfig, saveSmtpConfig, sendDigestNow, testSmtpConfig } from "../../api/profileApi";
import { Icon } from "../ui/Icon";
import { requestError } from "../ui/Workspace";

interface Props {
  profile: UserProfile | undefined;
  compact?: boolean;
  onUpdated: () => Promise<void> | void;
  onMessage: (msg: { kind: "success" | "error"; text: string }) => void;
}

export function SmtpConfigForm({ profile, compact = false, onUpdated, onMessage }: Props) {
  const [enabled, setEnabled] = useState(false);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("587");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [fromAddr, setFromAddr] = useState("");
  const [toAddr, setToAddr] = useState("");
  const [useTls, setUseTls] = useState(true);
  const [digestEnabled, setDigestEnabled] = useState(false);
  const [digestInterval, setDigestInterval] = useState("60");

  useEffect(() => {
    if (!profile) return;
    setEnabled(Boolean(profile.smtp_enabled));
    setHost(profile.smtp_host ?? "");
    setPort(String(profile.smtp_port ?? 587));
    setUser(profile.smtp_user ?? "");
    setFromAddr(profile.smtp_from ?? "");
    setToAddr(profile.smtp_to ?? profile.email ?? "");
    setUseTls(profile.smtp_use_tls ?? true);
    setDigestEnabled(Boolean(profile.digest_email_enabled));
    setDigestInterval(String(profile.digest_interval_minutes ?? 60));
  }, [profile]);

  const saveMut = useMutation({
    mutationFn: () =>
      saveSmtpConfig({
        smtp_enabled: enabled,
        smtp_host: host.trim() || null,
        smtp_port: Number(port) || 587,
        smtp_user: user.trim() || null,
        smtp_password: password.trim() || null,
        smtp_from: fromAddr.trim() || null,
        smtp_to: toAddr.trim() || null,
        smtp_use_tls: useTls,
        digest_email_enabled: digestEnabled,
        digest_interval_minutes: Math.max(5, Number(digestInterval) || 60),
      }),
    onSuccess: async () => {
      setPassword("");
      await onUpdated();
      onMessage({ kind: "success", text: "SMTP notification settings saved." });
    },
    onError: (err) => onMessage({ kind: "error", text: requestError(err, "Could not save SMTP settings") }),
  });

  const testMut = useMutation({
    mutationFn: () => testSmtpConfig(),
    onSuccess: (res) => {
      onMessage({
        kind: "success",
        text: res.message || `Test email sent to ${res.recipient || "your recipient"}.`,
      });
    },
    onError: (err) => onMessage({ kind: "error", text: requestError(err, "Could not send test email") }),
  });

  const digestMut = useMutation({
    mutationFn: () => sendDigestNow(),
    onSuccess: async (res) => {
      await onUpdated();
      onMessage({
        kind: "success",
        text: res.message || `AI Account Digest sent to ${res.recipient || "your recipient"}.`,
      });
    },
    onError: (err) => onMessage({ kind: "error", text: requestError(err, "Could not send AI account digest") }),
  });

  const clearMut = useMutation({
    mutationFn: () => deleteSmtpConfig(),
    onSuccess: async () => {
      setPassword("");
      await onUpdated();
      onMessage({ kind: "success", text: "SMTP settings cleared." });
    },
    onError: (err) => onMessage({ kind: "error", text: requestError(err, "Could not clear SMTP settings") }),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveMut.mutate();
  };

  const hasSavedConfig = Boolean(profile?.smtp_configured || profile?.smtp_host || profile?.smtp_enabled);

  return (
    <form className="form" onSubmit={onSubmit}>
      <div className="actions spread">
        <label className="check" style={{ fontWeight: 600 }}>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          Enable Email Alerts for All Trading &amp; Risk Actions
        </label>
        <span className={`pill ${profile?.smtp_configured ? "ok" : ""}`}>
          {profile?.smtp_configured ? "SMTP Ready" : "Not Configured"}
        </span>
      </div>

      <div className={compact ? "fields fields-2" : "fields fields-3"}>
        <label>
          Recipient Email (To)
          <input
            type="email"
            value={toAddr}
            onChange={(e) => setToAddr(e.target.value)}
            placeholder={profile?.email || "alerts@example.com"}
          />
        </label>
        <label>
          SMTP Host
          <input
            type="text"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder="smtp.gmail.com"
          />
        </label>
        <label>
          SMTP Port
          <input
            type="number"
            min={1}
            max={65535}
            value={port}
            onChange={(e) => setPort(e.target.value)}
            placeholder="587"
          />
        </label>
        <label>
          SMTP Username
          <input
            type="text"
            autoComplete="off"
            value={user}
            onChange={(e) => setUser(e.target.value)}
            placeholder="you@gmail.com"
          />
        </label>
        <label>
          SMTP Password / App Password
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={profile?.smtp_password_set ? "Saved (leave blank to keep)" : "Enter SMTP password"}
          />
        </label>
        <label>
          From Address (Optional)
          <input
            type="email"
            value={fromAddr}
            onChange={(e) => setFromAddr(e.target.value)}
            placeholder="Delta Research Alerts <you@gmail.com>"
          />
        </label>
      </div>

      <label className="check">
        <input
          type="checkbox"
          checked={useTls}
          onChange={(e) => setUseTls(e.target.checked)}
        />
        Use STARTTLS (recommended for port 587; uncheck for SSL port 465 or plain port 25)
      </label>

      <div className="modal-sep stack" style={{ paddingTop: "12px" }}>
        <div className="actions spread">
          <label className="check" style={{ fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={digestEnabled}
              onChange={(e) => setDigestEnabled(e.target.checked)}
            />
            Scheduled AI Account Digest (Active Trades + Today vs Yesterday · Nemotron Ultra)
          </label>
        </div>
        <div className="fields fields-2">
          <label>
            Digest Interval
            <select value={digestInterval} onChange={(e) => setDigestInterval(e.target.value)}>
              <option value="15">Every 15 minutes</option>
              <option value="30">Every 30 minutes</option>
              <option value="60">Every 1 hour</option>
              <option value="120">Every 2 hours</option>
              <option value="240">Every 4 hours</option>
              <option value="360">Every 6 hours</option>
              <option value="720">Every 12 hours</option>
              <option value="1440">Daily (24 hours)</option>
            </select>
          </label>
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
            <span className="hint" style={{ margin: 0 }}>
              {profile?.digest_last_sent_at
                ? `Last digest sent: ${new Date(profile.digest_last_sent_at).toLocaleString()}`
                : "Uses nvidia/nemotron-3-ultra-550b-a55b with automatic model fallback."}
            </span>
          </div>
        </div>
      </div>

      <p className="hint">
        Triggers rich HTML emails on manual orders, straddles, position closes, algo entries, breakeven/trailing SL locks, stop-loss/take-profit exits, balance protection, and scheduled AI account digests.
      </p>

      <div className="actions end">
        {hasSavedConfig && (
          <button
            type="button"
            className="danger"
            disabled={clearMut.isPending}
            onClick={() => clearMut.mutate()}
          >
            Clear SMTP
          </button>
        )}
        <button
          type="button"
          className="secondary"
          disabled={testMut.isPending || !profile?.smtp_configured}
          onClick={() => testMut.mutate()}
          title={!profile?.smtp_configured ? "Save and enable SMTP settings first" : "Send a sample action email"}
        >
          {testMut.isPending ? "Sending…" : "Send Test Email"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={digestMut.isPending || !profile?.smtp_configured}
          onClick={() => digestMut.mutate()}
          title={!profile?.smtp_configured ? "Save SMTP settings first" : "Generate & send AI Account Digest now"}
        >
          {digestMut.isPending ? "Analyzing…" : "Send AI Digest Now"}
        </button>
        <button type="submit" disabled={saveMut.isPending}>
          <Icon name="check" width="15" height="15" />{" "}
          {saveMut.isPending ? "Saving…" : "Save SMTP Settings"}
        </button>
      </div>
    </form>
  );
}

import { type FormEvent, useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { UserProfile } from "../../api/authApi";
import { deleteSmtpConfig, saveSmtpConfig, sendDigestNow, testSmtpConfig } from "../../api/profileApi";
import { CustomSelect } from "../ui/CustomSelect";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import { Icon } from "../ui/Icon";
import { requestError } from "../ui/Workspace";

const DIGEST_INTERVAL_OPTS = [
  { value: "15", label: "Every 15 minutes" },
  { value: "30", label: "Every 30 minutes" },
  { value: "60", label: "Every 1 hour" },
  { value: "120", label: "Every 2 hours" },
  { value: "240", label: "Every 4 hours" },
  { value: "360", label: "Every 6 hours" },
  { value: "720", label: "Every 12 hours" },
  { value: "1440", label: "Daily (24 hours)" },
];

interface Props {
  profile: UserProfile | undefined;
  compact?: boolean;
  onUpdated: () => Promise<void> | void;
  onMessage: (msg: { kind: "success" | "error"; text: string }) => void;
}

export function SmtpConfigForm({ profile, compact = false, onUpdated, onMessage }: Props) {
  const confirm = useConfirmDialog();
  const [enabled, setEnabled] = useState(false);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("587");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [fromAddr, setFromAddr] = useState("");
  const [toAddr, setToAddr] = useState("");
  const [useTls, setUseTls] = useState(true);
  const [digestEnabled, setDigestEnabled] = useState(false);
  const [digestInterval, setDigestInterval] = useState("1440");
  const [digestTime, setDigestTime] = useState("09:00");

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
    setDigestInterval(String(profile.digest_interval_minutes ?? 1440));
    setDigestTime(profile.digest_time_ist ?? "09:00");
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
        digest_interval_minutes: Math.max(5, Number(digestInterval) || 1440),
        digest_time_ist: digestTime || "09:00",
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
    if (profile?.smtp_enabled && !enabled) {
      confirm.ask({
        tone: "warning",
        icon: "bell",
        badge: "ALERTS OFF",
        title: "Disable SMTP Email Alerts?",
        description: "Turn off automated trade execution, stop-loss, trailing SL, and balance protection emails?",
        note: "Saved SMTP credentials are kept, but no email alerts or scheduled digests will be delivered while disabled.",
        confirmLabel: "Save & Disable Alerts",
        onConfirm: () => saveMut.mutate(),
      });
      return;
    }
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
            <CustomSelect
              ariaLabel="Digest Interval"
              value={digestInterval}
              options={DIGEST_INTERVAL_OPTS}
              onChange={setDigestInterval}
            />
          </label>
          <label>
            Digest Time (IST)
            <input
              type="time"
              value={digestTime}
              onChange={(e) => setDigestTime(e.target.value)}
            />
          </label>
        </div>
        <span className="hint" style={{ margin: 0 }}>
          {profile?.digest_last_sent_at
            ? `Last digest sent: ${new Date(profile.digest_last_sent_at).toLocaleString()} · Daily digests trigger at ${digestTime || "09:00"} IST.`
            : `Daily digests default to 09:00 IST morning brief with Today vs Yesterday P&L and open exposure.`}
        </span>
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
            onClick={() =>
              confirm.ask({
                tone: "danger",
                icon: "trash",
                badge: "CREDENTIALS",
                title: "Clear Saved SMTP Settings?",
                description: `Delete SMTP host (${host || "configured server"}), credentials, and disable automated email delivery.`,
                note: "All trade notifications, SL/TP alerts, and AI Account Digests will stop until reconfigured.",
                confirmLabel: "Clear SMTP",
                onConfirm: () => clearMut.mutate(),
              })
            }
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
          onClick={() =>
            confirm.ask({
              tone: "primary",
              icon: "sparkles",
              badge: "AI DIGEST",
              title: "Send AI Account Digest Now?",
              description: `Generate a fresh AI portfolio review and send it to ${toAddr || profile?.email || "your configured recipient"}?`,
              confirmLabel: "Send AI Digest",
              onConfirm: () => digestMut.mutate(),
            })
          }
          title={!profile?.smtp_configured ? "Save SMTP settings first" : "Generate & send AI Account Digest now"}
        >
          {digestMut.isPending ? "Analyzing…" : "Send AI Digest Now"}
        </button>
        <button type="submit" disabled={saveMut.isPending}>
          <Icon name="check" width="15" height="15" />{" "}
          {saveMut.isPending ? "Saving…" : "Save SMTP Settings"}
        </button>
      </div>
      {confirm.dialog}
    </form>
  );
}

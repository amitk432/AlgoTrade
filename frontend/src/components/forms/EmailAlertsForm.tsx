import { CustomTimePicker } from "../ui/TimePicker";
import { type FormEvent, useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { UserProfile } from "../../api/authApi";
import { saveEmailAlerts, sendDigestNow, sendTestEmail } from "../../api/profileApi";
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

/** Email preferences only: the sender and mail server are fixed by the app; alerts go to the sign-in email. */
export function EmailAlertsForm({ profile, onUpdated, onMessage }: Props) {
  const confirm = useConfirmDialog();
  const [enabled, setEnabled] = useState(true);
  const [digestEnabled, setDigestEnabled] = useState(false);
  const [digestInterval, setDigestInterval] = useState("1440");
  const [digestTime, setDigestTime] = useState("09:00");

  useEffect(() => {
    if (!profile) return;
    setEnabled(profile.email_alerts_enabled ?? true);
    setDigestEnabled(Boolean(profile.digest_email_enabled));
    const iv = profile.digest_interval_minutes ?? 1440;
    setDigestInterval(String(iv < 15 ? 15 : iv));
    setDigestTime(profile.digest_time_ist ?? "09:00");
  }, [profile]);

  const recipient = profile?.email || "";
  const ready = Boolean(profile?.email_service_ready && recipient);

  const saveMut = useMutation({
    mutationFn: () =>
      saveEmailAlerts({
        email_alerts_enabled: enabled,
        digest_email_enabled: digestEnabled,
        digest_interval_minutes: Math.max(15, Number(digestInterval) || 1440),
        digest_time_ist: digestTime || "09:00",
      }),
    onSuccess: async () => {
      await onUpdated();
      onMessage({ kind: "success", text: "Email preferences saved." });
    },
    onError: (err) => onMessage({ kind: "error", text: requestError(err, "Could not save email preferences") }),
  });

  const testMut = useMutation({
    mutationFn: () => sendTestEmail(),
    onSuccess: (res) => onMessage({ kind: "success", text: `Test email sent to ${res.recipient || recipient}.` }),
    onError: (err) => onMessage({ kind: "error", text: requestError(err, "Could not send test email") }),
  });

  const digestMut = useMutation({
    mutationFn: () => sendDigestNow(),
    onSuccess: async (res) => {
      await onUpdated();
      onMessage({ kind: "success", text: `AI account digest sent to ${res.recipient || recipient}.` });
    },
    onError: (err) => onMessage({ kind: "error", text: requestError(err, "Could not send AI account digest") }),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (profile?.email_alerts_enabled !== false && !enabled) {
      confirm.ask({
        tone: "warning",
        icon: "bell",
        badge: "ALERTS OFF",
        title: "Turn off email alerts?",
        description: "Trade execution, stop-loss, trailing SL and balance protection emails will stop.",
        note: "Scheduled digests also pause while alerts are off. Sign-in codes are still emailed.",
        confirmLabel: "Save and turn off",
        onConfirm: () => saveMut.mutate(),
      });
      return;
    }
    saveMut.mutate();
  };

  return (
    <form className="form" onSubmit={onSubmit}>
      <div className="actions spread">
        <label className="check" style={{ fontWeight: 600 }}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Email me about trading and risk actions
        </label>
      </div>

      <p className="hint" style={{ margin: 0 }}>
        {recipient
          ? <>Sent to <strong>{recipient}</strong> from <strong>{profile?.email_sender || "Delta Research"}</strong>. Replies reach the Delta Research inbox.</>
          : "Add an email to your profile (or sign in with Google) to receive alerts."}
        {profile && !profile.email_service_ready && " The email service is not configured on this server yet."}
      </p>

      <div className="modal-sep stack" style={{ paddingTop: "12px" }}>
        <label className="check" style={{ fontWeight: 600 }}>
          <input type="checkbox" checked={digestEnabled} onChange={(e) => setDigestEnabled(e.target.checked)} />
          Scheduled AI account digest (active trades, today vs yesterday)
        </label>
        <div className="fields fields-2">
          <label>
            Digest interval
            <CustomSelect ariaLabel="Digest interval" value={digestInterval} options={DIGEST_INTERVAL_OPTS} onChange={setDigestInterval} />
          </label>
          <label>
            Digest time (IST)
            <CustomTimePicker ariaLabel="Digest time (IST)" value={digestTime} onChange={setDigestTime}/>
          </label>
        </div>
        <span className="hint" style={{ margin: 0 }}>
          {profile?.digest_last_sent_at
            ? `Last digest sent: ${new Date(profile.digest_last_sent_at).toLocaleString()} · Daily digests go out at ${digestTime || "09:00"} IST.`
            : "Daily digests default to a 09:00 IST morning brief."}
        </span>
      </div>

      <div className="actions end">
        <button
          type="button"
          className="secondary"
          disabled={testMut.isPending || !ready}
          onClick={() => testMut.mutate()}
          title={ready ? "Send a sample alert email" : "Email service or recipient not available"}
        >
          {testMut.isPending ? "Sending…" : "Send test email"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={digestMut.isPending || !ready}
          onClick={() =>
            confirm.ask({
              tone: "primary",
              icon: "sparkles",
              badge: "AI DIGEST",
              title: "Send AI account digest now?",
              description: `Generate a fresh AI portfolio review and send it to ${recipient}?`,
              confirmLabel: "Send AI digest",
              onConfirm: () => digestMut.mutate(),
            })
          }
        >
          {digestMut.isPending ? "Analyzing…" : "Send AI digest now"}
        </button>
        <button type="submit" disabled={saveMut.isPending}>
          <Icon name="check" width="15" height="15" /> {saveMut.isPending ? "Saving…" : "Save"}
        </button>
      </div>
      {confirm.dialog}
    </form>
  );
}

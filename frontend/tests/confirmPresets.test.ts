// Run: node --test tests/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildBalanceProtectionConfirm,
  buildRemoveDeltaKeyConfirm,
  buildRemoveOperatorTokenConfirm,
  buildReplaceDeltaKeyConfirm,
  buildUnlinkGoogleConfirm,
  buildUpdatePasswordConfirm,
} from "../src/components/modals/profileConfirmPresets.ts";

test("buildBalanceProtectionConfirm: disabling previously armed protection uses danger tone", () => {
  const req = buildBalanceProtectionConfirm(
    {
      wasEnabled: true,
      protectionEnabled: false,
      maxLossValue: "50",
      maxLossUnit: "usd",
      breakevenEnabled: false,
      breakevenActivation: "20",
      breakevenUnit: "percent",
      breakevenProfit: "1",
      trailingEnabled: false,
      defaultSlTpEnabled: false,
      trailActivation: "20",
      trailActivateUnit: "percent",
      trailOffset: "50",
      trailOffsetUnit: "percent",
    },
    () => {},
  );
  assert.equal(req.tone, "danger");
  assert.equal(req.badge, "DISABLING GUARD");
  assert.equal(req.confirmLabel, "Disable Protection");
  assert.equal(req.details?.[0]?.value, "Disabled");
  assert.equal(req.details?.[1]?.value, "Off");
});

test("buildBalanceProtectionConfirm: active percent + trailing settings summarize cleanly", () => {
  const req = buildBalanceProtectionConfirm(
    {
      wasEnabled: false,
      protectionEnabled: true,
      maxLossValue: "12",
      maxLossUnit: "percent",
      breakevenEnabled: true,
      breakevenActivation: "20",
      breakevenUnit: "percent",
      breakevenProfit: "1",
      trailingEnabled: true,
      defaultSlTpEnabled: false,
      trailActivation: "25",
      trailActivateUnit: "percent",
      trailOffset: "50",
      trailOffsetUnit: "percent",
    },
    () => {},
  );
  assert.equal(req.tone, "warning");
  assert.equal(req.badge, "RISK GUARDRAILS");
  assert.equal(req.details?.[1]?.value, "-12% Day Capital");
  assert.match(String(req.details?.[2]?.value), /20% of TP -> Fees \+ \$1/);
  assert.match(String(req.details?.[3]?.value), /25% of TP -> -50% Peak/);
});

test("credential and security confirmation presets expose consistent tones and labels", () => {
  const noop = () => {};
  const rmDelta = buildRemoveDeltaKeyConfirm("L5tL••••FF3w", noop);
  assert.equal(rmDelta.tone, "danger");
  assert.match(String(rmDelta.description), /L5tL••••FF3w/);

  const repDelta = buildReplaceDeltaKeyConfirm("L5tL••••FF3w", noop);
  assert.equal(repDelta.tone, "warning");
  assert.equal(repDelta.confirmLabel, "Verify & Replace Key");

  const rmOp = buildRemoveOperatorTokenConfirm(noop);
  assert.equal(rmOp.tone, "danger");

  const unlink = buildUnlinkGoogleConfirm(noop);
  assert.equal(unlink.tone, "warning");
  assert.equal(unlink.busyLabel, "Unlinking…");

  const pw = buildUpdatePasswordConfirm(noop);
  assert.equal(pw.tone, "warning");
  assert.equal(pw.confirmLabel, "Update Password");
});

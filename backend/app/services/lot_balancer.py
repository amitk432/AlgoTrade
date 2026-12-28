"""Equal-premium CE/PE lot balancing calculator for BTC/XAUT options.

Supports:
1. Total-lots split (default for Algo & manual straddles): given `total_lots` (T)
   and dynamic CE/PE premiums, splits T across CE and PE so both legs carry equal
   total premium value while keeping `ce_lots + pe_lots == total_lots`.
2. Bidirectional single-leg balancing:
   - CE -> PE: PE Lots = (CE Premium / PE Premium) * CE Lots
   - PE -> CE: CE Lots = (PE Premium / CE Premium) * PE Lots
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass
from typing import Literal

from app.services.finance_math import (
    DEFAULT_BTC_OPTION_CONTRACT_VALUE,
    option_fee_per_btc,
)

BaseSide = Literal["CE", "PE", "ce", "pe"]
RoundingMode = Literal["nearest", "floor", "ceil"]


@dataclass(frozen=True)
class LotBalanceResult:
    mode: Literal["total_split", "ce_to_pe", "pe_to_ce"]
    base_side: Literal["CE", "PE"] | None
    ce_lots: int
    pe_lots: int
    total_lots: int
    ce_lots_raw: float
    pe_lots_raw: float
    ce_premium: float
    pe_premium: float
    contract_value: float
    ce_btc_qty: float
    pe_btc_qty: float
    ce_premium_value_usd: float
    pe_premium_value_usd: float
    total_premium_value_usd: float
    premium_imbalance_usd: float
    premium_imbalance_pct: float

    def to_dict(self) -> dict:
        return asdict(self)


def _validate_positive_finite(name: str, value: float) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} must be a valid number.") from exc
    if not math.isfinite(v) or v <= 0:
        raise ValueError(f"{name} must be greater than zero.")
    return v


def _round_to_step(raw: float, lot_step: int, rounding: RoundingMode = "nearest") -> int:
    scaled = raw / lot_step
    if rounding == "floor":
        units = math.floor(scaled)
    elif rounding == "ceil":
        units = math.ceil(scaled)
    else:
        units = round(scaled)
    return max(lot_step, units * lot_step)


def _build_result(
    *,
    mode: Literal["total_split", "ce_to_pe", "pe_to_ce"],
    base_side: Literal["CE", "PE"] | None,
    ce_lots: int,
    pe_lots: int,
    ce_lots_raw: float,
    pe_lots_raw: float,
    ce_premium: float,
    pe_premium: float,
    contract_value: float,
) -> LotBalanceResult:
    ce_btc = round(ce_lots * contract_value, 6)
    pe_btc = round(pe_lots * contract_value, 6)
    ce_val = round(ce_lots * contract_value * ce_premium, 4)
    pe_val = round(pe_lots * contract_value * pe_premium, 4)
    total_val = round(ce_val + pe_val, 4)
    imb = round(abs(ce_val - pe_val), 4)
    low = min(ce_val, pe_val)
    imb_pct = round((imb / low) * 100.0, 2) if low > 0 else 0.0
    return LotBalanceResult(
        mode=mode,
        base_side=base_side,
        ce_lots=ce_lots,
        pe_lots=pe_lots,
        total_lots=ce_lots + pe_lots,
        ce_lots_raw=round(ce_lots_raw, 4),
        pe_lots_raw=round(pe_lots_raw, 4),
        ce_premium=round(ce_premium, 4),
        pe_premium=round(pe_premium, 4),
        contract_value=contract_value,
        ce_btc_qty=ce_btc,
        pe_btc_qty=pe_btc,
        ce_premium_value_usd=ce_val,
        pe_premium_value_usd=pe_val,
        total_premium_value_usd=total_val,
        premium_imbalance_usd=imb,
        premium_imbalance_pct=imb_pct,
    )


def split_total_lots(
    total_lots: float,
    ce_premium: float,
    pe_premium: float,
    *,
    contract_value: float = DEFAULT_BTC_OPTION_CONTRACT_VALUE,
    lot_step: int = 1,
    rounding: RoundingMode = "nearest",
) -> LotBalanceResult:
    """Split `total_lots` across CE and PE so both legs carry equal total premium value."""
    total_raw = _validate_positive_finite("total_lots", total_lots)
    ce_prem = _validate_positive_finite("ce_premium", ce_premium)
    pe_prem = _validate_positive_finite("pe_premium", pe_premium)
    cv = _validate_positive_finite("contract_value", contract_value)
    if not isinstance(lot_step, int) or isinstance(lot_step, bool) or lot_step <= 0:
        raise ValueError("lot_step must be a positive integer.")

    total_int = _round_to_step(total_raw, lot_step, rounding)
    if total_int < 2 * lot_step:
        raise ValueError(f"total_lots must be at least {2 * lot_step} to split across both legs.")

    denom = ce_prem + pe_prem
    ce_raw = total_int * (pe_prem / denom)
    pe_raw = total_int * (ce_prem / denom)

    ce_lots = _round_to_step(ce_raw, lot_step, rounding)
    max_ce = total_int - lot_step
    ce_lots = max(lot_step, min(ce_lots, max_ce))
    pe_lots = total_int - ce_lots

    return _build_result(
        mode="total_split",
        base_side=None,
        ce_lots=ce_lots,
        pe_lots=pe_lots,
        ce_lots_raw=ce_raw,
        pe_lots_raw=pe_raw,
        ce_premium=ce_prem,
        pe_premium=pe_prem,
        contract_value=cv,
    )


def balance_ce_to_pe(
    ce_lots: float,
    ce_premium: float,
    pe_premium: float,
    *,
    contract_value: float = DEFAULT_BTC_OPTION_CONTRACT_VALUE,
    lot_step: int = 1,
    rounding: RoundingMode = "nearest",
) -> LotBalanceResult:
    """Calculate PE lots from CE lots: PE Lots = (CE Premium / PE Premium) * CE Lots."""
    ce_raw = _validate_positive_finite("ce_lots", ce_lots)
    ce_prem = _validate_positive_finite("ce_premium", ce_premium)
    pe_prem = _validate_positive_finite("pe_premium", pe_premium)
    cv = _validate_positive_finite("contract_value", contract_value)
    if not isinstance(lot_step, int) or isinstance(lot_step, bool) or lot_step <= 0:
        raise ValueError("lot_step must be a positive integer.")

    ce_int = _round_to_step(ce_raw, lot_step, rounding)
    pe_raw = (ce_prem / pe_prem) * ce_int
    pe_int = _round_to_step(pe_raw, lot_step, rounding)
    return _build_result(
        mode="ce_to_pe",
        base_side="CE",
        ce_lots=ce_int,
        pe_lots=pe_int,
        ce_lots_raw=ce_raw,
        pe_lots_raw=pe_raw,
        ce_premium=ce_prem,
        pe_premium=pe_prem,
        contract_value=cv,
    )


def balance_pe_to_ce(
    pe_lots: float,
    ce_premium: float,
    pe_premium: float,
    *,
    contract_value: float = DEFAULT_BTC_OPTION_CONTRACT_VALUE,
    lot_step: int = 1,
    rounding: RoundingMode = "nearest",
) -> LotBalanceResult:
    """Calculate CE lots from PE lots: CE Lots = (PE Premium / CE Premium) * PE Lots."""
    pe_raw = _validate_positive_finite("pe_lots", pe_lots)
    ce_prem = _validate_positive_finite("ce_premium", ce_premium)
    pe_prem = _validate_positive_finite("pe_premium", pe_premium)
    cv = _validate_positive_finite("contract_value", contract_value)
    if not isinstance(lot_step, int) or isinstance(lot_step, bool) or lot_step <= 0:
        raise ValueError("lot_step must be a positive integer.")

    pe_int = _round_to_step(pe_raw, lot_step, rounding)
    ce_raw = (pe_prem / ce_prem) * pe_int
    ce_int = _round_to_step(ce_raw, lot_step, rounding)
    return _build_result(
        mode="pe_to_ce",
        base_side="PE",
        ce_lots=ce_int,
        pe_lots=pe_int,
        ce_lots_raw=ce_raw,
        pe_lots_raw=pe_raw,
        ce_premium=ce_prem,
        pe_premium=pe_prem,
        contract_value=cv,
    )


def calculate_balanced_lots(
    base_side: BaseSide,
    base_lots: float,
    ce_premium: float,
    pe_premium: float,
    *,
    contract_value: float = DEFAULT_BTC_OPTION_CONTRACT_VALUE,
    lot_step: int = 1,
    rounding: RoundingMode = "nearest",
) -> LotBalanceResult:
    """Bidirectional dispatcher: accepts either CE or PE as the starting leg."""
    side = str(base_side).strip().upper()
    if side == "CE":
        return balance_ce_to_pe(base_lots, ce_premium, pe_premium, contract_value=contract_value, lot_step=lot_step, rounding=rounding)
    if side == "PE":
        return balance_pe_to_ce(base_lots, ce_premium, pe_premium, contract_value=contract_value, lot_step=lot_step, rounding=rounding)
    raise ValueError("base_side must be 'CE' or 'PE'.")


def expected_leg_lots(cycle, symbol: str) -> int:
    """Return the exact expected lot size for one leg of an algo cycle (falls back to lots_per_leg)."""
    fallback = abs(int(getattr(cycle, "lots_per_leg", 0) or 0))
    if symbol and symbol == getattr(cycle, "call_symbol", ""):
        call_lots = getattr(cycle, "call_lots", None)
        return abs(int(call_lots)) if call_lots else fallback
    if symbol and symbol == getattr(cycle, "put_symbol", ""):
        put_lots = getattr(cycle, "put_lots", None)
        return abs(int(put_lots)) if put_lots else fallback
    return fallback


@dataclass(frozen=True)
class AutoLotSizingResult:
    raw_capital_usd: float
    effective_capital_usd: float
    capital_pct: float
    buffer_pct: float
    target_budget_usd: float
    buffer_reserved_usd: float
    usable_budget_usd: float
    ce_lev: int
    pe_lev: int
    normalize_equal_premium: bool
    ce_lots: int
    pe_lots: int
    total_lots: int
    est_margin_usd: float
    est_roundtrip_fees_usd: float
    est_total_req_usd: float
    combined_entry_prem_usd: float
    combined_credit_usd: float
    est_sl_loss_usd: float
    sl_risk_pct_of_capital: float
    capped_by: tuple[str, ...]
    warnings: tuple[str, ...]

    def to_dict(self) -> dict:
        data = asdict(self)
        data["capped_by"] = list(self.capped_by)
        data["warnings"] = list(self.warnings)
        return data


def _allocate_total_for_straddle(
    total: int,
    ce_mark: float,
    pe_mark: float,
    cv_ce: float,
    cv_pe: float,
    *,
    normalize_equal_premium: bool,
    lot_step: int = 1,
) -> tuple[int, int]:
    """Allocate `total` lots between CE and PE, flooring to `lot_step`."""
    if total < 2 * lot_step:
        return 0, 0
    if normalize_equal_premium and ce_mark > 0 and pe_mark > 0:
        ce_val = ce_mark * cv_ce
        pe_val = pe_mark * cv_pe
        denom = ce_val + pe_val
        if denom > 0:
            ce_raw = total * (pe_val / denom)
            ce_l = round(ce_raw / lot_step) * lot_step
            ce_l = max(lot_step, min(ce_l, total - lot_step))
            pe_l = total - ce_l
            return ce_l, pe_l
    leg = (total // (2 * lot_step)) * lot_step
    if leg < lot_step:
        return 0, 0
    return leg, leg


def calculate_auto_straddle_lots(
    *,
    capital_usd: float,
    capital_pct: float = 75.0,
    buffer_pct: float = 5.0,
    spot: float,
    ce_mark: float,
    pe_mark: float,
    ce_lev: int = 100,
    pe_lev: int = 100,
    contract_value_ce: float = DEFAULT_BTC_OPTION_CONTRACT_VALUE,
    contract_value_pe: float | None = None,
    normalize_equal_premium: bool = False,
    capital_ceiling_usd: float | None = None,
    max_total_lots: int | None = None,
    sl_value: float = 50.0,
    sl_unit: str = "percent",
    max_sl_risk_pct: float | None = None,
    lot_step: int = 1,
) -> AutoLotSizingResult:
    """Compute safe, floored (ce_lots, pe_lots) from capital %, leverage, round-trip fees, and buffer.

    Margin uses Delta's independent full leg margin (`qty * spot / leverage`) plus round-trip taker
    fees incl. 18% GST (`2 * option_fee_per_btc`). Buffer % applies even at 100% allocation.
    """
    cv_ce = float(contract_value_ce) if contract_value_ce and contract_value_ce > 0 else DEFAULT_BTC_OPTION_CONTRACT_VALUE
    cv_pe = float(contract_value_pe) if contract_value_pe and contract_value_pe > 0 else cv_ce
    raw_cap = max(0.0, float(capital_usd)) if math.isfinite(float(capital_usd)) else 0.0
    pct = max(0.0, min(100.0, float(capital_pct)))
    buf_pct = max(0.0, min(50.0, float(buffer_pct)))
    lev_ce = max(1, int(ce_lev or 1))
    lev_pe = max(1, int(pe_lev or 1))
    step = max(1, int(lot_step or 1))
    ce_m = max(0.0, float(ce_mark or 0.0))
    pe_m = max(0.0, float(pe_mark or 0.0))
    sp = max(0.0, float(spot or 0.0))

    capped_by: list[str] = []
    warnings: list[str] = []

    eff_cap = raw_cap
    if capital_ceiling_usd is not None and float(capital_ceiling_usd) > 0 and eff_cap > float(capital_ceiling_usd):
        eff_cap = float(capital_ceiling_usd)
        capped_by.append("capital_ceiling")

    target_budget = eff_cap * (pct / 100.0)
    buffer_reserved = target_budget * (buf_pct / 100.0)
    usable_budget = max(0.0, target_budget - buffer_reserved)

    if sp <= 0 or usable_budget <= 0:
        if sp <= 0:
            warnings.append("Spot price unavailable for auto sizing.")
        else:
            warnings.append("Usable capital is $0 after applying allocation and buffer.")
        return AutoLotSizingResult(
            raw_capital_usd=round(raw_cap, 2),
            effective_capital_usd=round(eff_cap, 2),
            capital_pct=round(pct, 2),
            buffer_pct=round(buf_pct, 2),
            target_budget_usd=round(target_budget, 2),
            buffer_reserved_usd=round(buffer_reserved, 2),
            usable_budget_usd=round(usable_budget, 2),
            ce_lev=lev_ce,
            pe_lev=lev_pe,
            normalize_equal_premium=bool(normalize_equal_premium),
            ce_lots=0,
            pe_lots=0,
            total_lots=0,
            est_margin_usd=0.0,
            est_roundtrip_fees_usd=0.0,
            est_total_req_usd=0.0,
            combined_entry_prem_usd=round(ce_m + pe_m, 2),
            combined_credit_usd=0.0,
            est_sl_loss_usd=0.0,
            sl_risk_pct_of_capital=0.0,
            capped_by=tuple(capped_by),
            warnings=tuple(warnings),
        )

    ce_margin_unit = cv_ce * (sp / lev_ce)
    pe_margin_unit = cv_pe * (sp / lev_pe)
    ce_fee_unit = cv_ce * (2.0 * option_fee_per_btc(sp, ce_m))
    pe_fee_unit = cv_pe * (2.0 * option_fee_per_btc(sp, pe_m))
    ce_cost_unit = ce_margin_unit + ce_fee_unit
    pe_cost_unit = pe_margin_unit + pe_fee_unit

    def _cost(c_l: int, p_l: int) -> tuple[float, float, float]:
        marg = c_l * ce_margin_unit + p_l * pe_margin_unit
        fees = c_l * ce_fee_unit + p_l * pe_fee_unit
        return marg, fees, marg + fees

    def _credit(c_l: int, p_l: int) -> float:
        return c_l * cv_ce * ce_m + p_l * cv_pe * pe_m

    def _sl_loss(c_l: int, p_l: int) -> float:
        if c_l <= 0 or p_l <= 0:
            return 0.0
        val = max(0.0, float(sl_value or 0.0))
        if sl_unit == "percent":
            return _credit(c_l, p_l) * (val / 100.0)
        if sl_unit == "points":
            scale = (c_l * cv_ce + p_l * cv_pe) / 2.0
            return val * scale
        return val

    use_norm = bool(normalize_equal_premium and ce_m > 0 and pe_m > 0)
    if use_norm:
        ce_val = ce_m * cv_ce
        pe_val = pe_m * cv_pe
        denom = ce_val + pe_val
        w_ce = pe_val / denom
        w_pe = ce_val / denom
        weighted_cost = w_ce * ce_cost_unit + w_pe * pe_cost_unit
        est_total = math.floor(usable_budget / (weighted_cost * step)) * step if weighted_cost > 0 else 0
        # Handle tiny rounding overshoot when integer split slightly favors the pricier-margin leg.
        ce_lots, pe_lots = _allocate_total_for_straddle(
            est_total, ce_m, pe_m, cv_ce, cv_pe, normalize_equal_premium=True, lot_step=step
        )
        while ce_lots > 0 and pe_lots > 0 and _cost(ce_lots, pe_lots)[2] > usable_budget + 1e-9:
            est_total -= step
            ce_lots, pe_lots = _allocate_total_for_straddle(
                est_total, ce_m, pe_m, cv_ce, cv_pe, normalize_equal_premium=True, lot_step=step
            )
    else:
        pair_cost = ce_cost_unit + pe_cost_unit
        leg_qty = math.floor(usable_budget / (pair_cost * step)) * step if pair_cost > 0 else 0
        ce_lots = pe_lots = max(0, leg_qty)

    # Hard total lots cap
    if max_total_lots is not None and int(max_total_lots) >= 2 * step and (ce_lots + pe_lots) > int(max_total_lots):
        cap_total = (int(max_total_lots) // step) * step
        ce_lots, pe_lots = _allocate_total_for_straddle(
            cap_total, ce_m, pe_m, cv_ce, cv_pe, normalize_equal_premium=use_norm, lot_step=step
        )
        capped_by.append("max_total_lots")

    # Max SL risk % of effective capital (evaluated against combined entry premium)
    if max_sl_risk_pct is not None and float(max_sl_risk_pct) > 0 and ce_lots > 0 and pe_lots > 0:
        allowed_sl = eff_cap * (float(max_sl_risk_pct) / 100.0)
        cur_sl = _sl_loss(ce_lots, pe_lots)
        if cur_sl > allowed_sl + 1e-9:
            if sl_unit in ("percent", "points"):
                ratio = allowed_sl / cur_sl if cur_sl > 0 else 0.0
                if use_norm:
                    target_total = math.floor(((ce_lots + pe_lots) * ratio) / step) * step
                    ce_lots, pe_lots = _allocate_total_for_straddle(
                        target_total, ce_m, pe_m, cv_ce, cv_pe, normalize_equal_premium=True, lot_step=step
                    )
                    while ce_lots > 0 and pe_lots > 0 and _sl_loss(ce_lots, pe_lots) > allowed_sl + 1e-9:
                        target_total -= step
                        ce_lots, pe_lots = _allocate_total_for_straddle(
                            target_total, ce_m, pe_m, cv_ce, cv_pe, normalize_equal_premium=True, lot_step=step
                        )
                else:
                    target_leg = math.floor((ce_lots * ratio) / step) * step
                    ce_lots = pe_lots = max(0, target_leg)
                    while ce_lots > 0 and _sl_loss(ce_lots, pe_lots) > allowed_sl + 1e-9:
                        ce_lots -= step
                        pe_lots -= step
                capped_by.append("max_sl_risk_pct")
            else:
                warnings.append(
                    f"Fixed SL (${cur_sl:,.2f}) exceeds max SL risk {float(max_sl_risk_pct):g}% (${allowed_sl:,.2f})."
                )

    if ce_lots < step or pe_lots < step:
        ce_lots = pe_lots = 0
        warnings.append(
            f"Insufficient usable budget (${usable_budget:,.2f}) for at least {step} CE + {step} PE lot after {buf_pct:g}% buffer & round-trip fees."
        )

    marg, fees, total_req = _cost(ce_lots, pe_lots)
    credit = _credit(ce_lots, pe_lots)
    sl_loss = _sl_loss(ce_lots, pe_lots)
    sl_risk_pct = (sl_loss / eff_cap * 100.0) if eff_cap > 0 else 0.0

    if ce_lots > 0 and pe_lots > 0 and sl_risk_pct > 25.0 and "max_sl_risk_pct" not in capped_by:
        warnings.append(
            f"Estimated SL loss (${sl_loss:,.2f}) is {sl_risk_pct:.1f}% of capital (${eff_cap:,.2f})."
        )

    return AutoLotSizingResult(
        raw_capital_usd=round(raw_cap, 2),
        effective_capital_usd=round(eff_cap, 2),
        capital_pct=round(pct, 2),
        buffer_pct=round(buf_pct, 2),
        target_budget_usd=round(target_budget, 2),
        buffer_reserved_usd=round(buffer_reserved, 2),
        usable_budget_usd=round(usable_budget, 2),
        ce_lev=lev_ce,
        pe_lev=lev_pe,
        normalize_equal_premium=use_norm,
        ce_lots=ce_lots,
        pe_lots=pe_lots,
        total_lots=ce_lots + pe_lots,
        est_margin_usd=round(marg, 2),
        est_roundtrip_fees_usd=round(fees, 2),
        est_total_req_usd=round(total_req, 2),
        combined_entry_prem_usd=round(ce_m + pe_m, 2),
        combined_credit_usd=round(credit, 2),
        est_sl_loss_usd=round(sl_loss, 2),
        sl_risk_pct_of_capital=round(sl_risk_pct, 1),
        capped_by=tuple(capped_by),
        warnings=tuple(warnings),
    )


def clamp_lots_to_depth(
    ce_lots: int,
    pe_lots: int,
    ce_depth: float,
    pe_depth: float,
) -> tuple[int, int]:
    """Proportionally scale (ce_lots, pe_lots) down to fit available L2 bid depth."""
    if ce_lots <= 0 or pe_lots <= 0:
        return 0, 0
    if ce_depth >= ce_lots and pe_depth >= pe_lots:
        return ce_lots, pe_lots
    if ce_depth < 1 or pe_depth < 1:
        return 0, 0
    ratio = min(ce_depth / ce_lots, pe_depth / pe_lots, 1.0)
    new_ce = math.floor(ce_lots * ratio)
    new_pe = math.floor(pe_lots * ratio)
    if new_ce < 1 or new_pe < 1:
        return 0, 0
    return new_ce, new_pe

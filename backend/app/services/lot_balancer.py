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

from app.services.finance_math import DEFAULT_BTC_OPTION_CONTRACT_VALUE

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

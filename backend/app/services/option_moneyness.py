"""Shared option leg moneyness parsing, validation, formatting, and strike selection.

Supported values (all fit within the existing VARCHAR(8) DB columns):
  - "atm"
  - "atm+1" .. "atm+5", "atm-1" .. "atm-5"  (steps above / below the ATM strike)
  - "otm" (legacy alias for "otm+1"), "otm+1" .. "otm+5"
  - "itm" (legacy alias for "itm+1"), "itm+1" .. "itm+5"
"""

from __future__ import annotations

import re
from collections.abc import Iterable

MAX_MONEYNESS_STEP = 5

_MONEYNESS_RE = re.compile(r"^(atm|otm|itm)(?:([+-])([0-5]))?$")


def validate_moneyness(value: object) -> str:
    """Validate and normalize a call/put moneyness token."""
    raw = str(value or "atm").strip().lower()
    m = _MONEYNESS_RE.match(raw)
    if not m:
        raise ValueError(
            "Invalid leg moneyness. Use atm (or atm+0), atm+1..atm+5, atm-1..atm-5, "
            "otm/otm+1..otm+5, or itm/itm+1..itm+5."
        )
    base, sign, step_str = m.groups()
    step = int(step_str) if step_str is not None else None
    if base in ("otm", "itm") and (sign == "-" or step == 0):
        raise ValueError(
            f"{base.upper()} offset must be +1..+5; use atm (or atm+0) for the nearest strike."
        )
    if base == "atm" and (sign is None or step == 0):
        return "atm"
    if base in ("otm", "itm") and sign is None:
        return base  # preserve legacy stored values ("otm", "itm")
    return f"{base}{sign}{step}"


def parse_moneyness(mode: str | None) -> tuple[str, int]:
    """Return `(base, signed_step)` where `otm`/`itm` default to step `+1` and `atm` to `0`."""
    norm = validate_moneyness(mode)
    if norm == "atm":
        return "atm", 0
    if norm in ("otm", "itm"):
        return norm, 1
    m = _MONEYNESS_RE.match(norm)
    assert m is not None
    base, sign, step_str = m.groups()
    step = int(step_str) if step_str else 1
    return base, -step if sign == "-" else step


def format_moneyness(mode: str | None) -> str:
    """Human-readable uppercase label (e.g. 'otm' -> 'OTM+1', 'atm+2' -> 'ATM+2')."""
    try:
        base, step = parse_moneyness(mode)
    except ValueError:
        return str(mode or "ATM").upper()
    if base == "atm":
        if step == 0:
            return "ATM"
        return f"ATM+{step}" if step > 0 else f"ATM{step}"
    return f"{base.upper()}+{step}"


def select_leg_strike(
    strikes: Iterable[float],
    atm_strike: float,
    spot: float,
    mode: str | None,
    *,
    is_call: bool,
) -> float | None:
    """Pick the strike matching `mode` from a leg's available strikes (same expiry).

    - `atm`: returns `atm_strike` (nearest strike shared by CE and PE).
    - `atm+N` / `atm-N`: N-th strike strictly above / below `atm_strike` on this leg's ladder.
    - `otm` / `otm+N`: N-th strike strictly out-of-the-money relative to `spot` (excluding `atm_strike`).
    - `itm` / `itm+N`: N-th strike strictly in-the-money relative to `spot` (excluding `atm_strike`).

    Returns `None` when the requested step exceeds the listed strikes (never substitutes silently).
    """
    try:
        base, step = parse_moneyness(mode)
    except ValueError:
        return None
    if base == "atm" and step == 0:
        return atm_strike

    unique = sorted(float(s) for s in strikes)
    if base == "atm":
        if step > 0:
            candidates = [s for s in unique if s > atm_strike]
            idx = step - 1
        else:
            candidates = [s for s in reversed(unique) if s < atm_strike]
            idx = abs(step) - 1
        return candidates[idx] if idx < len(candidates) else None

    # ITM / OTM: Calls are OTM above spot & ITM below spot; Puts are opposite.
    is_above = (base == "otm") == is_call
    if is_above:
        candidates = [s for s in unique if s > spot and s != atm_strike]
    else:
        candidates = [s for s in reversed(unique) if s < spot and s != atm_strike]
    idx = abs(step) - 1
    return candidates[idx] if 0 <= idx < len(candidates) else None

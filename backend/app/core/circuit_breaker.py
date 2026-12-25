from time import monotonic


class CircuitBreaker:
    """Closed until `threshold` failures in a row, then open for `cooldown` seconds, then one trial call.

    Never put this in front of exchange calls: it could block a protective close.
    """

    def __init__(self, threshold: int, cooldown: float):
        self.threshold, self.cooldown = threshold, cooldown
        self.failures = 0
        self.open_until = 0.0

    def allow(self) -> bool:
        if self.failures < self.threshold:
            return True
        now = monotonic()
        if now < self.open_until:
            return False
        self.open_until = now + self.cooldown  # half-open: others keep waiting while this trial runs
        return True

    def success(self) -> None:
        self.failures = 0

    def failure(self) -> None:
        self.failures += 1
        if self.failures >= self.threshold:
            self.open_until = monotonic() + self.cooldown

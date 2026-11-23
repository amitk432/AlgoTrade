from typing import Protocol


class Signal(Protocol):
    def __call__(self, closes: list[float]) -> int: ...

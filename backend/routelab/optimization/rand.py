"""BufferedRandom — fast scalar random draws from one seeded NumPy Generator.

NumPy's per-call overhead dominates when a GA draws millions of tiny random
numbers. This wrapper pulls uniforms in blocks of 4096 and serves them from
Python, keeping runs exactly reproducible for a given seed.
"""

from __future__ import annotations

import numpy as np


class BufferedRandom:
    def __init__(self, rng: np.random.Generator | int | None = None, block: int = 4096):
        self.generator = rng if isinstance(rng, np.random.Generator) else np.random.default_rng(rng)
        self._block = block
        self._buf: list[float] = []
        self._pos = 0

    def random(self) -> float:
        if self._pos >= len(self._buf):
            self._buf = self.generator.random(self._block).tolist()
            self._pos = 0
        v = self._buf[self._pos]
        self._pos += 1
        return v

    def integer(self, high: int) -> int:
        """Uniform integer in [0, high)."""
        return min(int(self.random() * high), high - 1)

    def distinct(self, high: int, k: int) -> list[int]:
        if k > high:
            raise ValueError("cannot draw more distinct integers than available")
        out: list[int] = []
        while len(out) < k:
            v = self.integer(high)
            if v not in out:
                out.append(v)
        return out

    def permutation(self, n: int) -> np.ndarray:
        return self.generator.permutation(n)


def as_buffered(rng) -> BufferedRandom:
    return rng if isinstance(rng, BufferedRandom) else BufferedRandom(rng)

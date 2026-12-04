"""Сглаживание метрик: One-Euro — меньше дребезга без задержки на быстрых движениях.

Один фильтр на метрику, шаг — время между кадрами. Используется в `core.session`
(состояние клиента) и в замерах (`tools/bench_pose.py`).
"""

from __future__ import annotations

import math

# --- сглаживание метрик: One-Euro ------------------------------------------
class _LowPass:
    """Однополюсный ФНЧ с переменным коэффициентом."""

    def __init__(self):
        self.y = None

    def __call__(self, x, alpha):
        self.y = x if self.y is None else alpha * x + (1.0 - alpha) * self.y
        return self.y


def _alpha(cutoff_hz, dt):
    tau = 1.0 / (2.0 * math.pi * cutoff_hz)
    return 1.0 / (1.0 + tau / max(dt, 1e-4))


class OneEuro:
    """Адаптивный фильтр: сильно сглаживает в покое, слабо — на быстром движении.

    Именно он спасает от «дребезга» угла у порога, из-за которого автомат повторов
    дёргается туда-сюда. min_cutoff — агрессивность в покое, beta — насколько
    отпускать фильтр при росте скорости.
    """

    def __init__(self, min_cutoff=0.8, beta=0.02, d_cutoff=1.0):
        self.min_cutoff = min_cutoff
        self.beta = beta
        self.d_cutoff = d_cutoff
        self.x_prev = None
        self.xf = _LowPass()
        self.dxf = _LowPass()

    def __call__(self, x, dt):
        if self.x_prev is None:
            self.x_prev = x
        dx = (x - self.x_prev) / max(dt, 1e-4)
        self.x_prev = x
        dx_hat = self.dxf(dx, _alpha(self.d_cutoff, dt))
        cutoff = self.min_cutoff + self.beta * abs(dx_hat)
        return self.xf(x, _alpha(cutoff, dt))


SMOOTHED_KEYS = (
    "knee_l", "knee_r", "knee", "trunk", "hip_l", "hip_r", "elbow_l", "elbow_r",
    "foot_lift", "foot_reach", "hands_overhead", "wrist_span", "ankle_span", "hip_height",
)


class MetricSmoother:
    """Набор One-Euro фильтров: свой на каждую метрику и на каждую сторону."""

    def __init__(self, keys=SMOOTHED_KEYS):
        self.filters = {k: OneEuro() for k in keys}
        self.last_t = None

    def apply(self, metrics, t_ms):
        dt = 1.0 / 15.0 if self.last_t is None else max(1e-3, min((t_ms - self.last_t) / 1000.0, 0.5))
        self.last_t = t_ms
        out = dict(metrics)
        for k, f in self.filters.items():
            if k in out and isinstance(out[k], (int, float)):
                out[k] = round(f(float(out[k]), dt), 3)
        return out



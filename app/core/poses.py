"""Эталонные скелеты поз: 13 точек из `static/figures.json` в системе тела.

Сравнение «человек ↔ эталон» нужно и подсказкам голосом, и раскраске скелета на
клиенте (там те же числа считаются по точкам кадра).
"""

from __future__ import annotations

import json
import math

import voice_guidance as voice

from .paths import FIGURES_PATH

# --- эталонный скелет позы ---------------------------------------------------
# Порядок точек задаётся модулем голосовых подсказок, чтобы индексы совпадали
# и при сравнении с эталоном, и при формулировке команды.
TARGET_JOINTS = voice.JOINTS

_FIGURES_CACHE: dict = {}
_TARGET_CACHE: dict = {}


def load_figures() -> dict:
    """Скелеты человечков из figures.json (те же, что рисуются в плитках)."""
    global _FIGURES_CACHE
    if not _FIGURES_CACHE:
        try:
            _FIGURES_CACHE = json.loads(FIGURES_PATH.read_text(encoding="utf-8")).get("figures", {})
        except Exception:  # noqa: BLE001
            _FIGURES_CACHE = {}
    return _FIGURES_CACHE


def figure_target(figure_name: str):
    """Эталонный скелет позы в единицах торса: начало в центре таза, +y вверх.

    Координаты иллюстрации (100x100, y вниз) переводятся в систему тела, которую
    использует нормализация: x — «вправо по человеку», y — вверх, масштаб — торс.
    """
    if figure_name in _TARGET_CACHE:
        return _TARGET_CACHE[figure_name]
    fig = load_figures().get(figure_name)
    if not fig:
        return None
    hip = fig["hip"]
    sho_mid = [(fig["shoulders"][0][0] + fig["shoulders"][1][0]) / 2,
               (fig["shoulders"][0][1] + fig["shoulders"][1][1]) / 2]
    torso = math.hypot(sho_mid[0] - hip[0], sho_mid[1] - hip[1]) or 1.0
    # полуширина таза: у иллюстраций таз — одна точка, разводим символически
    hip_half = 0.22 * torso
    # «голова» в скелете — это точка носа (индекс 0 MediaPipe), а в иллюстрации
    # нарисован центр головы. Ставим её анатомически: над линией плеч.
    head_pt = [sho_mid[0], sho_mid[1] - 0.32 * torso]
    raw = [
        head_pt,
        fig["shoulders"][0], fig["shoulders"][1],
        fig["elbows"][0], fig["elbows"][1],
        fig["wrists"][0], fig["wrists"][1],
        [hip[0] - hip_half, hip[1]], [hip[0] + hip_half, hip[1]],
        fig["knees"][0], fig["knees"][1],
        fig["ankles"][0], fig["ankles"][1],
    ]
    # x инвертируем: иллюстрация нарисована «как видит наблюдатель», а в системе тела
    # +x — вправо по человеку (зеркально для фронтальной камеры)
    joints = [[round(-(pt[0] - hip[0]) / torso, 3), round(-(pt[1] - hip[1]) / torso, 3)]
              for pt in raw]
    _TARGET_CACHE[figure_name] = joints
    return joints


def user_joints(metrics):
    """Точки пользователя в том же порядке и той же системе (единицы торса)."""
    norm = (metrics or {}).get("norm")
    if not norm or len(norm) < 33:
        return None
    return [[norm[i][0], norm[i][1]] for i in voice.MP_INDEX]


def compare_with_target(metrics, figure_name):
    """Сравнение скелета с эталоном. Возвращает (эталон, ошибки по точкам).

    Пробуем оба варианта — как есть и зеркально по x: иллюстрация нарисована для
    наблюдателя, а человек может стоять и спиной. Берём тот, где расхождение меньше.
    """
    target = figure_target(figure_name)
    user = user_joints(metrics)
    if not target or not user:
        return None, None
    mirrored = [[-pt[0], pt[1]] for pt in target]

    def errors_for(cand):
        out = []
        for i, (t, u) in enumerate(zip(cand, user)):
            dx, dy = u[0] - t[0], u[1] - t[1]
            out.append((i, dx, dy, math.hypot(dx, dy)))
        return out

    err_a = errors_for(target)
    err_b = errors_for(mirrored)
    mean_a = sum(e[3] for e in err_a) / len(err_a)
    mean_b = sum(e[3] for e in err_b) / len(err_b)
    if mean_b < mean_a:
        return mirrored, err_b
    return target, err_a



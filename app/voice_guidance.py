#!/usr/bin/env python3
"""Голосовые подсказки: из расхождения скелета с эталоном — короткая команда.

Алгоритм:

1. **какие точки расходятся** — берём смещения точек пользователя относительно
   эталонной позы (`dist` в долях торса) и отбрасываем те, что в пределах шума;
2. **какой это паттерн** — прогоняем расхождения по таблице `PATTERNS`: каждая
   запись описывает узнаваемую ситуацию («обе кисти ниже цели», «колени ниже
   цели, стопы на месте», «стопы ближе друг к другу, чем в эталоне») и даёт
   короткую фразу;
3. **фраза** — берём самый приоритетный паттерн (при повторных подсказках —
   следующий по приоритету), а если ни один не подошёл, отдаём запасную фразу
   про самую «промахнувшуюся» точку.

Система координат — как в нормализации fitaura: `dx > 0` значит «пользователь
правее цели» (точку нужно левее), `dy > 0` — «выше цели» (точку нужно ниже),
единица — длина торса.

Модуль самодостаточен: знает порядок точек, пороги и все формулировки.
Сервер только передаёт ему список ошибок и получает готовую строку.

    from voice_guidance import describe
    hint = describe(errors, rank=0)      # {"phrase": "Ноги шире", ...} или None
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

# Порядок точек задаётся сервером при сравнении с эталоном и повторяется здесь.
JOINTS = ["head", "l_sho", "r_sho", "l_elb", "r_elb", "l_wri", "r_wri",
          "l_hip", "r_hip", "l_kne", "r_kne", "l_ank", "r_ank"]

# Минимальный промах, который стоит озвучивать (в долях торса).
THRESHOLD = 0.18

# Голова в иллюстрациях нарисована приблизительно, поэтому порог для неё выше.
HEAD_THRESHOLD = 0.45

# Как называть точку, когда паттерн не сработал (родительный падеж).
JOINT_NAMES = {
    "head": "голову",
    "l_sho": "левого плеча", "r_sho": "правого плеча",
    "l_elb": "левого локтя", "r_elb": "правого локтя",
    "l_wri": "левого запястья", "r_wri": "правого запястья",
    "l_hip": "левого бедра", "r_hip": "правого бедра",
    "l_kne": "левого колена", "r_kne": "правого колена",
    "l_ank": "левой стопы", "r_ank": "правой стопы",
}


class Deltas:
    """Смещения точек пользователя относительно эталона."""

    def __init__(self, errors):
        self._map: dict[str, tuple[float, float, float]] = {}
        for idx, dx, dy, dist in errors or []:
            if 0 <= idx < len(JOINTS):
                self._map[JOINTS[idx]] = (float(dx), float(dy), float(dist))

    def has(self, name: str) -> bool:
        return name in self._map

    def dx(self, name: str) -> float:
        return self._map.get(name, (0.0, 0.0, 0.0))[0]

    def dy(self, name: str) -> float:
        return self._map.get(name, (0.0, 0.0, 0.0))[1]

    def dist(self, name: str) -> float:
        return self._map.get(name, (0.0, 0.0, 0.0))[2]

    def limit(self, name: str) -> float:
        return HEAD_THRESHOLD if name == "head" else THRESHOLD

    # --- примитивы, из которых собраны паттерны ---
    def off(self, name: str, k: float = 1.0) -> bool:
        """Точка заметно разошлась с эталоном."""
        return self.dist(name) >= self.limit(name) * k

    def up(self, name: str, k: float = 1.0) -> bool:
        """Точка ниже цели — её нужно поднять."""
        return self.off(name, k) and self.dy(name) <= -self.limit(name) * k * 0.7

    def down(self, name: str, k: float = 1.0) -> bool:
        """Точка выше цели — её нужно опустить."""
        return self.off(name, k) and self.dy(name) >= self.limit(name) * k * 0.7

    def left(self, name: str, k: float = 1.0) -> bool:
        """Точка правее цели — её нужно левее."""
        return self.off(name, k) and self.dx(name) >= self.limit(name) * k * 0.7

    def right(self, name: str, k: float = 1.0) -> bool:
        """Точка левее цели — её нужно правее."""
        return self.off(name, k) and self.dx(name) <= -self.limit(name) * k * 0.7

    def calm(self, *names: str, k: float = 1.0) -> bool:
        """Все перечисленные точки в норме (не мешают паттерну)."""
        return all(not self.off(n, k) for n in names)


@dataclass(frozen=True)
class Pattern:
    """Узнаваемая ситуация и короткая команда для неё."""

    code: str
    phrase: str
    priority: int
    test: Callable[[Deltas], bool]

    def matches(self, d: Deltas) -> bool:
        return self.test(d)


def _both(d: Deltas, check, *names: str) -> bool:
    return all(check(d, n) for n in names)


PATTERNS: list[Pattern] = [
    # ---------- руки целиком ----------
    Pattern("arms_up", "Руки выше", 92,
            lambda d: d.up("l_wri") and d.up("r_wri")),
    Pattern("arms_down", "Руки ниже", 92,
            lambda d: d.down("l_wri") and d.down("r_wri")),
    Pattern("arms_wide", "Руки шире, в стороны", 90,
            lambda d: d.left("l_wri") and d.right("r_wri")),
    Pattern("arms_tight", "Руки вдоль тела", 90,
            lambda d: d.right("l_wri") and d.left("r_wri")),
    Pattern("arms_forward", "Руки перед собой", 70,
            lambda d: d.right("l_wri") and d.right("r_wri")),
    Pattern("arms_back", "Руки назад", 70,
            lambda d: d.left("l_wri") and d.left("r_wri")),

    # ---------- одна рука ----------
    Pattern("arm_l_up", "Левую руку выше", 74,
            lambda d: d.up("l_wri") and d.calm("r_wri")),
    Pattern("arm_l_down", "Левую руку ниже", 74,
            lambda d: d.down("l_wri") and d.calm("r_wri")),
    Pattern("arm_r_up", "Правую руку выше", 74,
            lambda d: d.up("r_wri") and d.calm("l_wri")),
    Pattern("arm_r_down", "Правую руку ниже", 74,
            lambda d: d.down("r_wri") and d.calm("l_wri")),
    Pattern("arm_l_wide", "Левую руку в сторону", 72,
            lambda d: d.left("l_wri") and d.calm("r_wri")),
    Pattern("arm_r_wide", "Правую руку в сторону", 72,
            lambda d: d.right("r_wri") and d.calm("l_wri")),
    Pattern("arm_l_tight", "Прижмите левую руку к телу", 72,
            lambda d: d.right("l_wri") and d.calm("r_wri")),
    Pattern("arm_r_tight", "Прижмите правую руку к телу", 72,
            lambda d: d.left("r_wri") and d.calm("l_wri")),

    # ---------- локти и плечи ----------
    Pattern("elbows_out", "Локти ближе к корпусу", 66,
            lambda d: d.left("l_elb") and d.right("r_elb")),
    Pattern("elbows_in", "Локти разведите", 66,
            lambda d: d.right("l_elb") and d.left("r_elb")),
    Pattern("elbow_l_fix", "Поправьте левый локоть", 60,
            lambda d: d.off("l_elb") and d.calm("r_elb")),
    Pattern("elbow_r_fix", "Поправьте правый локоть", 60,
            lambda d: d.off("r_elb") and d.calm("l_elb")),
    Pattern("shoulders_slant", "Выровняйте плечи", 68,
            lambda d: (d.up("l_sho") and d.down("r_sho")) or (d.down("l_sho") and d.up("r_sho"))),
    Pattern("shoulder_l_up", "Поднимите левое плечо", 62,
            lambda d: d.up("l_sho") and d.calm("r_sho")),
    Pattern("shoulder_l_down", "Опустите левое плечо", 62,
            lambda d: d.down("l_sho") and d.calm("r_sho")),
    Pattern("shoulder_r_up", "Поднимите правое плечо", 62,
            lambda d: d.up("r_sho") and d.calm("l_sho")),
    Pattern("shoulder_r_down", "Опустите правое плечо", 62,
            lambda d: d.down("r_sho") and d.calm("l_sho")),

    # ---------- ноги целиком ----------
    Pattern("legs_wider", "Ноги шире", 92,
            lambda d: d.left("l_ank") and d.right("r_ank")),
    Pattern("legs_together", "Ноги вместе", 92,
            lambda d: d.right("l_ank") and d.left("r_ank")),
    Pattern("bend_legs", "Согните ноги", 90,
            lambda d: d.down("l_kne") and d.down("r_kne")),
    Pattern("straighten_legs", "Выпрямите ноги", 90,
            lambda d: d.up("l_kne") and d.up("r_kne")),
    Pattern("knees_in", "Колени сведите", 78,
            lambda d: d.right("l_kne") and d.left("r_kne")),
    Pattern("knees_out", "Колени в стороны", 78,
            lambda d: d.left("l_kne") and d.right("r_kne")),

    # ---------- одна нога ----------
    Pattern("bend_leg_l", "Согните левую ногу", 76,
            lambda d: d.down("l_kne") and d.calm("r_kne")),
    Pattern("bend_leg_r", "Согните правую ногу", 76,
            lambda d: d.down("r_kne") and d.calm("l_kne")),
    Pattern("straighten_leg_l", "Выпрямите левую ногу", 74,
            lambda d: d.up("l_kne") and d.calm("r_kne")),
    Pattern("straighten_leg_r", "Выпрямите правую ногу", 74,
            lambda d: d.up("r_kne") and d.calm("l_kne")),
    Pattern("knee_l_out", "Левое колено в сторону", 70,
            lambda d: d.left("l_kne") and d.calm("r_kne")),
    Pattern("knee_l_in", "Левое колено к центру", 70,
            lambda d: d.right("l_kne") and d.calm("r_kne")),
    Pattern("knee_r_out", "Правое колено в сторону", 70,
            lambda d: d.left("r_kne") and d.calm("l_kne")),
    Pattern("knee_r_in", "Правое колено к центру", 70,
            lambda d: d.right("r_kne") and d.calm("l_kne")),
    Pattern("foot_l_up", "Левую стопу выше", 68,
            lambda d: d.up("l_ank") and d.calm("r_ank")),
    Pattern("foot_l_down", "Левую стопу ниже", 68,
            lambda d: d.down("l_ank") and d.calm("r_ank")),
    Pattern("foot_r_up", "Правую стопу выше", 68,
            lambda d: d.up("r_ank") and d.calm("l_ank")),
    Pattern("foot_r_down", "Правую стопу ниже", 68,
            lambda d: d.down("r_ank") and d.calm("l_ank")),

    # ---------- таз ----------
    Pattern("hips_down", "Таз ниже", 80,
            lambda d: d.down("l_hip") and d.down("r_hip")),
    Pattern("hips_up", "Таз выше", 80,
            lambda d: d.up("l_hip") and d.up("r_hip")),
    Pattern("hips_left", "Таз левее", 72,
            lambda d: d.left("l_hip") and d.left("r_hip")),
    Pattern("hips_right", "Таз правее", 72,
            lambda d: d.right("l_hip") and d.right("r_hip")),
    Pattern("hips_slant", "Выровняйте таз", 70,
            lambda d: (d.up("l_hip") and d.down("r_hip")) or (d.down("l_hip") and d.up("r_hip"))),

    # ---------- голова ----------
    Pattern("head_up", "Голову выше", 64,
            lambda d: d.up("head")),
    Pattern("head_down", "Голову ниже", 64,
            lambda d: d.down("head")),
    Pattern("head_left", "Голову левее", 60,
            lambda d: d.left("head")),
    Pattern("head_right", "Голову правее", 60,
            lambda d: d.right("head")),

]


def diverging(errors) -> list[tuple[str, float, float, float]]:
    """Шаг 1: какие точки реально расходятся с эталоном."""
    d = Deltas(errors)
    out = []
    for name in JOINTS:
        if d.has(name) and d.off(name):
            out.append((name, d.dx(name), d.dy(name), d.dist(name)))
    out.sort(key=lambda row: -row[3])
    return out


def detect(errors) -> list[Pattern]:
    """Шаг 2: какие паттерны подходят, от самого приоритетного."""
    d = Deltas(errors)
    matched = [p for p in PATTERNS if p.matches(d)]
    matched.sort(key=lambda p: -p.priority)
    return matched


def fallback_phrase(errors, rank: int = 0) -> tuple[str, str, float, float] | None:
    """Запасная фраза: про самую «промахнувшуюся» точку, с указанием направления."""
    rows = diverging(errors)
    if not rows:
        return None
    if rank >= len(rows):
        rank = len(rows) - 1
    name, dx, dy, _ = rows[rank]
    target = JOINT_NAMES.get(name, "точки")
    obj = target if name == "head" else f"точку {target}"
    if abs(dy) >= abs(dx) * 0.8:
        verb, tail = ("Поднимите", "выше") if dy < 0 else ("Опустите", "ниже")
    else:
        verb, tail = "Сдвиньте", ("правее" if dx < 0 else "левее")
    return f"{verb} {obj} {tail}", name, dx, dy


def describe(errors, rank: int = 0) -> dict | None:
    """Шаги 1–3 целиком: расхождения → паттерн → готовая фраза.

    `rank` — номер подсказки по счёту для текущей позы: первый раз берём самый
    приоритетный паттерн, второй — следующий по приоритету, чтобы не повторять
    одно и то же.
    """
    if not errors:
        return None
    matched = detect(errors)
    if matched:
        pattern = matched[min(rank, len(matched) - 1)]
        rows = diverging(errors)
        main = rows[0] if rows else None
        return {
            "phrase": pattern.phrase,
            "pattern": pattern.code,
            "joint": main[0] if main else None,
            "dx": round(main[1], 2) if main else None,
            "dy": round(main[2], 2) if main else None,
        }
    fb = fallback_phrase(errors, rank)
    if fb is None:
        return None
    phrase, name, dx, dy = fb
    return {
        "phrase": phrase,
        "pattern": "fallback",
        "joint": name,
        "dx": round(dx, 2),
        "dy": round(dy, 2),
    }


def phrase_for(errors, rank: int = 0) -> str | None:
    """Только текст подсказки — удобно для тестов и для голоса."""
    hint = describe(errors, rank)
    return hint["phrase"] if hint else None


if __name__ == "__main__":  # небольшая демонстрация: python3 voice_guidance.py
    # (описание ситуации, ошибки) — индексы точек из JOINTS
    demo = [
        ("стопы ближе друг к другу, чем нужно", [(11, 0.30, 0.0, 0.30), (12, -0.30, 0.0, 0.30)]),
        ("стопы шире, чем нужно", [(11, -0.30, 0.0, 0.30), (12, 0.30, 0.0, 0.30)]),
        ("обе кисти ниже цели", [(5, 0.0, -0.40, 0.40), (6, 0.0, -0.40, 0.40)]),
        ("кисти разведены шире цели", [(5, -0.35, 0.0, 0.35), (6, 0.35, 0.0, 0.35)]),
        ("правое колено выше цели", [(10, 0.05, 0.30, 0.30)]),
        ("правое колено ниже цели", [(10, 0.05, -0.30, 0.30)]),
        ("таз ниже цели", [(7, 0.0, -0.30, 0.30), (8, 0.0, -0.30, 0.30)]),
        ("голова не туда", [(0, 0.05, -0.60, 0.60)]),
        ("рука вниз и колено согнуто", [(5, 0.02, -0.50, 0.50), (9, 0.0, 0.40, 0.40)]),
    ]
    print(f"паттернов: {len(PATTERNS)}")
    for title, errors in demo:
        got = describe(errors)
        print(f"  {title:24s} -> {got['phrase'] if got else '—'}  [{got['pattern'] if got else '-'}]")

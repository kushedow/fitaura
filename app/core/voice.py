#!/usr/bin/env python3
"""Голосовые подсказки: из расхождения скелета с эталоном — короткая команда.

Алгоритм — от самого точного источника к самому общему:

0. **какое условие позы не выполняется** — сервер передаёт `failed`: проваленные
   пороги из `exercises/*.json` (`palm_up_min`, `hand_span_max`, `foot_reach_max`…).
   Это откалиброванные числа, поэтому фразы из `CONDITION_HINTS` точнее всего:
   «Разверните ладони пальцами вверх», «Сведите ладони вместе», «Прижмите стопу
   ближе к бедру», «Опустите носок поднятой стопы». Положение ладоней и стоп
   описывается именно здесь: по 33 точкам MediaPipe видно направление кисти
   (запястье → указательный и мизинец) и стопы (голеностоп → носок), но не
   «ладонь вверх» как таковую — это метрики `palm_*`, `toe_*`, `hand_span`;
1. **какие точки расходятся** — смещения точек пользователя относительно
   эталонной позы (`dist` в долях торса), отбрасываем то, что в пределах шума;
2. **какой это паттерн** — прогоняем расхождения по таблице `PATTERNS`: каждая
   запись описывает узнаваемую ситуацию («обе кисти ниже цели», «колени ниже
   цели, стопы на месте», «стопы ближе друг к другу, чем в эталоне») и даёт
   короткую фразу;
3. **фраза позы** — если ни условие, ни паттерн не подошли, берём авторский
   `hint` из файла упражнения (он написан под конкретную позу);
4. **запасная фраза** — про самую «промахнувшуюся» точку, если нет ничего.

При повторных подсказках берётся следующий по приоритету вариант, чтобы одно и
то же не повторялось дважды подряд.

Система координат — как в нормализации fitaura: `dx > 0` значит «пользователь
правее цели» (точку нужно левее), `dy > 0` — «выше цели» (точку нужно ниже),
единица — длина торса.

Модуль самодостаточен: знает порядок точек, пороги и все формулировки.
Сервер только передаёт ему список ошибок и получает готовую строку.

    from core.voice import describe
    hint = describe(errors, rank=0, failed=failed, pose_hint=pose["hint"])
    # {"phrase": "Ноги шире", "pattern": "legs_wider", ...} или None
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

# Порядок точек — часть контракта: по этим индексам сервер собирает скелет
# пользователя и сравнивает его с эталоном. Имена и индексы MediaPipe лежат рядом,
# чтобы нельзя было поменять одно и забыть другое.
JOINTS = ["head", "l_sho", "r_sho", "l_elb", "r_elb", "l_wri", "r_wri",
          "l_hip", "r_hip", "l_kne", "r_kne", "l_ank", "r_ank"]

# Индексы тех же точек в MediaPipe Pose (33 точки). Длина обязана совпадать с JOINTS.
MP_INDEX = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]

assert len(MP_INDEX) == len(JOINTS), "JOINTS и MP_INDEX разъехались"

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


PATTERNS: list[Pattern] = [
    # ---------- всё тело ----------
    # Человек стоит, а эталон лежит: голова, таз и колени заметно выше цели,
    # а стопы на месте. Это не «руки ниже», а именно «встаньте в упор лёжа».
    Pattern("get_down", "Упор лёжа", 96,
            lambda d: d.down("head") and d.down("l_hip") and d.down("r_hip")
            and d.calm("l_ank") and d.calm("r_ank")),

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


# --- подсказки по невыполненным условиям позы -------------------------------
# Расхождение с эталоном отвечает на вопрос «где рука», но не на вопрос «куда
# смотрит ладонь»: намасте, ладони на полу, носок поднятой стопы — это пороги
# в условиях позы, откалиброванные по живым людям. Поэтому у core/voice.py два
# входа: ошибки по точкам (ниже) и проваленные условия (здесь).
#
# Метрики ориентации: +1 — «вверх», −1 — «вниз»; _out — наружу от тела.


@dataclass(frozen=True)
class ConditionHint:
    """Фраза для невыполненного условия позы."""

    metric: str          # имя метрики из файла упражнения (без _min/_max)
    op: str              # "min" — не хватает, "max" — перебор
    code: str
    phrase: str


CONDITION_HINTS: list[ConditionHint] = [
    # ---------- ладони ----------
    ConditionHint("hand_span", "max", "palms_together", "Сведите ладони вместе"),
    ConditionHint("hand_span", "min", "palms_apart", "Разведите ладони в стороны"),
    ConditionHint("palm_up", "min", "palms_face_up", "Разверните ладони пальцами вверх"),
    ConditionHint("palm_up", "max", "palms_face_down", "Разверните ладони пальцами вниз"),
    ConditionHint("palm_l_up", "min", "palm_l_up", "Разверните левую ладонь пальцами вверх"),
    ConditionHint("palm_l_up", "max", "palm_l_down", "Разверните левую ладонь пальцами вниз"),
    ConditionHint("palm_r_up", "min", "palm_r_up", "Разверните правую ладонь пальцами вверх"),
    ConditionHint("palm_r_up", "max", "palm_r_down", "Разверните правую ладонь пальцами вниз"),
    ConditionHint("palm_l_out", "max", "palm_l_in", "Поверните левую кисть к центру"),
    ConditionHint("palm_l_out", "min", "palm_l_out", "Разверните левую кисть в сторону"),
    ConditionHint("palm_r_out", "max", "palm_r_in", "Поверните правую кисть к центру"),
    ConditionHint("palm_r_out", "min", "palm_r_out", "Разверните правую кисть в сторону"),

    # ---------- стопы ----------
    ConditionHint("foot_lift", "min", "foot_lift", "Поднимите стопу выше"),
    ConditionHint("foot_reach", "max", "foot_reach", "Прижмите стопу ближе к бедру"),
    ConditionHint("foot_reach", "min", "foot_reach_far", "Отведите стопу от таза"),
    ConditionHint("toe_lift_up", "max", "toe_lift_down", "Опустите носок поднятой стопы"),
    ConditionHint("toe_lift_up", "min", "toe_lift_up", "Поднимите носок поднятой стопы"),
    ConditionHint("toe_lift_out", "max", "toe_lift_in", "Разверните носок поднятой стопы внутрь"),
    ConditionHint("toe_lift_out", "min", "toe_lift_out", "Разверните носок поднятой стопы наружу"),
    ConditionHint("toe_up", "min", "toes_down", "Опустите носки"),
    ConditionHint("toe_up", "max", "toes_up", "Поднимите носки"),
    ConditionHint("toe_l_up", "min", "toe_l_down", "Опустите левый носок"),
    ConditionHint("toe_l_up", "max", "toe_l_up", "Поднимите левый носок"),
    ConditionHint("toe_r_up", "min", "toe_r_down", "Опустите правый носок"),
    ConditionHint("toe_r_up", "max", "toe_r_up", "Поднимите правый носок"),
    ConditionHint("toe_l_out", "max", "toe_l_in", "Поверните левый носок внутрь"),
    ConditionHint("toe_l_out", "min", "toe_l_out", "Разверните левый носок наружу"),
    ConditionHint("toe_r_out", "max", "toe_r_in", "Поверните правый носок внутрь"),
    ConditionHint("toe_r_out", "min", "toe_r_out", "Разверните правый носок наружу"),

    # ---------- корпус, руки и таз лёжа (планка, отжимания, спроулз) ----------
    # Поза требует наклона корпуса, а человек стоит — нужно опуститься на пол.
    ConditionHint("trunk", "min", "lie_down", "Опуститесь на пол"),
    # Корпус лежит, а по позе нужно подняться (сит-ап, складной нож).
    ConditionHint("trunk", "max", "rise_up", "Поднимите корпус"),
    # Локти: поза требует прямых рук — а они согнуты, и наоборот.
    ConditionHint("elbow", "min", "arms_straight", "Выпрямите руки"),
    ConditionHint("elbow", "max", "arms_bend", "Согните руки"),
    ConditionHint("elbow_l", "min", "arm_l_straight", "Выпрямите левую руку"),
    ConditionHint("elbow_l", "max", "arm_l_bend", "Согните левую руку"),
    ConditionHint("elbow_r", "min", "arm_r_straight", "Выпрямите правую руку"),
    ConditionHint("elbow_r", "max", "arm_r_bend", "Согните правую руку"),
    # Таз: в планке он не должен провисать или задираться.
    ConditionHint("hip_height", "max", "hips_high", "Опустите таз"),
    ConditionHint("hip_height", "min", "hips_low", "Поднимите таз"),
]

_BY_CONDITION = {(h.metric, h.op): h for h in CONDITION_HINTS}


def condition_hint(failed, rank: int = 0) -> dict | None:
    """Шаг 0: невыполненное условие позы → готовая фраза.

    `failed` — список словарей из сервера: {"metric", "op", "value", "limit", "miss"}.
    Берём самое большое расхождение, при повторных подсказках — следующее, чтобы
    не повторять одну и ту же фразу.
    """
    if not failed:
        return None
    candidates = []
    for item in failed:
        h = _BY_CONDITION.get((item.get("metric"), item.get("op")))
        if h is not None:
            candidates.append((item, h))
    if not candidates:
        return None
    candidates.sort(key=lambda pair: -(pair[0].get("miss") or 0.0))
    item, h = candidates[min(max(rank, 0), len(candidates) - 1)]
    return {
        "phrase": h.phrase,
        "pattern": h.code,
        "metric": item.get("metric"),
        "value": item.get("value"),
        "limit": item.get("limit"),
    }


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


VISIBILITY_LINES = (
    "Вы потерялись, вернитесь в камеру",
    "Ой-ой, вас не видно",
    "Не понимаю, где вы, встаньте в кадр",
    "Камера вас не видит, возвращайтесь обратно",
    "Пиу-пиу, вы потерялись",
)


def visibility_line(rand=None) -> str:
    """Случайная фраза «вернитесь в кадр».

    Одна и та же подсказка приедается за тренировку, поэтому их несколько; смысл
    общий — человек вышел из кадра или его не видно целиком. `rand` — источник
    случайности для тестов (по умолчанию `random.random`).
    """
    import random as _random
    source = rand if rand is not None else _random.random
    index = int(source() * len(VISIBILITY_LINES))
    return VISIBILITY_LINES[min(len(VISIBILITY_LINES) - 1, max(0, index))]


def pose_hint_variant(hint, index: int = 0) -> str | None:
    """Авторская подсказка позы: одна фраза или несколько вариантов.

    В файле упражнения `hint` может быть строкой или списком строк. Список нужен там, где
    одной формулировки мало: у отжиманий это «Примите упор лёжа», «Выпрямите руки»,
    «Выпрямите ноги». Вариант выбирает счётчик подсказок — каждая следующая берёт другую
    фразу по кругу, поэтому одно и то же не повторяется дважды подряд.
    """
    if isinstance(hint, (list, tuple)):
        variants = [str(line) for line in hint if line]
        if not variants:
            return None
        return variants[index % len(variants)]
    return hint or None


def describe(errors, rank: int = 0, failed=None, pose_hint: str | None = None) -> dict | None:
    """Подсказка целиком, от самого точного источника к самому общему.

    0. проваленное условие позы — откалиброванные пороги: ладони, стопы, колени;
    1–3. расхождения скелета с эталоном → паттерн → фраза;
    4. авторская фраза позы из файла упражнения;
    5. запасная фраза про самую «промахнувшуюся» точку.

    `rank` — номер подсказки по счёту для текущей позы: первый раз берём самый
    приоритетный вариант, второй — следующий, чтобы не повторять одно и то же.
    """
    by_condition = condition_hint(failed, rank)
    if by_condition:
        return by_condition
    if not errors:
        return {"phrase": pose_hint, "pattern": "pose_hint"} if pose_hint else None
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
    if pose_hint:
        return {"phrase": pose_hint, "pattern": "pose_hint"}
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


if __name__ == "__main__":  # демонстрация: .venv/bin/python -m core.voice (из app/)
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
    print(f"паттернов по расхождению скелета: {len(PATTERNS)}")
    for title, errors in demo:
        got = describe(errors)
        print(f"  {title:24s} -> {got['phrase'] if got else '—'}  [{got['pattern'] if got else '-'}]")

    # условия позы: ладони и стопы — то, чего не видно по расхождению точек
    conditions = [
        ("ладони смотрят вниз",
         [{"metric": "palm_up", "op": "min", "value": -0.8, "limit": 0.3, "miss": 1.8}]),
        ("ладони разведены",
         [{"metric": "hand_span", "op": "max", "value": 1.1, "limit": 0.5, "miss": 1.5}]),
        ("стопа далеко от бедра",
         [{"metric": "foot_reach", "op": "max", "value": 0.9, "limit": 0.55, "miss": 1.2}]),
        ("носок поднятой стопы вверх",
         [{"metric": "toe_lift_up", "op": "max", "value": 0.8, "limit": 0.3, "miss": 0.8}]),
        ("левая ладонь смотрит вниз",
         [{"metric": "palm_l_up", "op": "min", "value": -0.5, "limit": 0.3, "miss": 1.3}]),
    ]
    print(f"\nфраз для невыполненных условий: {len(CONDITION_HINTS)}")
    for title, failed in conditions:
        got = describe(None, 0, failed=failed)
        print(f"  {title:26s} -> {got['phrase'] if got else '—'}  [{got['pattern'] if got else '-'}]")

"""Счётчик повторов: последовательность поз и переходы между ними.

Главный класс — `PoseSequenceCounter`: упражнение описано списком поз, каждая поза
ловится по порогам метрик и `hold_ms`; когда поймана последняя — повтор засчитан.
"""

from __future__ import annotations

import math

from . import voice

from .geometry import clamp
from .metrics import DEFAULT_SPAN, METRIC_SPANS, OPTIONAL_METRICS
from .poses import compare_with_target, figure_target

# --- счётчики повторов: последовательность поз ------------------------------
class PoseSequenceCounter:
    """Повтор = поймать все позы упражнения по порядку.

    Упражнение описано списком поз (`poses`). Каждая поза — набор условий на метрики
    вида ``{"knee_min": 160, "trunk_max": 25}``: все условия должны выполняться
    одновременно и держаться `hold_ms`, чтобы поза считалась «поймана». Позы ловятся
    строго по порядку; когда поймана последняя — повтор засчитан, последовательность
    начинается заново.

    Два режима (`sequence_mode`):
      * ``repeat`` — циклические упражнения (присед, берпи): после повтора сразу ждём
        первую позу снова (для них это естественно — человек уже вернулся в стойку);
      * ``hold`` — статика (поза дерева): после поимки всех поз асана считается принятой
        и счётчик ждёт, пока позу не разберут (первая поза перестала выполняться), иначе
        одно удержание накрутило бы десяток «повторов».
    """

    def __init__(self, spec):
        self.spec = spec
        self.poses = spec.get("poses") or []
        self.mode = spec.get("sequence_mode", "repeat")
        self.step_hold_ms = spec.get("step_hold_ms", 130)
        self.max_step_ms = spec.get("max_step_ms", 6000)
        self.release_ms = spec.get("release_ms", 400)
        # допуск на дребезг метрик: короткий сбой (моргнула точка, шум угла)
        # не должен обнулять уже накопленное удержание
        self.match_grace_ms = spec.get("match_grace_ms", 300)
        # если поза не закрашивается — подсказываем голосом, что поправить
        # после засчитанного повтора плитки остаются закрашенными: столько миллисекунд
        # или пока не поймана первая поза нового круга (что наступит раньше)
        self.done_hold_ms = spec.get("done_hold_ms", 1000)
        self.hint_after_ms = spec.get("hint_after_ms", 3000)
        self.hint_every_ms = spec.get("hint_every_ms", 4000)
        self.t_hint = None
        self.reps = 0
        self.partials = 0
        self.step = 0
        self.t_ok = None            # с какого момента условие текущей позы выполняется
        self.t_step = None          # с какого момента мы ждём текущую позу
        self.t_rep = None           # начало текущего повтора
        self.left_start = False     # уходили ли из стартовой позы в этом повторе
        self.status = "running"     # running | done (только hold-режим)
        self.t_done = None
        self.last_rep_ms = None
        self.progress = [0.0] * len(self.poses)   # 0..1 — насколько поза «закрашена»
        self.t_last_ok = None                     # последний кадр, где поза совпала
        self.t_hint = None                        # когда последний раз подсказывали
        self.hint_count = 0                       # сколько подсказок выдали по текущей позе
        self.t_rep_done = None                    # когда закончился последний повтор
        # У некоторых упражнений (планка с касанием плеча) стартовая поза повторяется
        # В СЕРЕДИНЕ цикла: человек возвращается в планку между касаниями. Тогда возврат
        # в старт — часть повтора, и «недоделанным» его считать нельзя.
        # Повтор стартовой позы в КОНЦЕ (присед, берпи, прыжки) — наоборот, признак
        # срыва: вернулся в стойку, не сделав промежуточную позу.
        start_when = (self.poses[0].get("when") or {}) if self.poses else {}
        middle = self.poses[1:-1] if len(self.poses) > 2 else []
        self.returns_to_start = bool(start_when) and any(
            (pose.get("when") or {}) == start_when for pose in middle
        )

    # --- условия ---
    @staticmethod
    def pose_matches(pose, metrics):
        for key, limit in (pose.get("when") or {}).items():
            if key.endswith("_min"):
                metric, cmp = key[:-4], "min"
            elif key.endswith("_max"):
                metric, cmp = key[:-4], "max"
            else:
                continue
            value = metrics.get(metric)
            if value is None:
                if metric in OPTIONAL_METRICS:
                    continue          # точку не видно — судить не берёмся
                return False
            if cmp == "min" and value < limit:
                return False
            if cmp == "max" and value > limit:
                return False
        return True

    @staticmethod
    def failed_conditions(pose, metrics):
        """Какие условия позы не выполняются — по убыванию промаха.

        Поза задана порогами («колено ≤ 100»), поэтому по ней можно сказать не только
        «не совпало», но и *что именно* поправить. Метрику, которой сейчас не видно
        (None), пропускаем: советовать про невидимую ладонь — гадание.
        """
        out = []
        for key, limit in (pose.get("when") or {}).items():
            if key.endswith("_min"):
                metric, op = key[:-4], "min"
            elif key.endswith("_max"):
                metric, op = key[:-4], "max"
            else:
                continue
            value = (metrics or {}).get(metric)
            if not isinstance(value, (int, float)):
                continue
            miss = (limit - value) if op == "min" else (value - limit)
            if miss <= 0:
                continue
            span = METRIC_SPANS.get(metric, DEFAULT_SPAN) or DEFAULT_SPAN
            out.append({
                "metric": metric, "op": op, "value": round(float(value), 3),
                "limit": limit, "miss": round(miss / span, 3),
            })
        out.sort(key=lambda c: -c["miss"])
        return out

    def _advance(self, t):
        """Текущая поза поймана: перейти к следующей или засчитать повтор."""
        events = []
        pose = self.poses[self.step]
        events.append({
            "type": "pose", "index": self.step, "name": pose.get("name", f"поза {self.step + 1}"),
            "of": len(self.poses), "rep": self.reps + 1,
        })
        self.progress[self.step] = 1.0
        self.step += 1
        self.t_ok = None
        self.t_last_ok = None
        self.t_step = t
        self.t_hint = None
        self.hint_count = 0
        if self.step >= len(self.poses):
            self.reps += 1
            cycle = t - self.t_rep if self.t_rep is not None else 0
            self.last_rep_ms = int(cycle)
            events.append({"type": "rep", "n": self.reps, "tempo_ms": int(cycle)})
            self.step = 0
            self.t_rep = t
            self.left_start = False
            self.t_rep_done = t          # открываем окно «все позы закрашены»
            if self.mode == "hold":
                self.status = "done"
                self.t_done = t
        return events

    def update(self, t, m):
        events, warn = [], None
        if not self.poses:
            return events, self.state(m, warn)
        if self.t_rep is None:
            self.t_rep = t
        if self.t_step is None:
            self.t_step = t

        # hold-режим: асана принята, ждём, пока её разберут
        if self.status == "done":
            if self.pose_matches(self.poses[0], m):
                self.t_done = t
            elif self.t_done is not None and (t - self.t_done) >= self.release_ms:
                self.status, self.step, self.t_ok = "running", 0, None
                self.t_step, self.t_rep = t, t
                self.left_start = False
                self.progress = [0.0] * len(self.poses)
                self.t_rep_done = None
            return events, self.state(m, warn)

        # окно после повтора: показываем все позы закрашенными, потом чистим прогресс.
        # Если человек уже поймал первую позу нового круга (step ушёл вперёд) — окно
        # больше не нужно, дальше показываем обычный прогресс.
        if self.t_rep_done is not None:
            if self.step > 0:
                # первая поза нового круга уже поймана — чистим хвосты прошлого круга
                # и оставляем закрашенными только реально пойманные позы
                self.progress = [1.0 if i < self.step else 0.0 for i in range(len(self.poses))]
                self.t_rep_done = None
            elif (t - self.t_rep_done) >= self.done_hold_ms:
                self.progress = [0.0] * len(self.poses)
                self.t_rep_done = None

        pose = self.poses[self.step]
        hold_ms = pose.get("hold_ms", self.step_hold_ms)
        pose0_ok = self.pose_matches(self.poses[0], m)
        # ушли из стартовой позы — значит повтор начался (важно для «недоделанных»)
        if self.step > 0 and not pose0_ok:
            self.left_start = True

        if self.pose_matches(pose, m):
            if self.t_ok is None:
                self.t_ok = t
            self.t_last_ok = t
            self.progress[self.step] = round(min(1.0, (t - self.t_ok) / max(hold_ms, 1)), 3)
            if t - self.t_ok >= hold_ms:
                events += self._advance(t)
                # после последней позы счётчик мог уйти в done — это не ошибка

        else:
            # короткий сбой метрик не обнуляет удержание: иначе шум угла в 1–2°
            # у самой границы порога не даёт докопиться до конца
            in_grace = (self.t_last_ok is not None
                        and (t - self.t_last_ok) <= self.match_grace_ms)
            if not in_grace:
                self.t_ok = None
                if self.step < len(self.progress):
                    self.progress[self.step] = 0.0
            # вернулись в стартовую позу, не докончив повтор -> недоделанный
            # (кроме циклов, где возврат в старт — законная часть повтора)
            if (not in_grace and self.step > 0 and self.left_start and pose0_ok
                    and not self.returns_to_start):
                self.partials += 1
                missed = self.poses[self.step].get("name", "поза")
                warn = {"code": "partial", "msg": f"Пропущено: {missed}"}
                events.append({"type": "warn", **warn})
                self.step = 1
                self.t_ok = None
                self.t_step = t
                self.left_start = False

        # поза не закрашивается — подсказываем голосом, какую точку и куда подвинуть
        pose_now = self.poses[self.step] if self.step < len(self.poses) else None
        if (pose_now is not None
                and (t - self.t_step) >= self.hint_after_ms
                and (self.t_hint is None or (t - self.t_hint) >= self.hint_every_ms)
                and (self.alignment(m, pose_now) or 0) < 85):
            pose = pose_now
            target, errors = compare_with_target(m, pose.get("figure"))
            # Порядок в core/voice.py: невыполненное условие позы (это откалиброванные
            # пороги — ладони, стопы, колени) → расхождение с эталоном → фраза позы.
            hint = voice.describe(
                errors, self.hint_count,
                failed=self.failed_conditions(pose, m),
                pose_hint=voice.pose_hint_variant(pose.get("hint"), self.hint_count),
            )
            if hint:
                self.t_hint = t
                self.hint_count += 1
                # клиенту нужен текст в поле msg, остальное — для отладки
                events.append({
                    "type": "hint",
                    "msg": hint["phrase"],
                    "phrase": hint["phrase"],
                    "pattern": hint.get("pattern"),
                    "joint": hint.get("joint"),
                    "metric": hint.get("metric"),
                    "value": hint.get("value"),
                    "limit": hint.get("limit"),
                    "dx": hint.get("dx"),
                    "dy": hint.get("dy"),
                })

        # защита от «зависания» в промежуточной позе
        if self.step > 0 and (t - self.t_step) > self.max_step_ms:
            warn = {"code": "timeout", "msg": "Слишком долго — начните повтор заново"}
            events.append({"type": "warn", **warn})
            self.step, self.t_ok, self.t_step = 0, None, t
            self.t_rep = t
            self.left_start = False

        return events, self.state(m, warn)

    @staticmethod
    def alignment(m, pose):
        """Точность соответствия эталонной позе, 0…100.

        Условия позы — это пороги («колено ≤ 100»), а не точка. Поэтому считаем
        «насколько уверенно внутри порога»: на самой границе 50, вдали от границы 100,
        снаружи 0. Итог — среднее геометрическое: одно проваленное условие тянет
        оценку вниз сильнее, чем подтягивает идеальное, — иначе «руки вниз» при
        требовании «руки над головой» давало бы бодрые 60–70%.
        """
        conditions = (pose or {}).get("when") or {}
        if not m or not conditions:
            return None
        scores = []
        for key, limit in conditions.items():
            if key.endswith("_min"):
                metric, kind = key[:-4], "min"
            elif key.endswith("_max"):
                metric, kind = key[:-4], "max"
            else:
                continue
            actual = m.get(metric)
            if not isinstance(actual, (int, float)):
                if metric in OPTIONAL_METRICS:
                    continue          # ладонь или носок не видно — не учитываем
                return None
            span = METRIC_SPANS.get(metric, DEFAULT_SPAN)
            # +0.5 при точном попадании в порог
            offset = (actual - limit) if kind == "min" else (limit - actual)
            scores.append(clamp(offset / span + 0.5, 0.0, 1.0))
        if not scores:
            return None
        # геометрическое среднее: 100 только если все условия выполнены с запасом
        product = 1.0
        for s in scores:
            product *= max(s, 1e-6)
        return round(100.0 * product ** (1.0 / len(scores)))

    def _target_for_state(self, m):
        """Эталонная поза для наложения на видео (в единицах торса)."""
        if not self.poses:
            return None
        idx = len(self.poses) - 1 if self.status == "done" else min(self.step, len(self.poses) - 1)
        pose = self.poses[idx]
        target, _ = compare_with_target(m, pose.get("figure"))
        if target is None:
            target = figure_target(pose.get("figure"))
        if target is None:
            return None
        return {"figure": pose.get("figure"), "joints": target}

    def state(self, m, warn):
        total = len(self.poses)
        # окно после повтора: показываем, что круг пройден целиком
        window = self.t_rep_done is not None and self.status != "done"
        if self.status == "done" or window:
            caught = [True] * total
            phase = "done" if self.status == "done" else f"done:{self.step}"
        else:
            caught = [i < self.step for i in range(total)]
            phase = f"pose:{self.step}"
        if self.status == "done":
            alignment = 100
        else:
            alignment = self.alignment(m, self.poses[self.step] if self.poses else None)
        return {
            "reps": self.reps,
            "partials": self.partials,
            "phase": phase,
            "tempo_ms": self.last_rep_ms,
            "warn": warn,
            "alignment": alignment,
            "target": self._target_for_state(m),
            "sequence": {
                "step": total if (self.status == "done" or window) else self.step,
                "total": total,
                "caught": caught,
                "progress": [1.0] * total if (self.status == "done" or window) else list(self.progress),
                "names": [p.get("name", f"поза {i + 1}") for i, p in enumerate(self.poses)],
                # вариант авторской подсказки: в файле это строка или список фраз,
                # клиенту всегда уходит одна строка (счёт подсказок двигает выбор)
                "hints": [
                    voice.pose_hint_variant(p.get("hint"), self.hint_count) or ""
                    for p in self.poses
                ],
                "holds": [p.get("hold_ms", self.step_hold_ms) for p in self.poses],
                "status": self.status,
            },
        }

    def reset(self):
        self.reps = self.partials = 0
        self.step, self.t_ok, self.t_step, self.t_rep = 0, None, None, None
        self.left_start, self.status, self.t_done = False, "running", None
        self.last_rep_ms = None
        self.progress = [0.0] * len(self.poses)
        self.t_last_ok = None
        self.t_hint = None
        self.hint_count = 0
        self.t_rep_done = None


COUNTERS = {"poses": PoseSequenceCounter}



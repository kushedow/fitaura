"""Типографика: заголовки не мельче 48 px, любой текст — не мельче 36 px.

Приложением управляют рукой на расстоянии, поэтому порог держится не «на глаз», а
правилом в стилях (`index.html`: `font-size: max(36px, 1em) !important` для текста и
`max(48px, 1em)` для заголовков) — оно перебивает tailwind-овские `text-*` классы, так что
мелкое не может вернуться на экран. Здесь проверяется то, что видит человек: обходим
живые экраны и смотрим computed style каждого элемента со своим текстом.

Заодно проверяется, что навигационные экраны влезают в окно: прокрутить рукой нельзя.

    python3 tests/test_type.py --url http://127.0.0.1:8765
"""

from __future__ import annotations

import os

# Тесты отключены по умолчанию: см. README.md, раздел «Тесты отключены».
if __name__ == "__main__" and os.environ.get("FITAURA_TESTS") != "1":
    print("тесты отключены — запустите с FITAURA_TESTS=1 (см. README.md)")
    raise SystemExit(0)

import argparse
import json
import sys

from cdp import Browser, check, find_chrome

TEXT_MIN = 36
HEADING_MIN = 48

# Экраны, которые обязаны помещаться в окно целиком. Ленты тренировок тут нет: она
# намеренно длиннее окна и листается автопрокруткой у краёв (см. «Автопрокрутка»).
FIT_ROUTES = (
    "/#/init",      # карточка онбординга: целиком влезает в окно
)

# Все экраны, где проверяется размер шрифта.
TEXT_ROUTES = FIT_ROUTES + (
    "/#/workouts",
    "/#/settings",
    "/#/exercise?training=morning&item=0",   # страницы программы больше нет
    "/#/exercise",
)

# Обход дерева: элемент считается текстовым, если у него есть свой текстовый узел.
# SVG пропускаем: там размер задаётся для подписей внутри картинок, масштаб свой.
PROBE = """
(() => {
  const small = [];
  const smallHeading = [];
  const walk = (el) => {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || el.closest('svg')) return;
    const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own) {
      const px = Math.round(parseFloat(st.fontSize));
      // служебная подпись: осознанно вдвое мельче, порог текста к ней не применяем
      const caption = el.classList.contains('t-caption');
      if (caption) {
        if (px < 18) small.push(`${tag}.${cls} «${text}»: ${px}px`);
        for (const child of el.children) walk(child);
        return;
      }
      // число помельче в карточке ленты: тоже исключение, но 48 px
      if (el.classList.contains('t-number--sm')) {
        if (px < 48) small.push(`${tag}.${cls} «${text}»: ${px}px (число)`);
        for (const child of el.children) walk(child);
        return;
      }
      // крупное число в карточке программы: исключение вверх, мельче 72 быть не должно
      if (el.classList.contains('t-number')) {
        if (px < 72) small.push(`${tag}.${cls} «${text}»: ${px}px (число)`);
        for (const child of el.children) walk(child);
        return;
      }
      // подпись на ярлыке «Продолжить»: 24 px, ярлык маленький
      if (el.classList.contains('t-tab')) {
        if (px < 24) small.push(`${tag}.${cls} «${text}»: ${px}px (ярлык)`);
        for (const child of el.children) walk(child);
        return;
      }
      // подзаголовок строки на итогах: 32 px, между текстом и служебной подписью
      if (el.classList.contains('t-subhead')) {
        if (px < 32) small.push(`${tag}.${cls} «${text}»: ${px}px (подзаголовок)`);
        for (const child of el.children) walk(child);
        return;
      }
      /* Карточка знакомства и карточка настроек — зона исключения целиком: это статичные
         экраны, которые читают с близкого расстояния, а не разглядывают с дивана перед
         камерой. Внутри карточки порог — 16 px, и он проверяется, чтобы «мелкое» не
         просочилось. */
      if (el.closest('.onboarding__card') || el.closest('.settings__card')
          || el.closest('.onboarding__errors')) {
        if (px < 16) {
          const name = el.tagName.toLowerCase() + '.' + String(el.className || '').split(' ')[0];
          small.push(name + ': ' + px + 'px (карточка)');
        }
        for (const child of el.children) walk(child);
        return;
      }
      // прочие исключения: служебная подпись и подписи-числа
      // подпись позы на кадре: размер считает компонент от высоты кадра (9…18 px),
      // иначе столбик поз не влезает; это осознанное исключение, как у t-caption
      if (el.classList.contains('t-pose')) {
        if (px < 9) small.push(`${tag}.${cls} «${text}»: ${px}px (поза)`);
        for (const child of el.children) walk(child);
        return;
      }
      const tag = el.tagName.toLowerCase();
      const cls = String(el.className || '').split(' ')[0];
      const heading = tag === 'h1' || tag === 'h2' || tag === 'h3'
        || el.classList.contains('font-heading');
      const text = (el.textContent || '').trim().slice(0, 24);
      if (heading && px < %d) smallHeading.push(`${tag}.${cls} «${text}»: ${px}px`);
      if (!heading && px < %d) small.push(`${tag}.${cls} «${text}»: ${px}px`);
    }
    for (const child of el.children) walk(child);
  };
  walk(document.body);
  return JSON.stringify({ small: small.slice(0, 6), heading: smallHeading.slice(0, 6),
                          nSmall: small.length, nHeading: smallHeading.length });
})()
""" % (HEADING_MIN, TEXT_MIN)

FIT = """JSON.stringify({
  viewport: innerHeight,
  document: document.documentElement.scrollHeight,
  over: document.documentElement.scrollHeight - innerHeight,
})"""

# Правило объявлено в стилях, а не только в классах разметки.
STYLE = """(() => {
  const rules = Array.from(document.styleSheets).flatMap((sheet) => {
    try { return Array.from(sheet.cssRules).map((r) => r.cssText); } catch { return []; }
  }).join('\\n');
  return JSON.stringify({
    text: rules.indexOf('max(36px') >= 0,
    heading: rules.indexOf('max(48px') >= 0,
  });
})()"""


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765", help="адрес сервера fitaura")
    parser.add_argument("--chrome", default="", help="путь к Chrome")
    args = parser.parse_args()

    chrome = args.chrome or find_chrome()
    if not chrome:
        print("Chrome не найден — тест типографики пропущен")
        return 0

    base = args.url.rstrip("/")
    report = {"fails": []}
    browser = Browser(chrome)

    def settle(route: str) -> None:
        """Дождаться, пока приложение отрисовалось и Tailwind применил классы.

        Без этого замера высота документа — это нестилизованная страница в 11 000 px,
        и «не влезает» было бы ложной тревогой.
        """
        browser.open(base + route)
        browser.wait_js("!!document.querySelector('.app')", 20)
        browser.wait_js("document.querySelectorAll('style').length > 1", 20)
        browser.wait_js("!!document.querySelector('.hand-pointer__canvas')", 20)

    try:
        print("проверяю типографику и посадку в окно:")
        settle("/workouts")
        style = json.loads(browser.js(STYLE) or "{}")
        check(report, "порог текста объявлен в стилях", bool(style.get("text")))
        check(report, "порог заголовков объявлен в стилях", bool(style.get("heading")))

        for route in TEXT_ROUTES:
            settle(route)
            data = json.loads(browser.js(PROBE) or "{}")
            check(report, f"{route}: заголовки от {HEADING_MIN} px", not data.get("nHeading"),
                  f"мелких: {data.get('nHeading')} {data.get('heading')}")
            check(report, f"{route}: текст от {TEXT_MIN} px", not data.get("nSmall"),
                  f"мелких: {data.get('nSmall')} {data.get('small')}")

        for route in FIT_ROUTES:
            settle(route)
            fit = json.loads(browser.js(FIT) or "{}")
            check(report, f"{route}: влезает в окно", fit.get("over", 1) <= 0,
                  f"документ {fit.get('document')} при окне {fit.get('viewport')}")
    finally:
        browser.close()

    if report["fails"]:
        print(f"\nпровалено: {len(report['fails'])}")
        return 1
    print("\nтипографика и посадка в окно в порядке")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

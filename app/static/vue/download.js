/* Скачивание файла из браузера: создаём blob, отдаём ссылке `download` и жмём её.

   Отдельный модуль, чтобы экран не знал про `Blob`/`URL`/`<a>` — и чтобы это можно
   было проверить в jsc с подменёнными объектами браузера. */
export function downloadJson(filename, data) {
  const text = JSON.stringify(data, null, 2);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // ссылку отпускаем на следующем тике: клик уже обработан.
  // Проверка на месте: в среде без URL (тесты в jsc) отзывать нечего.
  setTimeout(() => {
    if (typeof URL !== 'undefined' && URL.revokeObjectURL) URL.revokeObjectURL(url);
  }, 0);
  return text;
}

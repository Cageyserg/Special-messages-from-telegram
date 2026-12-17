// Извлечение медиа из входящего сообщения (требование пользователя m01449):
// фото, видео, анимация (gif), стикеры, голосовые, аудио, документы и
// видео-кружки проходят через тот же поток модерации, что и текст. Подпись
// (caption) к фото/видео сопровождает медиа через все шаги: модерация → канал.
//
// Лимит подписи в Bot API — 1024 символа (в отличие от 4096 у текста).

export const CAPTION_LIMIT = 1024;

// Порядок проверок важен: у месседжа Telegram обычно ровно один тип контента.
// У photo массив размеров — последний элемент самый большой.
const MEDIA_EXTRACTORS = [
  ['photo', (m) => m.photo?.at(-1)?.file_id],
  ['video', (m) => m.video?.file_id],
  ['animation', (m) => m.animation?.file_id],
  ['voice', (m) => m.voice?.file_id],
  ['audio', (m) => m.audio?.file_id],
  ['document', (m) => m.document?.file_id],
  ['video_note', (m) => m.video_note?.file_id],
  ['sticker', (m) => m.sticker?.file_id],
];

// Возвращает { kind, fileId } или null, если сообщение текстовое/без медиа.
export function extractMedia(message) {
  if (!message) return null;
  for (const [kind, get] of MEDIA_EXTRACTORS) {
    const fileId = get(message);
    if (fileId) return { kind, fileId };
  }
  return null;
}
import { franc } from 'franc-min';

export interface LanguageOption {
  code: string; // ISO 639-1 or 'auto' or 'same'
  label: string;
  nativeName: string;
  whisperCode?: string;
}

export const INPUT_LANGUAGES: LanguageOption[] = [
  { code: 'auto', label: 'Auto-Detect (Any Language + Mixed)', nativeName: 'Auto' },
  { code: 'en', label: 'English', nativeName: 'English', whisperCode: 'en' },
  { code: 'tl', label: 'Filipino / Tagalog (incl. Taglish)', nativeName: 'Tagalog', whisperCode: 'tl' },
  { code: 'es', label: 'Spanish (Español)', nativeName: 'Español', whisperCode: 'es' },
  { code: 'ja', label: 'Japanese (日本語)', nativeName: '日本語', whisperCode: 'ja' },
  { code: 'ko', label: 'Korean (한국어)', nativeName: '한국어', whisperCode: 'ko' },
  { code: 'zh', label: 'Chinese / Mandarin (中文)', nativeName: '中文', whisperCode: 'zh' },
  { code: 'fr', label: 'French (Français)', nativeName: 'Français', whisperCode: 'fr' },
  { code: 'de', label: 'German (Deutsch)', nativeName: 'Deutsch', whisperCode: 'de' },
  { code: 'pt', label: 'Portuguese (Português)', nativeName: 'Português', whisperCode: 'pt' },
  { code: 'hi', label: 'Hindi / Hinglish (हिन्दी)', nativeName: 'हिन्दी', whisperCode: 'hi' },
  { code: 'id', label: 'Indonesian (Bahasa)', nativeName: 'Bahasa Indonesia', whisperCode: 'id' },
  { code: 'vi', label: 'Vietnamese (Tiếng Việt)', nativeName: 'Tiếng Việt', whisperCode: 'vi' },
  { code: 'th', label: 'Thai (ไทย)', nativeName: 'ไทย', whisperCode: 'th' },
  { code: 'ar', label: 'Arabic (العربية)', nativeName: 'العربية', whisperCode: 'ar' },
  { code: 'ru', label: 'Russian (Русский)', nativeName: 'Русский', whisperCode: 'ru' },
  { code: 'it', label: 'Italian (Italiano)', nativeName: 'Italiano', whisperCode: 'it' },
  { code: 'nl', label: 'Dutch (Nederlands)', nativeName: 'Nederlands', whisperCode: 'nl' },
];

export const OUTPUT_LANGUAGES: LanguageOption[] = [
  { code: 'same', label: 'Match Spoken Language', nativeName: 'Same' },
  ...INPUT_LANGUAGES.filter((l) => l.code !== 'auto'),
];

const ISO3_TO_INFO: Record<string, { code: string; name: string }> = {
  eng: { code: 'en', name: 'English' },
  tgl: { code: 'tl', name: 'Tagalog' },
  spa: { code: 'es', name: 'Spanish' },
  jpn: { code: 'ja', name: 'Japanese' },
  kor: { code: 'ko', name: 'Korean' },
  cmn: { code: 'zh', name: 'Chinese' },
  zho: { code: 'zh', name: 'Chinese' },
  fra: { code: 'fr', name: 'French' },
  deu: { code: 'de', name: 'German' },
  por: { code: 'pt', name: 'Portuguese' },
  hin: { code: 'hi', name: 'Hindi' },
  ind: { code: 'id', name: 'Indonesian' },
  vie: { code: 'vi', name: 'Vietnamese' },
  tha: { code: 'th', name: 'Thai' },
  arb: { code: 'ar', name: 'Arabic' },
  ara: { code: 'ar', name: 'Arabic' },
  rus: { code: 'ru', name: 'Russian' },
  ita: { code: 'it', name: 'Italian' },
  nld: { code: 'nl', name: 'Dutch' },
  ceb: { code: 'tl', name: 'Cebuano / Bisaya' },
  ilo: { code: 'tl', name: 'Ilocano' },
  war: { code: 'tl', name: 'Waray' },
  pol: { code: 'pl', name: 'Polish' },
  tur: { code: 'tr', name: 'Turkish' },
  ukr: { code: 'uk', name: 'Ukrainian' },
  msa: { code: 'ms', name: 'Malay' },
};

// Common Tagalog / Taglish markers for accurate bilingual detection on short utterances
const TAGALOG_MARKERS =
  /\b(naman|kasi|pero|yung|ang|mga|dito|doon|tapos|talaga|parang|hindi|oo|sige|po|opo|lang|din|rin|ba|na|pa|niya|nila|natin|tayo|kami|ikaw|siya|meron|wala|pwede|gusto|kailangan|bukas|ngayon|kahapon|gagawa|gagawin)\b/i;

export function detectTextLanguage(text: string): { code: string; name: string } {
  const trimmed = text.trim();
  if (!trimmed) return { code: 'und', name: 'Unknown' };

  // Fast script detection for CJK / Hangul / Thai / Arabic / Cyrillic / Devanagari
  if (/[\u3040-\u30ff]/.test(trimmed)) return { code: 'ja', name: 'Japanese' };
  if (/[\uac00-\ud7af]/.test(trimmed)) return { code: 'ko', name: 'Korean' };
  if (/[\u4e00-\u9fff]/.test(trimmed)) return { code: 'zh', name: 'Chinese' };
  if (/[\u0e00-\u0e7f]/.test(trimmed)) return { code: 'th', name: 'Thai' };
  if (/[\u0600-\u06ff]/.test(trimmed)) return { code: 'ar', name: 'Arabic' };
  if (/[\u0400-\u04ff]/.test(trimmed)) return { code: 'ru', name: 'Russian' };
  if (/[\u0900-\u097f]/.test(trimmed)) return { code: 'hi', name: 'Hindi' };

  // Detect Tagalog / Taglish even on short phrases where statistical trigram detectors waver
  const tagalogHits = trimmed.match(new RegExp(TAGALOG_MARKERS.source, 'gi'))?.length ?? 0;
  if (tagalogHits >= 2) {
    const hasEnglishWords = /\b(the|and|for|with|this|that|update|meeting|project|code|api|team|deploy|deadline)\b/i.test(
      trimmed
    );
    return hasEnglishWords
      ? { code: 'tl-en', name: 'Taglish' }
      : { code: 'tl', name: 'Tagalog' };
  }

  if (trimmed.length >= 16) {
    const iso3 = franc(trimmed, { minLength: 10 });
    if (iso3 && iso3 !== 'und' && ISO3_TO_INFO[iso3]) {
      return ISO3_TO_INFO[iso3];
    }
  }

  return { code: 'en', name: 'English' };
}

export function getLanguageLabel(code: string): string {
  if (code === 'auto') return 'Auto-Detect (Any Language)';
  if (code === 'same') return 'Same as Spoken Language';
  const found = INPUT_LANGUAGES.find((l) => l.code === code);
  return found ? found.label : code.toUpperCase();
}

/**
 * Detects classic STT / Whisper / Gemini audio silence hallucinations so they NEVER pollute meeting notes.
 */
const HALLUCINATION_PATTERNS: RegExp[] = [
  /^(?:thank you(?: very much)? for watching|thanks for watching|please subscribe|like and subscribe|don't forget to subscribe)[.!\s]*$/i,
  /^(?:subtitles by|captioned by|transcribed by|amara\.org|www\.[a-z0-9.-]+)[.!\s\w]*$/i,
  /^(?:mbc 뉴스|sbs 뉴스|kbs 뉴스|구독과 좋아요|시청해 주셔서 감사합니다)[.!\s]*$/i,
  /^(?:ご視聴ありがとうございました|チャンネル登録お願いします)[.!\s]*$/i,
  /^(?:谢谢观看|感谢收看|请订阅)[.!\s]*$/i,
  /^(?:merci d'avoir regardé|gracias por ver|obrigado por assistir)[.!\s]*$/i,
  /^(you|yeah|okay|uh|um|hm+|mm+|ah+|\.+|,+|\?+|!+)(?:\s+\1){2,}[.!\s]*$/i,
  /^(?:\[?(?:silence|music|applause|laughter|inaudible|blank_audio|no speech|background noise)\]?[\s.,!]*)+$/i,
];

export function isLikelySttHallucination(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return true;
  if (HALLUCINATION_PATTERNS.some((rx) => rx.test(cleaned))) return true;

  // Detect extreme single-token loop hallucinations ("the the the the the", "はい はい はい はい")
  const tokens = cleaned.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length >= 6) {
    const unique = new Set(tokens);
    if (unique.size <= 2) return true;
  }

  return false;
}

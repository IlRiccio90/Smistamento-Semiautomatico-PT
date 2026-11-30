import { useCallback, useEffect, useRef, useState } from 'react';
import type { PdfDocumentType, ReliabilityTier } from '../types/sorting';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: ((this: SpeechRecognitionLike, ev: Event) => unknown) | null;
  onend: ((this: SpeechRecognitionLike, ev: Event) => unknown) | null;
  onerror: ((this: SpeechRecognitionLike, ev: SpeechRecognitionErrorEventLike) => unknown) | null;
  onresult: ((this: SpeechRecognitionLike, ev: SpeechRecognitionEventLike) => unknown) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const VOICE_ENABLED_STORAGE_KEY = 'smistamento_voice_enabled';
const VIBRATION_ENABLED_STORAGE_KEY = 'smistamento_vibration_enabled';
const DUPLICATE_ADDRESS_COOLDOWN_MS = 3000;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

const UNITS_IT = [
  'zero',
  'uno',
  'due',
  'tre',
  'quattro',
  'cinque',
  'sei',
  'sette',
  'otto',
  'nove',
  'dieci',
  'undici',
  'dodici',
  'tredici',
  'quattordici',
  'quindici',
  'sedici',
  'diciassette',
  'diciotto',
  'diciannove',
];

const TENS_IT: Record<number, string> = {
  2: 'venti',
  3: 'trenta',
  4: 'quaranta',
  5: 'cinquanta',
  6: 'sessanta',
  7: 'settanta',
  8: 'ottanta',
  9: 'novanta',
};

export function numberToItalianWord(raw: string): string {
  const clean = raw.trim();
  if (!/^\d+$/.test(clean)) return clean;
  const n = Number.parseInt(clean, 10);
  if (Number.isNaN(n) || n < 0) return clean;
  if (n < 20) return UNITS_IT[n] ?? clean;
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const unit = n % 10;
    const tensWord = TENS_IT[tens] ?? '';
    if (!tensWord) return clean;
    if (unit === 0) return tensWord;
    // Elisione vocale finale davanti a uno/otto (es. ventuno, ventotto)
    const baseTens = unit === 1 || unit === 8 ? tensWord.slice(0, -1) : tensWord;
    return `${baseTens}${UNITS_IT[unit]}`;
  }
  return clean;
}

export function formatSpokenZonePhrase(
  zona: string,
  subzona: string,
  recordType: PdfDocumentType = 'ZONA'
): string {
  const zRaw = zona.trim();
  const isLm = recordType === 'LINEA_MERCATO' || /^LM\s*\d+/i.test(zRaw);
  const zClean = zRaw.replace(/^LM\s*/i, '').trim();
  const zWord = numberToItalianWord(zClean);
  if (isLm) {
    return `Linea mercato ${zWord}`.replace(/\s+/g, ' ').trim();
  }
  const subClean = subzona.trim().toUpperCase();
  return `Zona ${zWord} ${subClean}`.replace(/\s+/g, ' ').trim();
}

export function formatReliableZoneSpeech(
  zona: string,
  subzona: string,
  confidence: number,
  recordType: PdfDocumentType = 'ZONA'
): string {
  const zRaw = zona.trim();
  const isLm = recordType === 'LINEA_MERCATO' || /^LM\s*\d+/i.test(zRaw);
  const zClean = zRaw.replace(/^LM\s*/i, '').trim();
  const zWord = numberToItalianWord(zClean);

  if (isLm) {
    if (confidence >= 95) {
      return `Linea mercato ${zWord}`.replace(/\s+/g, ' ').trim();
    }
    if (confidence >= 80) {
      return `Probabile linea mercato ${zWord}`.replace(/\s+/g, ' ').trim();
    }
    return `Attenzione. Corrispondenza incerta. Probabile linea mercato ${zWord}`
      .replace(/\s+/g, ' ')
      .trim();
  }

  const subClean = subzona.trim().toUpperCase();
  if (confidence >= 95) {
    return `Zona ${zWord} ${subClean}`.replace(/\s+/g, ' ').trim();
  }
  if (confidence >= 80) {
    return `Probabile zona ${zWord} ${subClean}`.replace(/\s+/g, ' ').trim();
  }
  return `Attenzione. Corrispondenza incerta. Probabile zona ${zWord} ${subClean}`
    .replace(/\s+/g, ' ')
    .trim();
}

export function selectBestItalianVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const itVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('it'));
  if (itVoices.length === 0) return null;

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const lang = v.lang.toLowerCase().replace('_', '-');
    const name = v.name.toLowerCase();
    let score = 0;
    if (lang === 'it-it') score += 50;
    if (/natural|neural|wavenet|online|google|elsa|isabella|federico|diego|alice|luca|paola|federica|cosimo/.test(name)) {
      score += 30;
    }
    if (/microsoft|apple|samsung/.test(name)) score += 15;
    if (v.localService) score += 12;
    if (v.default) score += 8;
    if (/espeak|compact|robot/.test(name)) score -= 40;
    return score;
  };

  const ranked = [...itVoices].sort((a, b) => scoreVoice(b) - scoreVoice(a));
  return ranked[0] ?? null;
}

export function triggerReliabilityVibration(tier: ReliabilityTier, enabled = true): boolean {
  if (!enabled) return false;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return false;
  }
  try {
    if (tier === 'high') {
      // Verde: 1 vibrazione breve
      return navigator.vibrate([95]);
    }
    if (tier === 'medium') {
      // Giallo: 2 vibrazioni brevi
      return navigator.vibrate([85, 70, 85]);
    }
    // Rosso: 3 vibrazioni brevi
    return navigator.vibrate([85, 70, 85, 70, 85]);
  } catch {
    return false;
  }
}

function readStoredBoolean(key: string, defaultValue: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    // ignore
  }
  return defaultValue;
}

export interface UseVoiceSortingOptions {
  onTranscriptQuery: (transcript: string, isFinal: boolean, speechConfidence?: number) => void;
}

export interface SpeakZoneOptions {
  addressKey?: string;
  force?: boolean;
  recordType?: PdfDocumentType;
}

export function useVoiceSorting({ onTranscriptQuery }: UseVoiceSortingOptions) {
  const [isSupported] = useState<boolean>(() => Boolean(getSpeechRecognitionCtor()));
  const [isTtsSupported] = useState<boolean>(
    () => typeof window !== 'undefined' && 'speechSynthesis' in window
  );
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceEnabled, setVoiceEnabledState] = useState<boolean>(() =>
    readStoredBoolean(VOICE_ENABLED_STORAGE_KEY, true)
  );
  const [vibrationEnabled, setVibrationEnabledState] = useState<boolean>(() =>
    readStoredBoolean(VIBRATION_ENABLED_STORAGE_KEY, true)
  );
  const [selectedVoiceName, setSelectedVoiceName] = useState<string>('');
  const [interimText, setInterimText] = useState('');
  const [lastFinalText, setLastFinalText] = useState('');
  const [micError, setMicError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const wantListeningRef = useRef(false);
  const pausedForSpeechRef = useRef(false);
  const suppressUntilRef = useRef(0);
  const restartTimerRef = useRef<number | null>(null);
  const interimFallbackTimerRef = useRef<number | null>(null);
  const speechStartDelayTimerRef = useRef<number | null>(null);
  const speechWatchdogTimerRef = useRef<number | null>(null);
  const onQueryRef = useRef(onTranscriptQuery);
  const italianVoiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const ttsUnlockedRef = useRef(false);

  // Deduplicazione: evita doppie letture e blocca ripetizione stesso indirizzo entro 3 secondi
  const lastSpokenAddressRef = useRef<{ key: string; timestamp: number }>({
    key: '',
    timestamp: 0,
  });
  const lastSpokenPhraseRef = useRef<{ phrase: string; timestamp: number }>({
    phrase: '',
    timestamp: 0,
  });
  const lastDispatchedTranscriptRef = useRef<{ norm: string; timestamp: number }>({
    norm: '',
    timestamp: 0,
  });

  useEffect(() => {
    onQueryRef.current = onTranscriptQuery;
  }, [onTranscriptQuery]);

  const setVoiceEnabled = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setVoiceEnabledState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      try {
        localStorage.setItem(VOICE_ENABLED_STORAGE_KEY, String(resolved));
      } catch {
        // ignore
      }
      if (!resolved && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
        setIsSpeaking(false);
      }
      return resolved;
    });
  }, []);

  const setVoiceMuted = useCallback(
    (nextMuted: boolean | ((prevMuted: boolean) => boolean)) => {
      setVoiceEnabled((prevEnabled) => {
        const prevMuted = !prevEnabled;
        const resolvedMuted =
          typeof nextMuted === 'function' ? nextMuted(prevMuted) : nextMuted;
        return !resolvedMuted;
      });
    },
    [setVoiceEnabled]
  );

  const setVibrationEnabled = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setVibrationEnabledState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      try {
        localStorage.setItem(VIBRATION_ENABLED_STORAGE_KEY, String(resolved));
      } catch {
        // ignore
      }
      return resolved;
    });
  }, []);

  // Seleziona la migliore voce italiana naturale disponibile sul dispositivo
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const pickVoice = () => {
      const best = selectBestItalianVoice();
      italianVoiceRef.current = best;
      setSelectedVoiceName(best ? `${best.name} (${best.lang})` : 'Predefinita it-IT');
    };
    pickVoice();
    window.speechSynthesis.addEventListener('voiceschanged', pickVoice);
    // Su alcuni browser Android PWA voiceschanged non scatta subito: ricontrolla a breve
    const t1 = window.setTimeout(pickVoice, 250);
    const t2 = window.setTimeout(pickVoice, 1200);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', pickVoice);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  // Sblocca il motore SpeechSynthesis dentro un tap utente (richiesto da Android Chrome e PWA)
  const unlockSpeechEngine = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      if (!ttsUnlockedRef.current && !window.speechSynthesis.speaking) {
        const primer = new SpeechSynthesisUtterance(' ');
        primer.lang = 'it-IT';
        primer.volume = 0;
        primer.rate = 10;
        window.speechSynthesis.speak(primer);
        ttsUnlockedRef.current = true;
      }
      if (!italianVoiceRef.current) {
        const best = selectBestItalianVoice();
        italianVoiceRef.current = best;
        if (best) setSelectedVoiceName(`${best.name} (${best.lang})`);
      }
    } catch {
      // ignore
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (interimFallbackTimerRef.current !== null) {
      window.clearTimeout(interimFallbackTimerRef.current);
      interimFallbackTimerRef.current = null;
    }
    if (speechStartDelayTimerRef.current !== null) {
      window.clearTimeout(speechStartDelayTimerRef.current);
      speechStartDelayTimerRef.current = null;
    }
    if (speechWatchdogTimerRef.current !== null) {
      window.clearTimeout(speechWatchdogTimerRef.current);
      speechWatchdogTimerRef.current = null;
    }
  }, []);

  const startRecognitionRef = useRef<() => void>(() => {});

  const finishSpeakingAndResumeMic = useCallback(() => {
    if (speechWatchdogTimerRef.current !== null) {
      window.clearTimeout(speechWatchdogTimerRef.current);
      speechWatchdogTimerRef.current = null;
    }
    activeUtteranceRef.current = null;
    setIsSpeaking(false);
    suppressUntilRef.current = Date.now() + 350;

    if (pausedForSpeechRef.current) {
      pausedForSpeechRef.current = false;
      if (wantListeningRef.current) {
        if (restartTimerRef.current !== null) {
          window.clearTimeout(restartTimerRef.current);
        }
        restartTimerRef.current = window.setTimeout(() => {
          if (wantListeningRef.current && !pausedForSpeechRef.current) {
            startRecognitionRef.current();
          }
        }, 160);
      }
    }
  }, []);

  const speakPhrase = useCallback(
    (phrase: string, options?: { force?: boolean }): boolean => {
      const cleanPhrase = phrase.replace(/\s+/g, ' ').trim();
      if (!cleanPhrase) return false;
      if (!voiceEnabled && !options?.force) {
        return false;
      }
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return false;
      }

      const now = Date.now();
      // Evita doppia lettura identica ravvicinata se non forzata manualmente
      if (
        !options?.force &&
        lastSpokenPhraseRef.current.phrase === cleanPhrase &&
        now - lastSpokenPhraseRef.current.timestamp < 900
      ) {
        return false;
      }
      lastSpokenPhraseRef.current = { phrase: cleanPhrase, timestamp: now };

      try {
        if (speechStartDelayTimerRef.current !== null) {
          window.clearTimeout(speechStartDelayTimerRef.current);
          speechStartDelayTimerRef.current = null;
        }
        if (speechWatchdogTimerRef.current !== null) {
          window.clearTimeout(speechWatchdogTimerRef.current);
          speechWatchdogTimerRef.current = null;
        }

        const synth = window.speechSynthesis;
        if (!italianVoiceRef.current) {
          const best = selectBestItalianVoice();
          italianVoiceRef.current = best;
          if (best) setSelectedVoiceName(`${best.name} (${best.lang})`);
        }

        // Su Android Chrome/PWA, il microfono attivo blocca o degrada l'audio TTS: sospendiamo temporaneamente l'ascolto durante la pronuncia
        if (wantListeningRef.current && recognitionRef.current && !pausedForSpeechRef.current) {
          pausedForSpeechRef.current = true;
          try {
            recognitionRef.current.onend = null;
            recognitionRef.current.abort();
          } catch {
            // ignore
          }
          recognitionRef.current = null;
        }

        const needsCancel = synth.speaking || synth.pending;
        if (needsCancel) {
          synth.cancel();
        }
        if (synth.paused) {
          synth.resume();
        }

        const dispatchUtterance = () => {
          try {
            if (synth.paused) {
              synth.resume();
            }

            const utterance = new SpeechSynthesisUtterance(cleanPhrase);
            utterance.lang = 'it-IT';
            utterance.volume = 1.0; // Volume massimo disponibile
            utterance.rate = 1.0; // Cadenza naturale
            utterance.pitch = 1.0;
            if (italianVoiceRef.current) {
              utterance.voice = italianVoiceRef.current;
            }

            // Mantieni un riferimento forte per evitare Garbage Collection su Chrome Android
            activeUtteranceRef.current = utterance;

            utterance.onstart = () => {
              setIsSpeaking(true);
              suppressUntilRef.current = Date.now() + 4000;
            };
            utterance.onend = () => {
              finishSpeakingAndResumeMic();
            };
            utterance.onerror = () => {
              finishSpeakingAndResumeMic();
            };

            setIsSpeaking(true);
            suppressUntilRef.current = Date.now() + 4000;
            synth.speak(utterance);

            // Watchdog nel caso un motore TTS Android non emetta onend
            const maxDurationMs = Math.min(7000, Math.max(2400, cleanPhrase.length * 115));
            speechWatchdogTimerRef.current = window.setTimeout(() => {
              if (activeUtteranceRef.current === utterance) {
                finishSpeakingAndResumeMic();
              }
            }, maxDurationMs);
          } catch {
            finishSpeakingAndResumeMic();
          }
        };

        // Su Chromium/Android un delay di ~55ms dopo cancel() evita che l'utterance successiva venga scartata
        if (needsCancel || pausedForSpeechRef.current) {
          speechStartDelayTimerRef.current = window.setTimeout(dispatchUtterance, 55);
        } else {
          dispatchUtterance();
        }

        return true;
      } catch {
        finishSpeakingAndResumeMic();
        return false;
      }
    },
    [finishSpeakingAndResumeMic, voiceEnabled]
  );

  const shouldSkipDuplicateAddress = useCallback((addressKey?: string): boolean => {
    if (!addressKey) return false;
    const now = Date.now();
    const prev = lastSpokenAddressRef.current;
    if (prev.key === addressKey && now - prev.timestamp < DUPLICATE_ADDRESS_COOLDOWN_MS) {
      return true;
    }
    return false;
  }, []);

  const markAddressRecognized = useCallback((addressKey?: string) => {
    if (!addressKey) return;
    lastSpokenAddressRef.current = {
      key: addressKey,
      timestamp: Date.now(),
    };
  }, []);

  const speakZoneCode = useCallback(
    (
      zona: string,
      subzona: string,
      confidence = 100,
      options?: SpeakZoneOptions
    ): boolean => {
      if (!options?.force && !voiceEnabled) {
        return false;
      }
      if (!options?.force && shouldSkipDuplicateAddress(options?.addressKey)) {
        return false;
      }
      if (options?.addressKey) {
        markAddressRecognized(options.addressKey);
      }
      const phrase = formatReliableZoneSpeech(
        zona,
        subzona,
        confidence,
        options?.recordType ?? 'ZONA'
      );
      return speakPhrase(phrase, { force: options?.force });
    },
    [markAddressRecognized, shouldSkipDuplicateAddress, speakPhrase, voiceEnabled]
  );

  const testVoice = useCallback((): { ok: boolean; message: string } => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return {
        ok: false,
        message: 'Sintesi vocale Web Speech non supportata su questo browser.',
      };
    }
    unlockSpeechEngine();
    const spoken = speakPhrase('Sintesi vocale operativa', { force: true });
    if (!spoken) {
      return {
        ok: false,
        message: 'Impossibile avviare la sintesi vocale su questo dispositivo.',
      };
    }
    const voiceLabel = italianVoiceRef.current
      ? `${italianVoiceRef.current.name} (${italianVoiceRef.current.lang})`
      : 'voce predefinita it-IT';
    return {
      ok: true,
      message: `Test avviato: "Sintesi vocale operativa" · Voce: ${voiceLabel}`,
    };
  }, [speakPhrase, unlockSpeechEngine]);

  const startRecognitionInstance = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setMicError(
        'Riconoscimento vocale non supportato da questo browser. Usa Android Chrome o inserisci l’indirizzo manualmente.'
      );
      wantListeningRef.current = false;
      setIsListening(false);
      return;
    }

    try {
      if (recognitionRef.current) {
        recognitionRef.current.onend = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onresult = null;
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }

      const rec = new Ctor();
      rec.lang = 'it-IT';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 2;

      rec.onstart = () => {
        setMicError(null);
        setIsListening(true);
      };

      const dispatchQueryDedup = (
        rawText: string,
        speechConfidence: number | undefined
      ) => {
        const norm = rawText.trim().toLowerCase().replace(/\s+/g, ' ');
        const now = Date.now();
        if (
          lastDispatchedTranscriptRef.current.norm === norm &&
          now - lastDispatchedTranscriptRef.current.timestamp < 1400
        ) {
          return;
        }
        lastDispatchedTranscriptRef.current = { norm, timestamp: now };
        onQueryRef.current(rawText, true, speechConfidence);
      };

      rec.onresult = (event: SpeechRecognitionEventLike) => {
        // Evita auto-ascolto durante la pronuncia vocale di risposta
        if (Date.now() < suppressUntilRef.current || pausedForSpeechRef.current) {
          return;
        }

        let interimAccum = '';
        let finalAccum = '';
        let confidenceSum = 0;
        let confidenceCount = 0;

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const alt = res[0];
          const text = alt?.transcript?.trim() ?? '';
          if (!text) continue;

          // Filtra eventuale eco della sintesi vocale
          if (
            /^(?:attenzione\.?\s+corrispondenza\s+incerta\.?\s+)?(?:probabile\s+)?(?:zona\s+[a-z0-9]+\s+[a-z]{1,2}|linea\s+mercato\s+[a-z0-9]+)$/i.test(
              text
            )
          ) {
            continue;
          }

          if (typeof alt?.confidence === 'number' && alt.confidence > 0) {
            confidenceSum += alt.confidence;
            confidenceCount++;
          }

          if (res.isFinal) {
            finalAccum += (finalAccum ? ' ' : '') + text;
          } else {
            interimAccum += (interimAccum ? ' ' : '') + text;
          }
        }

        const avgSpeechConf =
          confidenceCount > 0 ? confidenceSum / confidenceCount : undefined;

        if (interimAccum) {
          setInterimText(interimAccum);
          if (interimFallbackTimerRef.current !== null) {
            window.clearTimeout(interimFallbackTimerRef.current);
          }
          const snapshot = interimAccum;
          interimFallbackTimerRef.current = window.setTimeout(() => {
            if (
              Date.now() >= suppressUntilRef.current &&
              !pausedForSpeechRef.current &&
              snapshot.length >= 4
            ) {
              setLastFinalText(snapshot);
              setInterimText('');
              dispatchQueryDedup(snapshot, avgSpeechConf);
            }
          }, 950);
        }

        if (finalAccum) {
          if (interimFallbackTimerRef.current !== null) {
            window.clearTimeout(interimFallbackTimerRef.current);
            interimFallbackTimerRef.current = null;
          }
          setInterimText('');
          setLastFinalText(finalAccum);
          dispatchQueryDedup(finalAccum, avgSpeechConf);
        }
      };

      rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setMicError(
            'Permesso microfono negato. Consenti l’accesso al microfono dalle impostazioni del browser.'
          );
          wantListeningRef.current = false;
          setIsListening(false);
          return;
        }
        if (event.error === 'audio-capture') {
          setMicError('Nessun microfono rilevato sul dispositivo.');
          wantListeningRef.current = false;
          setIsListening(false);
          return;
        }
        // 'no-speech' e 'aborted' sono normali durante l'ascolto continuo -> riavvio automatico
      };

      rec.onend = () => {
        if (pausedForSpeechRef.current) {
          // Attende fine pronuncia TTS prima di riavviare
          return;
        }
        if (wantListeningRef.current) {
          restartTimerRef.current = window.setTimeout(() => {
            if (wantListeningRef.current && !pausedForSpeechRef.current) {
              startRecognitionInstance();
            }
          }, 180);
        } else {
          setIsListening(false);
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      if (wantListeningRef.current && !pausedForSpeechRef.current) {
        restartTimerRef.current = window.setTimeout(() => {
          if (wantListeningRef.current && !pausedForSpeechRef.current) {
            startRecognitionInstance();
          }
        }, 500);
      }
    }
  }, []);

  startRecognitionRef.current = startRecognitionInstance;

  const startListening = useCallback(() => {
    clearTimers();
    unlockSpeechEngine();
    setMicError(null);
    pausedForSpeechRef.current = false;
    wantListeningRef.current = true;
    startRecognitionInstance();
  }, [clearTimers, startRecognitionInstance, unlockSpeechEngine]);

  const stopListening = useCallback(() => {
    wantListeningRef.current = false;
    pausedForSpeechRef.current = false;
    clearTimers();
    setInterimText('');
    setIsListening(false);
    if (recognitionRef.current) {
      recognitionRef.current.onend = null;
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
  }, [clearTimers]);

  const toggleListening = useCallback(() => {
    unlockSpeechEngine();
    if (wantListeningRef.current || isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening, unlockSpeechEngine]);

  useEffect(() => {
    return () => {
      wantListeningRef.current = false;
      pausedForSpeechRef.current = false;
      clearTimers();
      if (recognitionRef.current) {
        recognitionRef.current.onend = null;
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [clearTimers]);

  return {
    isSupported,
    isTtsSupported,
    isListening,
    isSpeaking,
    voiceEnabled,
    setVoiceEnabled,
    voiceMuted: !voiceEnabled,
    setVoiceMuted,
    vibrationEnabled,
    setVibrationEnabled,
    selectedVoiceName,
    interimText,
    lastFinalText,
    micError,
    startListening,
    stopListening,
    toggleListening,
    speakZoneCode,
    speakPhrase,
    testVoice,
    unlockSpeechEngine,
    shouldSkipDuplicateAddress,
  };
}


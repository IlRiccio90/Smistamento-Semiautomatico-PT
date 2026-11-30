import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CornerDownLeft,
  History,
  Mic,
  MicOff,
  Search,
  Settings,
  ShieldAlert,
  Smartphone,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useMemo, useRef, useState, type FormEvent } from 'react';
import { buildCenterIndex, searchAddressInIndex } from '../engine/searchEngine';
import {
  formatReliableZoneSpeech,
  triggerReliabilityVibration,
  useVoiceSorting,
  type SpeakZoneOptions,
} from '../hooks/useVoiceSorting';
import type {
  AddressRecord,
  DeliveryCenter,
  ReliabilityTier,
  SearchOutput,
  SortingHistoryItem,
} from '../types/sorting';

interface OperationalModeScreenProps {
  center: DeliveryCenter;
  addresses: AddressRecord[];
  zoneAddresses?: AddressRecord[];
  lineeMercatoAddresses?: AddressRecord[];
  onBack: () => void;
}

function getTierStyles(tier: ReliabilityTier) {
  if (tier === 'high') {
    return {
      card: 'bg-emerald-600 text-white border-emerald-400/50',
      subText: 'text-emerald-100',
      badge: 'bg-emerald-900/35 text-white border border-white/25',
      altBtn: 'bg-white/15 hover:bg-white/25 text-white border border-white/20',
      divider: 'border-white/20',
      icon: CheckCircle2,
    };
  }
  if (tier === 'medium') {
    return {
      card: 'bg-[#FFD100] text-[#002677] border-[#EBC000]',
      subText: 'text-[#002677]/80',
      badge: 'bg-[#002677] text-[#FFD100] border border-[#002677]',
      altBtn: 'bg-[#002677]/12 hover:bg-[#002677]/20 text-[#002677] border border-[#002677]/15',
      divider: 'border-[#002677]/15',
      icon: AlertTriangle,
    };
  }
  return {
    card: 'bg-red-600 text-white border-red-400/50',
    subText: 'text-red-100',
    badge: 'bg-red-950/45 text-white border border-white/30',
    altBtn: 'bg-white/15 hover:bg-white/25 text-white border border-white/25',
    divider: 'border-white/25',
    icon: ShieldAlert,
  };
}

export function OperationalModeScreen({
  center,
  addresses,
  zoneAddresses,
  lineeMercatoAddresses,
  onBack,
}: OperationalModeScreenProps) {
  const [manualQuery, setManualQuery] = useState('');
  const [lastQuery, setLastQuery] = useState('');
  const [searchResult, setSearchResult] = useState<SearchOutput | null>(null);
  const [history, setHistory] = useState<SortingHistoryItem[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [voiceTestFeedback, setVoiceTestFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const searchIndex = useMemo(
    () => buildCenterIndex(center.id, zoneAddresses ?? addresses, lineeMercatoAddresses),
    [addresses, center.id, lineeMercatoAddresses, zoneAddresses]
  );

  const speakZoneRef = useRef<
    (z: string, s: string, c: number, opts?: SpeakZoneOptions) => boolean
  >(() => false);
  const skipDuplicateRef = useRef<(addressKey?: string) => boolean>(() => false);
  const vibrationEnabledRef = useRef<boolean>(true);

  const executeLookup = useCallback(
    (
      queryText: string,
      shouldSpeak: boolean,
      speechConfidence?: number,
      options?: { forceSpeak?: boolean }
    ) => {
      const cleaned = queryText.trim();
      if (!cleaned) return;
      setLastQuery(cleaned);

      // Ricerca eseguita esclusivamente sul database locale IndexedDB
      const output = searchAddressInIndex(searchIndex, cleaned, { speechConfidence });
      setSearchResult(output);

      if (output.best) {
        const best = output.best;
        const addressKey = best.record.id;
        const isDuplicateWithin3s =
          !options?.forceSpeak && skipDuplicateRef.current(addressKey);

        setHistory((prev) => {
          if (
            prev[0] &&
            prev[0].code === best.code &&
            prev[0].indirizzo ===
              `${best.record.tipoStrada} ${best.record.nomeStrada}${best.record.civicoRaw ? ' ' + best.record.civicoRaw : ''}` &&
            Date.now() - prev[0].timestamp < 3000
          ) {
            return prev;
          }
          const item: SortingHistoryItem = {
            id: crypto.randomUUID(),
            timestamp: Date.now(),
            query: cleaned,
            code: best.code,
            recordType: best.recordType,
            comune: best.record.comune,
            indirizzo: `${best.record.tipoStrada} ${best.record.nomeStrada}${best.record.civicoRaw ? ' ' + best.record.civicoRaw : ''}`,
            confidence: best.confidence,
            reliabilityTier: best.reliabilityTier,
          };
          return [item, ...prev.slice(0, 5)];
        });

        if (shouldSpeak && !isDuplicateWithin3s) {
          triggerReliabilityVibration(best.reliabilityTier, vibrationEnabledRef.current);
          speakZoneRef.current(best.record.zona, best.record.subzona, best.confidence, {
            addressKey,
            force: options?.forceSpeak,
            recordType: best.recordType,
          });
        }
      }
    },
    [searchIndex]
  );

  const voice = useVoiceSorting({
    onTranscriptQuery: (transcript, isFinal, speechConfidence) => {
      if (isFinal) {
        executeLookup(transcript, true, speechConfidence);
      }
    },
  });

  speakZoneRef.current = voice.speakZoneCode;
  skipDuplicateRef.current = voice.shouldSkipDuplicateAddress;
  vibrationEnabledRef.current = voice.vibrationEnabled;

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!manualQuery.trim()) return;
    voice.unlockSpeechEngine();
    executeLookup(manualQuery, true, 1);
  };

  const handleRunVoiceTest = () => {
    const res = voice.testVoice();
    setVoiceTestFeedback(res);
  };

  const bestMatch = searchResult?.best ?? null;
  const tierStyles = bestMatch ? getTierStyles(bestMatch.reliabilityTier) : null;
  const TierIcon = tierStyles?.icon ?? CheckCircle2;

  return (
    <div className="min-h-[100dvh] bg-[#001D5C] text-white flex flex-col">
      {/* Compact Sticky Top Bar */}
      <header className="sticky top-0 z-30 bg-[#002677]/95 backdrop-blur-md border-b border-white/10 pt-safe">
        <div className="max-w-5xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                voice.stopListening();
                onBack();
              }}
              aria-label="Esci da modalità operativa"
              className="min-h-[44px] min-w-[44px] -ml-1 rounded-xl flex items-center justify-center hover:bg-white/10 active:scale-95 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-extrabold truncate text-[#FFD100]">
                {center.name} · v{center.localVersion ?? center.version}
              </p>
              <p className="text-[11px] text-blue-200 truncate tabular-nums">
                {addresses.length.toLocaleString('it-IT')} indirizzi locali ·{' '}
                {voice.isListening ? 'Microfono attivo' : 'In attesa'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                voice.unlockSpeechEngine();
                voice.setVoiceEnabled((v) => !v);
              }}
              aria-label={voice.voiceEnabled ? 'Voce attivata' : 'Voce disattivata'}
              className={`min-h-[42px] px-2.5 sm:px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                voice.voiceEnabled
                  ? 'bg-white/12 hover:bg-white/20 text-white'
                  : 'bg-red-500/25 border border-red-300/40 text-red-100'
              }`}
            >
              {voice.voiceEnabled ? (
                <>
                  <Volume2 className="w-4 h-4 text-[#FFD100]" />
                  <span className="hidden sm:inline">Voce On</span>
                </>
              ) : (
                <>
                  <VolumeX className="w-4 h-4 text-red-300" />
                  <span className="hidden sm:inline">Voce Off</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                voice.unlockSpeechEngine();
                setShowSettings(true);
              }}
              aria-label="Impostazioni sintesi vocale"
              className="min-h-[42px] px-2.5 sm:px-3 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
            >
              <Settings className="w-4 h-4 text-[#FFD100]" />
              <span>Impostazioni</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main High-Contrast Sorting Display */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 pt-4 pb-operative flex flex-col justify-between gap-4">
        {/* Stato Ascolto + Ultimo Indirizzo Riconosciuto */}
        <section className="rounded-2xl bg-white/8 border border-white/12 px-4 py-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold uppercase tracking-wider text-blue-200">
              {voice.isSpeaking
                ? 'Pronuncia risultato...'
                : voice.isListening
                  ? 'Ascolto continuo attivo — leggi un indirizzo'
                  : 'Premi il microfono per iniziare lo smistamento'}
            </span>
            {searchResult && (
              <span className="font-mono text-[11px] text-blue-200/80 tabular-nums shrink-0">
                {searchResult.elapsedMs.toFixed(1)} ms
              </span>
            )}
          </div>

          <p className="mt-1.5 text-sm sm:text-base font-semibold text-white min-h-[1.5rem] truncate">
            {voice.interimText ? (
              <span className="text-[#FFD100]">{voice.interimText}</span>
            ) : lastQuery ? (
              <span>“{lastQuery}”</span>
            ) : (
              <span className="text-blue-200/60">
                Esempio: “Sant’Angelo Lodigiano Via Alcide De Gasperi 10”
              </span>
            )}
          </p>

          {voice.micError && (
            <p className="mt-2 text-xs font-semibold text-amber-300">
              {voice.micError}
            </p>
          )}
        </section>

        {/* HUGE RELIABILITY-COLORED FULL-DISPLAY RESULT CARD */}
        {bestMatch && tierStyles ? (
          <section
            className={`flex-1 flex flex-col items-center justify-center rounded-3xl border-2 p-5 sm:p-8 shadow-2xl min-h-[220px] sm:min-h-[280px] text-center transition-colors ${tierStyles.card} ${
              bestMatch.recordType === 'LINEA_MERCATO'
                ? 'ring-4 ring-[#FFD100] shadow-[0_0_40px_rgba(255,209,0,0.28)]'
                : ''
            }`}
          >
            {/* Stato Affidabilità & Percentuale + Evidenza Linea Mercato */}
            <div className="flex flex-wrap items-center justify-center gap-2.5 mb-2">
              {bestMatch.recordType === 'LINEA_MERCATO' && (
                <span className="px-3.5 py-1 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider bg-[#002677] text-[#FFD100] border-2 border-[#FFD100] shadow-md">
                  LINEA MERCATO
                </span>
              )}
              <span
                className={`px-3 py-1 rounded-xl text-xs sm:text-sm font-extrabold uppercase tracking-wider inline-flex items-center gap-1.5 ${tierStyles.badge}`}
              >
                <TierIcon className="w-4 h-4" />
                <span>{bestMatch.reliabilityLabel}</span>
              </span>
              <span className="font-mono text-lg sm:text-xl font-black tabular-nums">
                {bestMatch.confidence}%
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                voice.unlockSpeechEngine();
                triggerReliabilityVibration(bestMatch.reliabilityTier, voice.vibrationEnabled);
                voice.speakZoneCode(
                  bestMatch.record.zona,
                  bestMatch.record.subzona,
                  bestMatch.confidence,
                  {
                    addressKey: bestMatch.record.id,
                    force: true,
                    recordType: bestMatch.recordType,
                  }
                );
              }}
              title="Tocca per riascoltare"
              className={`my-1 font-mono font-black tracking-tight leading-none tabular-nums select-none active:scale-95 transition-transform ${
                bestMatch.recordType === 'LINEA_MERCATO'
                  ? 'text-[5rem] sm:text-[7.5rem] md:text-[9rem] px-5 py-2 rounded-3xl bg-[#002677]/90 text-[#FFD100] border-2 border-[#FFD100] shadow-lg'
                  : 'text-[6rem] sm:text-[8.5rem] md:text-[10rem]'
              }`}
            >
              {bestMatch.code}
            </button>

            <div className="space-y-1 max-w-xl mt-2">
              {bestMatch.recordType === 'LINEA_MERCATO' && (
                <p className="text-sm sm:text-base font-black uppercase tracking-wide text-[#002677] bg-[#FFD100] inline-block px-3 py-0.5 rounded-lg mb-1">
                  {bestMatch.lineaMercatoLabel || `Linea Mercato ${bestMatch.lineaMercatoNumber || bestMatch.record.zona}`} · Eccezione civico specifico
                </p>
              )}
              <p className="text-base sm:text-xl font-extrabold">
                {bestMatch.record.tipoStrada} {bestMatch.record.nomeStrada}
                {bestMatch.record.civicoRaw ? ` ${bestMatch.record.civicoRaw}` : ''}
              </p>
              <p className={`text-xs sm:text-sm font-bold ${tierStyles.subText}`}>
                {bestMatch.record.comune}
                {bestMatch.record.frazione ? ` · ${bestMatch.record.frazione}` : ''}
                {bestMatch.record.note ? ` · ${bestMatch.record.note}` : ''}
              </p>
              {bestMatch.recordType === 'LINEA_MERCATO' && searchResult?.ordinaryFallback && (
                <p className={`text-xs font-bold ${tierStyles.subText}`}>
                  Zona ordinaria senza eccezione: {searchResult.ordinaryFallback.code}
                </p>
              )}
              <p className={`pt-1 text-xs font-semibold ${tierStyles.subText}`}>
                Voce: “
                {formatReliableZoneSpeech(
                  bestMatch.record.zona,
                  bestMatch.record.subzona,
                  bestMatch.confidence,
                  bestMatch.recordType
                )}
                ”
              </p>
            </div>

            {/* Quando affidabilità < 80% mostra sempre le 3 migliori alternative */}
            {searchResult &&
              searchResult.alternatives.length > 0 &&
              (bestMatch.confidence < 80 || bestMatch.reliabilityTier !== 'high') && (
                <div
                  className={`mt-5 pt-4 border-t ${tierStyles.divider} w-full max-w-xl`}
                >
                  <p className={`text-[11px] font-extrabold uppercase tracking-wider mb-2 ${tierStyles.subText}`}>
                    {bestMatch.confidence < 80
                      ? '3 migliori alternative trovate:'
                      : 'Altre corrispondenze possibili:'}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {searchResult.alternatives.slice(0, 3).map((alt) => (
                      <button
                        key={alt.record.id}
                        type="button"
                        onClick={() => {
                          voice.unlockSpeechEngine();
                          setSearchResult({
                            ...searchResult,
                            best: alt,
                          });
                          triggerReliabilityVibration(alt.reliabilityTier, voice.vibrationEnabled);
                          voice.speakZoneCode(
                            alt.record.zona,
                            alt.record.subzona,
                            alt.confidence,
                            {
                              addressKey: alt.record.id,
                              force: true,
                              recordType: alt.recordType,
                            }
                          );
                        }}
                        className={`min-h-[48px] px-3 py-2 rounded-xl text-left transition-colors ${tierStyles.altBtn}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-black text-base tabular-nums">
                            {alt.code}
                          </span>
                          <span className="font-mono text-xs font-extrabold tabular-nums">
                            {alt.confidence}%
                          </span>
                        </div>
                        <p className="text-[11px] font-bold truncate mt-0.5">
                          {alt.record.nomeStrada}
                          {alt.record.civicoRaw ? ` ${alt.record.civicoRaw}` : ''}
                        </p>
                        <p className="text-[10px] opacity-80 truncate">
                          {alt.recordType === 'LINEA_MERCATO' ? 'Linea Mercato · ' : ''}
                          {alt.record.comune}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
          </section>
        ) : searchResult ? (
          <section className="flex-1 flex flex-col items-center justify-center rounded-3xl bg-red-600 text-white border-2 border-red-400/50 p-6 sm:p-8 shadow-2xl min-h-[220px] sm:min-h-[280px] text-center">
            <div className="max-w-md space-y-2">
              <p className="font-mono text-5xl sm:text-6xl font-black opacity-80">
                —
              </p>
              <p className="text-lg font-extrabold">
                Indirizzo non trovato nell’archivio locale
              </p>
              <p className="text-xs sm:text-sm font-medium text-red-100">
                Prova a ripetere specificando prima il Comune e poi il nome della via (es. “Sant’Angelo Via De Gasperi”).
              </p>
            </div>
          </section>
        ) : (
          <section className="flex-1 flex flex-col items-center justify-center rounded-3xl bg-[#FFD100] text-[#002677] p-6 sm:p-8 shadow-2xl min-h-[220px] sm:min-h-[280px] text-center">
            <div className="max-w-md space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-[#002677]/10 flex items-center justify-center mx-auto">
                <Mic className="w-8 h-8 text-[#002677]" />
              </div>
              <p className="text-xl sm:text-2xl font-extrabold text-[#002677]">
                Pronto per lo smistamento offline
              </p>
              <p className="text-xs sm:text-sm font-semibold text-[#002677]/80">
                Attiva il microfono continuo qui sotto e leggi ad alta voce l’indirizzo dalla corrispondenza. Tutte le ricerche avvengono sul database locale.
              </p>
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    voice.unlockSpeechEngine();
                    setShowSettings(true);
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-[#002677] hover:bg-[#001D5C] text-white font-bold text-xs inline-flex items-center gap-1.5"
                >
                  <Settings className="w-4 h-4 text-[#FFD100]" />
                  <span>Impostazioni e Test Voce</span>
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Recent History Strip */}
        {history.length > 0 && (
          <section className="flex items-center gap-2 overflow-x-auto pb-1">
            <History className="w-4 h-4 text-blue-200/70 shrink-0" />
            {history.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  voice.unlockSpeechEngine();
                  executeLookup(item.query, true, 1, { forceSpeak: true });
                }}
                className="min-h-[40px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-left shrink-0 flex items-center gap-2"
              >
                <span
                  className={`font-mono font-extrabold text-sm tabular-nums ${
                    item.reliabilityTier === 'high'
                      ? 'text-emerald-300'
                      : item.reliabilityTier === 'medium'
                        ? 'text-[#FFD100]'
                        : 'text-red-300'
                  }`}
                >
                  {item.code} ({item.confidence}%)
                </span>
                <span className="text-xs text-blue-100 truncate max-w-[150px]">
                  {item.indirizzo}
                </span>
              </button>
            ))}
          </section>
        )}

        {/* Ergonomic Bottom Thumb-Zone Controls */}
        <section className="space-y-3">
          <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-blue-200/70 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={manualQuery}
                onChange={(e) => setManualQuery(e.target.value)}
                placeholder="Oppure digita indirizzo (es. Sant'Angelo Via De Gasperi 10)"
                className="w-full min-h-[48px] pl-10 pr-3 rounded-2xl bg-white/10 border border-white/15 text-sm text-white placeholder:text-blue-200/60 focus:outline-none focus:border-[#FFD100]"
              />
            </div>
            <button
              type="submit"
              aria-label="Cerca indirizzo"
              className="min-h-[48px] min-w-[48px] px-4 rounded-2xl bg-white/15 hover:bg-white/25 text-white font-bold text-sm inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              <CornerDownLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Cerca</span>
            </button>
          </form>

          <button
            type="button"
            onClick={voice.toggleListening}
            className={`w-full min-h-[64px] rounded-2xl font-extrabold text-base sm:text-lg flex items-center justify-center gap-3 transition-all active:scale-[0.98] shadow-xl ${
              voice.isListening
                ? 'bg-red-600 hover:bg-red-700 text-white ring-4 ring-red-400/35'
                : 'bg-[#FFD100] hover:bg-[#EBC000] text-[#002677]'
            }`}
          >
            {voice.isListening ? (
              <>
                <span className="relative flex h-3.5 w-3.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                  <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-white" />
                </span>
                <MicOff className="w-6 h-6" />
                <span>Microfono Continuo Attivo · Tocca per Fermare</span>
              </>
            ) : (
              <>
                <Mic className="w-6 h-6" />
                <span>
                  {voice.isSupported
                    ? 'Attiva Microfono Continuo'
                    : 'Microfono non supportato su questo browser'}
                </span>
              </>
            )}
          </button>
        </section>
      </main>

      {/* Modal Impostazioni Sintesi Vocale & Vibrazione */}
      {showSettings && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs overflow-y-auto flex items-start justify-center p-4 pb-dialog-safe text-[#0A1628]"
          onClick={() => setShowSettings(false)}
        >
          <div
            className="bg-white rounded-3xl w-full max-w-md p-6 shadow-2xl space-y-5 my-auto max-h-[max(260px,calc(100dvh-272px))] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-[#003399] text-[#FFD100] flex items-center justify-center shrink-0">
                  <Settings className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-[#003399]">
                    Impostazioni Voce e Vibrazione
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Sintesi vocale italiana ad alto volume e feedback tattile
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Chiudi impostazioni"
                onClick={() => setShowSettings(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Voce attivata / disattivata */}
            <div className="rounded-2xl border border-slate-200 p-4 space-y-3 bg-slate-50/70">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-extrabold text-[#0A1628]">
                    Sintesi Vocale Automatica
                  </p>
                  <p className="text-xs text-slate-600">
                    Voce: {voice.selectedVoiceName || 'Italiana (it-IT)'} · Volume massimo (100%)
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  voice.unlockSpeechEngine();
                  voice.setVoiceEnabled((prev) => !prev);
                }}
                className={`w-full min-h-[48px] px-4 rounded-xl font-extrabold text-sm inline-flex items-center justify-center gap-2 transition-colors ${
                  voice.voiceEnabled
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                }`}
              >
                {voice.voiceEnabled ? (
                  <>
                    <Volume2 className="w-5 h-5" />
                    <span>Voce attivata</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="w-5 h-5" />
                    <span>Voce disattivata</span>
                  </>
                )}
              </button>
            </div>

            {/* Pulsante Test Voce */}
            <div className="rounded-2xl border border-[#003399]/20 p-4 space-y-3 bg-blue-50/50">
              <div>
                <p className="text-sm font-extrabold text-[#003399]">
                  Test Automatico Sintesi Vocale
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Verifica il funzionamento dell’audio su browser mobile Android e PWA installata pronunciando “Sintesi vocale operativa”.
                </p>
              </div>

              <button
                type="button"
                onClick={handleRunVoiceTest}
                className="w-full min-h-[48px] px-4 rounded-xl bg-[#FFD100] hover:bg-[#EBC000] text-[#002677] font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-xs"
              >
                <Volume2 className="w-5 h-5" />
                <span>Test Voce</span>
              </button>

              {voiceTestFeedback && (
                <div
                  className={`rounded-xl border px-3 py-2.5 text-xs font-semibold ${
                    voiceTestFeedback.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {voiceTestFeedback.message}
                </div>
              )}
            </div>

            {/* Vibrazione */}
            <div className="rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-[#0A1628] inline-flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-[#003399]" />
                    <span>Vibrazione Conferma Risultato</span>
                  </p>
                  <p className="text-xs text-slate-600 mt-1">
                    Verde (≥95%): 1 vibrazione · Giallo (80–94%): 2 vibrazioni · Rosso (&lt;80%): 3 vibrazioni
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => voice.setVibrationEnabled((v) => !v)}
                className={`w-full min-h-[46px] px-4 rounded-xl font-bold text-xs sm:text-sm border transition-colors ${
                  voice.vibrationEnabled
                    ? 'bg-[#003399] border-[#003399] text-white'
                    : 'bg-white border-slate-300 text-slate-700'
                }`}
              >
                {voice.vibrationEnabled ? 'Vibrazione attivata' : 'Vibrazione disattivata'}
              </button>
            </div>

            <div className="flex flex-col gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="w-full min-h-[48px] rounded-xl border border-slate-300 font-bold text-sm text-slate-700 hover:bg-slate-50"
              >
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

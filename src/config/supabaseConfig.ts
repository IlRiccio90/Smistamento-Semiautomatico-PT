/**
 * Configurazione Supabase frontend.
 * Sicurezza: utilizza ESCLUSIVAMENTE import.meta.env.VITE_SUPABASE_URL e
 * import.meta.env.VITE_SUPABASE_ANON_KEY.
 * Non utilizzare MAI SUPABASE_SERVICE_ROLE_KEY nel frontend.
 */

declare const __SUPABASE_BUILD_META__:
  | {
      urlSource: string;
      keySource: string;
      buildMode: string;
      builtAt: string;
    }
  | undefined;

function normalizeValue(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\/+$/, '');
}

function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export type KeyInspectionResult =
  | { valid: true; keyType: 'sb_publishable' | 'jwt_anon' | 'custom_anon'; length: number }
  | { valid: false; reason: string; length: number };

export function inspectPublishableKey(key: string): KeyInspectionResult {
  const trimmed = key.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) {
    return {
      valid: false,
      length: 0,
      reason:
        'Variabile VITE_SUPABASE_ANON_KEY assente o vuota nella build.',
    };
  }

  if (trimmed.startsWith('sb_secret_')) {
    return {
      valid: false,
      length: trimmed.length,
      reason:
        'Chiave segreta (sb_secret_*) bloccata nel frontend per sicurezza: utilizzare esclusivamente VITE_SUPABASE_ANON_KEY.',
    };
  }

  if (trimmed.length < 20) {
    return {
      valid: false,
      length: trimmed.length,
      reason: `VITE_SUPABASE_ANON_KEY incompleta o troppo corta (${trimmed.length} caratteri). Verifica il valore completo della chiave anon.`,
    };
  }

  if (trimmed.startsWith('eyJ')) {
    const parts = trimmed.split('.');
    if (parts.length !== 3) {
      return {
        valid: false,
        length: trimmed.length,
        reason:
          'VITE_SUPABASE_ANON_KEY JWT malformata (numero segmenti JWT diverso da 3). Verifica di non aver troncato la chiave.',
      };
    }
    try {
      const payloadB64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const payloadJson = JSON.parse(atob(payloadB64)) as { role?: string };
      if (payloadJson?.role === 'service_role') {
        return {
          valid: false,
          length: trimmed.length,
          reason:
            'SUPABASE_SERVICE_ROLE_KEY (role=service_role) rilevata e bloccata nel frontend: utilizzare esclusivamente VITE_SUPABASE_ANON_KEY.',
        };
      }
      return { valid: true, keyType: 'jwt_anon', length: trimmed.length };
    } catch {
      return {
        valid: false,
        length: trimmed.length,
        reason:
          'Payload JWT di VITE_SUPABASE_ANON_KEY non decodificabile (possibile carattere non valido o chiave troncata).',
      };
    }
  }

  if (trimmed.startsWith('sb_publishable_')) {
    return { valid: true, keyType: 'sb_publishable', length: trimmed.length };
  }

  return { valid: true, keyType: 'custom_anon', length: trimmed.length };
}

export function isPublishableKeySafe(key: string): boolean {
  return inspectPublishableKey(key).valid;
}

function readEnvSupabaseUrl(): { value: string; source: 'import.meta.env' | 'runtime-window' | 'none' } {
  const fromImportMeta = normalizeValue(
    typeof import.meta.env !== 'undefined' ? import.meta.env.VITE_SUPABASE_URL : ''
  );
  if (fromImportMeta) {
    return { value: fromImportMeta, source: 'import.meta.env' };
  }
  const fromWindow = normalizeValue(
    typeof window !== 'undefined' ? window.__RUNTIME_SUPABASE_ENV__?.VITE_SUPABASE_URL : ''
  );
  if (fromWindow) {
    return { value: fromWindow, source: 'runtime-window' };
  }
  return { value: '', source: 'none' };
}

function readEnvSupabaseAnonKey(): { value: string; source: 'import.meta.env' | 'runtime-window' | 'none' } {
  const clean = (raw: unknown) =>
    String(raw || '')
      .trim()
      .replace(/^["']|["']$/g, '');

  const fromImportMeta = clean(
    typeof import.meta.env !== 'undefined' ? import.meta.env.VITE_SUPABASE_ANON_KEY || '' : ''
  );
  if (fromImportMeta) {
    return { value: fromImportMeta, source: 'import.meta.env' };
  }
  const fromWindow = clean(
    typeof window !== 'undefined' ? window.__RUNTIME_SUPABASE_ENV__?.VITE_SUPABASE_ANON_KEY || '' : ''
  );
  if (fromWindow) {
    return { value: fromWindow, source: 'runtime-window' };
  }
  return { value: '', source: 'none' };
}

export function getSupabaseUrl(): string {
  return readEnvSupabaseUrl().value;
}

export function getSupabaseAnonKey(): string {
  return readEnvSupabaseAnonKey().value;
}

export const SUPABASE_URL: string = getSupabaseUrl();

export const SUPABASE_ANON_KEY: string = getSupabaseAnonKey();

export function getSupabaseBuildMeta(): {
  urlSource: string;
  keySource: string;
  buildMode: string;
  builtAt: string;
} {
  const urlRead = readEnvSupabaseUrl();
  const keyRead = readEnvSupabaseAnonKey();

  if (typeof __SUPABASE_BUILD_META__ !== 'undefined') {
    return {
      urlSource:
        __SUPABASE_BUILD_META__.urlSource !== 'none'
          ? __SUPABASE_BUILD_META__.urlSource
          : urlRead.value
            ? `VITE_SUPABASE_URL (${urlRead.source})`
            : 'none',
      keySource:
        __SUPABASE_BUILD_META__.keySource !== 'none'
          ? __SUPABASE_BUILD_META__.keySource
          : keyRead.value
            ? `VITE_SUPABASE_ANON_KEY (${keyRead.source})`
            : 'none',
      buildMode: __SUPABASE_BUILD_META__.buildMode,
      builtAt: __SUPABASE_BUILD_META__.builtAt,
    };
  }

  return {
    urlSource: urlRead.value ? `VITE_SUPABASE_URL (${urlRead.source})` : 'none',
    keySource: keyRead.value ? `VITE_SUPABASE_ANON_KEY (${keyRead.source})` : 'none',
    buildMode: 'runtime',
    builtAt: '',
  };
}

export interface SupabaseConfigInspection {
  urlLoaded: boolean;
  keyLoaded: boolean;
  urlHost: string | null;
  urlError: string | null;
  keyError: string | null;
  keyType: string | null;
  keyLength: number;
  buildMeta: ReturnType<typeof getSupabaseBuildMeta>;
  ready: boolean;
}

export function inspectSupabaseConfig(): SupabaseConfigInspection {
  const buildMeta = getSupabaseBuildMeta();
  const currentUrl = getSupabaseUrl();
  const currentKey = getSupabaseAnonKey();

  let urlLoaded = false;
  let urlHost: string | null = null;
  let urlError: string | null = null;

  if (!currentUrl) {
    urlError = 'Variabile VITE_SUPABASE_URL mancante o vuota nella build.';
  } else if (!isValidHttpUrl(currentUrl)) {
    urlError = `VITE_SUPABASE_URL non valido ("${currentUrl}"): deve iniziare con https:// (es. https://xxxx.supabase.co).`;
  } else {
    urlLoaded = true;
    try {
      urlHost = new URL(currentUrl).host;
    } catch {
      urlHost = null;
    }
  }

  const keyInspection = inspectPublishableKey(currentKey);
  const keyLoaded = keyInspection.valid;
  const keyError = keyInspection.valid ? null : keyInspection.reason;
  const keyType = keyInspection.valid ? keyInspection.keyType : null;

  return {
    urlLoaded,
    keyLoaded,
    urlHost,
    urlError,
    keyError,
    keyType,
    keyLength: keyInspection.length,
    buildMeta,
    ready: urlLoaded && keyLoaded,
  };
}

export function hasCentralizedSupabaseConfig(): boolean {
  return inspectSupabaseConfig().ready;
}


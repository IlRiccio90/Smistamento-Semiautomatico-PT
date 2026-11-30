import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AddressRecord,
  CloudSyncDeltaResponse,
  DeliveryCenter,
  PdfDocumentRecord,
} from '../types/sorting';

export interface SyncQueueItem {
  id: string;
  centerId: string;
  centerName: string;
  action: 'sincronizzazione' | 'aggiornamento_incrementale';
  version: number;
  createdAt: number;
}

interface SmistamentoDBSchema extends DBSchema {
  centers: {
    key: string;
    value: DeliveryCenter;
    indexes: { 'by-updated': number };
  };
  pdfs: {
    key: string;
    value: PdfDocumentRecord;
    indexes: { 'by-center': string };
  };
  pdfBlobs: {
    key: string;
    value: {
      id: string;
      centerId: string;
      buffer: ArrayBuffer;
    };
    indexes: { 'by-center': string };
  };
  addresses: {
    key: string;
    value: AddressRecord;
    indexes: {
      'by-center': string;
      'by-pdf': string;
      'by-center-comune': [string, string];
    };
  };
  zone: {
    key: string;
    value: AddressRecord;
    indexes: {
      'by-center': string;
      'by-pdf': string;
      'by-center-comune': [string, string];
    };
  };
  linee_mercato: {
    key: string;
    value: AddressRecord;
    indexes: {
      'by-center': string;
      'by-pdf': string;
      'by-center-comune': [string, string];
    };
  };
  syncMeta: {
    key: string;
    value: {
      key: string;
      value: string | number;
    };
  };
  syncQueue: {
    key: string;
    value: SyncQueueItem;
  };
}

const DB_NAME = 'smistamento-pt-db';
const DB_VERSION = 3;

let dbPromise: Promise<IDBPDatabase<SmistamentoDBSchema>> | null = null;

function isLineaMercatoRecord(rec: Pick<AddressRecord, 'tipo' | 'zona'>): boolean {
  return rec.tipo === 'LINEA_MERCATO' || /^LM\s*\d+/i.test(rec.zona || '');
}

function getDb(): Promise<IDBPDatabase<SmistamentoDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<SmistamentoDBSchema>(DB_NAME, DB_VERSION, {
      async upgrade(db, oldVersion, _newVersion, transaction) {
        if (!db.objectStoreNames.contains('centers')) {
          const centersStore = db.createObjectStore('centers', { keyPath: 'id' });
          centersStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('pdfs')) {
          const pdfsStore = db.createObjectStore('pdfs', { keyPath: 'id' });
          pdfsStore.createIndex('by-center', 'centerId');
        }
        if (!db.objectStoreNames.contains('pdfBlobs')) {
          const blobsStore = db.createObjectStore('pdfBlobs', { keyPath: 'id' });
          blobsStore.createIndex('by-center', 'centerId');
        }
        if (!db.objectStoreNames.contains('addresses')) {
          const addrStore = db.createObjectStore('addresses', { keyPath: 'id' });
          addrStore.createIndex('by-center', 'centerId');
          addrStore.createIndex('by-pdf', 'pdfId');
          addrStore.createIndex('by-center-comune', ['centerId', 'comuneNorm']);
        }
        if (!db.objectStoreNames.contains('zone')) {
          const zoneStore = db.createObjectStore('zone', { keyPath: 'id' });
          zoneStore.createIndex('by-center', 'centerId');
          zoneStore.createIndex('by-pdf', 'pdfId');
          zoneStore.createIndex('by-center-comune', ['centerId', 'comuneNorm']);
        }
        if (!db.objectStoreNames.contains('linee_mercato')) {
          const lmStore = db.createObjectStore('linee_mercato', { keyPath: 'id' });
          lmStore.createIndex('by-center', 'centerId');
          lmStore.createIndex('by-pdf', 'pdfId');
          lmStore.createIndex('by-center-comune', ['centerId', 'comuneNorm']);
        }
        if (!db.objectStoreNames.contains('syncMeta')) {
          db.createObjectStore('syncMeta', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('syncQueue')) {
          db.createObjectStore('syncQueue', { keyPath: 'id' });
        }

        // Migrazione da schema v2 ('addresses') alle due tabelle separate 'zone' e 'linee_mercato'
        if (oldVersion < 3 && db.objectStoreNames.contains('addresses')) {
          const legacyStore = transaction.objectStore('addresses');
          const zoneStore = transaction.objectStore('zone');
          const lmStore = transaction.objectStore('linee_mercato');
          const legacyAll = await legacyStore.getAll();
          for (const rec of legacyAll) {
            if (isLineaMercatoRecord(rec)) {
              const cleanNum = rec.lineaMercato || rec.zona.replace(/^LM\s*/i, '');
              await lmStore.put({
                ...rec,
                tipo: 'LINEA_MERCATO',
                lineaMercato: cleanNum,
                zona: cleanNum,
                subzona: '',
              });
            } else {
              await zoneStore.put({
                ...rec,
                tipo: 'ZONA',
              });
            }
          }
          await legacyStore.clear();
        }
      },
    });
  }
  return dbPromise;
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}

export async function listCenters(): Promise<DeliveryCenter[]> {
  const db = await getDb();
  const all = await db.getAll('centers');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getCenter(centerId: string): Promise<DeliveryCenter | undefined> {
  const db = await getDb();
  return db.get('centers', centerId);
}

export async function createCenter(name: string, notes: string): Promise<DeliveryCenter> {
  const db = await getDb();
  const now = Date.now();
  const center: DeliveryCenter = {
    id: crypto.randomUUID(),
    name: name.trim(),
    notes: notes.trim(),
    createdAt: now,
    updatedAt: now,
    version: 1,
    localVersion: 1,
    syncedAt: now,
    pdfCount: 0,
    addressCount: 0,
    zones: [],
    comuni: [],
  };
  await db.put('centers', center);
  return center;
}

export async function recomputeCenterStats(centerId: string): Promise<DeliveryCenter | null> {
  const db = await getDb();
  const center = await db.get('centers', centerId);
  if (!center) return null;

  const [pdfs, zoneList, lmList] = await Promise.all([
    db.getAllFromIndex('pdfs', 'by-center', centerId),
    db.getAllFromIndex('zone', 'by-center', centerId),
    db.getAllFromIndex('linee_mercato', 'by-center', centerId),
  ]);

  const zonesSet = new Set<string>();
  const comuniSet = new Set<string>();

  for (const pdf of pdfs) {
    if (pdf.zoneNumber) {
      zonesSet.add(pdf.tipo === 'LINEA_MERCATO' ? `LM${pdf.zoneNumber}` : pdf.zoneNumber);
    }
  }
  for (const addr of zoneList) {
    if (addr.zona) zonesSet.add(addr.zona);
    if (addr.comune) comuniSet.add(addr.comune);
  }
  for (const addr of lmList) {
    const lmCode = addr.lineaMercato || addr.zona;
    if (lmCode) zonesSet.add(`LM${lmCode.replace(/^LM\s*/i, '')}`);
    if (addr.comune) comuniSet.add(addr.comune);
  }

  const updated: DeliveryCenter = {
    ...center,
    pdfCount: pdfs.length,
    addressCount: zoneList.length + lmList.length,
    zones: Array.from(zonesSet).sort((a, b) => a.localeCompare(b, 'it', { numeric: true })),
    comuni: Array.from(comuniSet).sort((a, b) => a.localeCompare(b, 'it')),
    updatedAt: Date.now(),
  };

  await db.put('centers', updated);
  return updated;
}

/**
 * Rimuove solo dal dispositivo locale (IndexedDB) un Centro sincronizzato.
 * Non modifica mai il database centrale cloud.
 */
export async function removeCenterFromDevice(centerId: string): Promise<void> {
  const db = await getDb();
  const [pdfs, zoneKeys, lmKeys] = await Promise.all([
    db.getAllFromIndex('pdfs', 'by-center', centerId),
    db.getAllKeysFromIndex('zone', 'by-center', centerId),
    db.getAllKeysFromIndex('linee_mercato', 'by-center', centerId),
  ]);

  const tx = db.transaction(['centers', 'pdfs', 'pdfBlobs', 'zone', 'linee_mercato'], 'readwrite');
  await tx.objectStore('centers').delete(centerId);
  for (const pdf of pdfs) {
    await tx.objectStore('pdfs').delete(pdf.id);
    await tx.objectStore('pdfBlobs').delete(pdf.id);
  }
  const zoneStore = tx.objectStore('zone');
  for (const key of zoneKeys) {
    await zoneStore.delete(key);
  }
  const lmStore = tx.objectStore('linee_mercato');
  for (const key of lmKeys) {
    await lmStore.delete(key);
  }
  await tx.done;
}

export const deleteCenter = removeCenterFromDevice;

export async function listPdfsByCenter(centerId: string): Promise<PdfDocumentRecord[]> {
  const db = await getDb();
  const list = await db.getAllFromIndex('pdfs', 'by-center', centerId);
  return list
    .map((p) => ({
      ...p,
      tipo: p.tipo ?? (/linea[\s_-]*mercato|\bLM[\s_-]*\d+/i.test(p.fileName) ? 'LINEA_MERCATO' : 'ZONA'),
    }))
    .sort(
      (a, b) =>
        a.tipo.localeCompare(b.tipo) ||
        a.zoneNumber.localeCompare(b.zoneNumber, 'it', { numeric: true }) ||
        b.importedAt - a.importedAt
    );
}

export async function getPdfBlob(pdfId: string): Promise<ArrayBuffer | null> {
  const db = await getDb();
  const rec = await db.get('pdfBlobs', pdfId);
  return rec?.buffer ?? null;
}

export async function savePdfAndAddresses(
  pdfRecord: PdfDocumentRecord,
  pdfBuffer: ArrayBuffer,
  addresses: AddressRecord[]
): Promise<DeliveryCenter | null> {
  const db = await getDb();

  {
    const tx = db.transaction(['pdfs', 'pdfBlobs'], 'readwrite');
    await tx.objectStore('pdfs').put(pdfRecord);
    await tx.objectStore('pdfBlobs').put({
      id: pdfRecord.id,
      centerId: pdfRecord.centerId,
      buffer: pdfBuffer,
    });
    await tx.done;
  }

  const targetStoreName = pdfRecord.tipo === 'LINEA_MERCATO' ? 'linee_mercato' : 'zone';
  const CHUNK_SIZE = 1000;
  for (let i = 0; i < addresses.length; i += CHUNK_SIZE) {
    const chunk = addresses.slice(i, i + CHUNK_SIZE);
    const tx = db.transaction(targetStoreName, 'readwrite');
    const store = tx.objectStore(targetStoreName);
    for (const addr of chunk) {
      store.put({
        ...addr,
        tipo: pdfRecord.tipo,
      });
    }
    await tx.done;
  }

  return recomputeCenterStats(pdfRecord.centerId);
}

export async function deletePdfAndAddresses(
  centerId: string,
  pdfId: string
): Promise<DeliveryCenter | null> {
  const db = await getDb();
  const [zoneKeys, lmKeys] = await Promise.all([
    db.getAllKeysFromIndex('zone', 'by-pdf', pdfId),
    db.getAllKeysFromIndex('linee_mercato', 'by-pdf', pdfId),
  ]);
  const tx = db.transaction(['pdfs', 'pdfBlobs', 'zone', 'linee_mercato'], 'readwrite');
  await tx.objectStore('pdfs').delete(pdfId);
  await tx.objectStore('pdfBlobs').delete(pdfId);
  const zoneStore = tx.objectStore('zone');
  for (const key of zoneKeys) {
    await zoneStore.delete(key);
  }
  const lmStore = tx.objectStore('linee_mercato');
  for (const key of lmKeys) {
    await lmStore.delete(key);
  }
  await tx.done;

  return recomputeCenterStats(centerId);
}

export async function loadCenterZoneRecords(centerId: string): Promise<AddressRecord[]> {
  const db = await getDb();
  const list = await db.getAllFromIndex('zone', 'by-center', centerId);
  return list.map((r) => ({ ...r, tipo: 'ZONA' }));
}

export async function loadCenterLineeMercatoRecords(centerId: string): Promise<AddressRecord[]> {
  const db = await getDb();
  const list = await db.getAllFromIndex('linee_mercato', 'by-center', centerId);
  return list.map((r) => ({
    ...r,
    tipo: 'LINEA_MERCATO',
    lineaMercato: r.lineaMercato || r.zona.replace(/^LM\s*/i, ''),
  }));
}

export async function loadCenterAddresses(centerId: string): Promise<AddressRecord[]> {
  const [zoneList, lmList] = await Promise.all([
    loadCenterZoneRecords(centerId),
    loadCenterLineeMercatoRecords(centerId),
  ]);
  return [...zoneList, ...lmList];
}

/**
 * Applica in locale (IndexedDB) la sincronizzazione completa o solo le differenze incrementali
 * scaricate dal cloud nelle tabelle separate 'zone' e 'linee_mercato'.
 */
export async function applyCenterSyncDelta(
  delta: CloudSyncDeltaResponse
): Promise<DeliveryCenter> {
  const db = await getDb();
  const centerId = delta.center.id;
  const now = Date.now();

  if (delta.mode === 'full') {
    const [oldPdfs, oldZones, oldLm] = await Promise.all([
      db.getAllKeysFromIndex('pdfs', 'by-center', centerId),
      db.getAllKeysFromIndex('zone', 'by-center', centerId),
      db.getAllKeysFromIndex('linee_mercato', 'by-center', centerId),
    ]);
    const tx = db.transaction(['pdfs', 'zone', 'linee_mercato'], 'readwrite');
    for (const k of oldPdfs) tx.objectStore('pdfs').delete(k);
    for (const k of oldZones) tx.objectStore('zone').delete(k);
    for (const k of oldLm) tx.objectStore('linee_mercato').delete(k);
    await tx.done;
  } else {
    const zoneDeleteIds = delta.deletedZoneIds ?? delta.deletedAddressIds ?? [];
    const lmDeleteIds = delta.deletedLineaMercatoIds ?? delta.deletedAddressIds ?? [];
    if (
      delta.deletedPdfIds.length > 0 ||
      zoneDeleteIds.length > 0 ||
      lmDeleteIds.length > 0
    ) {
      const tx = db.transaction(['pdfs', 'zone', 'linee_mercato'], 'readwrite');
      const pdfStore = tx.objectStore('pdfs');
      for (const pdfId of delta.deletedPdfIds) {
        pdfStore.delete(pdfId);
      }
      const zoneStore = tx.objectStore('zone');
      for (const addrId of zoneDeleteIds) {
        zoneStore.delete(addrId);
      }
      const lmStore = tx.objectStore('linee_mercato');
      for (const addrId of lmDeleteIds) {
        lmStore.delete(addrId);
      }
      await tx.done;
    }
  }

  // Upsert PDF metadata (senza scaricare i PDF binari sui dispositivi operatori!)
  const pdfTypeById = new Map<string, PdfDocumentRecord['tipo']>();
  if (delta.upsertedPdfs.length > 0) {
    const tx = db.transaction('pdfs', 'readwrite');
    const store = tx.objectStore('pdfs');
    for (const p of delta.upsertedPdfs) {
      const normalizedPdf: PdfDocumentRecord = {
        ...p,
        tipo:
          p.tipo ??
          (/linea[\s_-]*mercato|\bLM[\s_-]*\d+/i.test(p.fileName) ? 'LINEA_MERCATO' : 'ZONA'),
      };
      pdfTypeById.set(normalizedPdf.id, normalizedPdf.tipo);
      store.put(normalizedPdf);
    }
    await tx.done;
  }

  // Separa in ZONE vs LINEE_MERCATO
  let zoneToUpsert: AddressRecord[] = [];
  let lmToUpsert: AddressRecord[] = [];

  if (delta.upsertedZone || delta.upsertedLineeMercato) {
    zoneToUpsert = (delta.upsertedZone ?? []).map((r) => ({ ...r, tipo: 'ZONA' as const }));
    lmToUpsert = (delta.upsertedLineeMercato ?? []).map((r) => {
      const lmNum = r.lineaMercato || r.zona.replace(/^LM\s*/i, '');
      return {
        ...r,
        tipo: 'LINEA_MERCATO' as const,
        lineaMercato: lmNum,
        zona: lmNum,
        subzona: '',
      };
    });
  } else {
    for (const addr of delta.upsertedAddresses) {
      const inferredTipo =
        addr.tipo ?? pdfTypeById.get(addr.pdfId) ?? (isLineaMercatoRecord(addr) ? 'LINEA_MERCATO' : 'ZONA');
      if (inferredTipo === 'LINEA_MERCATO') {
        const lmNum = addr.lineaMercato || addr.zona.replace(/^LM\s*/i, '');
        lmToUpsert.push({
          ...addr,
          tipo: 'LINEA_MERCATO',
          lineaMercato: lmNum,
          zona: lmNum,
          subzona: '',
        });
      } else {
        zoneToUpsert.push({
          ...addr,
          tipo: 'ZONA',
        });
      }
    }
  }

  const CHUNK_SIZE = 1000;
  for (let i = 0; i < zoneToUpsert.length; i += CHUNK_SIZE) {
    const chunk = zoneToUpsert.slice(i, i + CHUNK_SIZE);
    const tx = db.transaction('zone', 'readwrite');
    const store = tx.objectStore('zone');
    for (const addr of chunk) {
      store.put(addr);
    }
    await tx.done;
  }

  for (let i = 0; i < lmToUpsert.length; i += CHUNK_SIZE) {
    const chunk = lmToUpsert.slice(i, i + CHUNK_SIZE);
    const tx = db.transaction('linee_mercato', 'readwrite');
    const store = tx.objectStore('linee_mercato');
    for (const addr of chunk) {
      store.put(addr);
    }
    await tx.done;
  }

  const localCenter: DeliveryCenter = {
    ...delta.center,
    localVersion: delta.toVersion,
    syncedAt: now,
  };

  {
    const tx = db.transaction(['centers', 'syncMeta'], 'readwrite');
    await tx.objectStore('centers').put(localCenter);
    await tx.objectStore('syncMeta').put({ key: 'lastGlobalSyncAt', value: now });
    await tx.done;
  }

  return localCenter;
}

export async function getLastGlobalSyncAt(): Promise<number | null> {
  const db = await getDb();
  const row = await db.get('syncMeta', 'lastGlobalSyncAt');
  return typeof row?.value === 'number' ? row.value : null;
}

export async function getLocalStatsSummary(): Promise<{
  centersCount: number;
  pdfsCount: number;
  addressesCount: number;
  lastGlobalSyncAt: number | null;
}> {
  const db = await getDb();
  const [centersCount, pdfsCount, zoneCount, lmCount, lastGlobalSyncAt] = await Promise.all([
    db.count('centers'),
    db.count('pdfs'),
    db.count('zone'),
    db.count('linee_mercato'),
    getLastGlobalSyncAt(),
  ]);
  return { centersCount, pdfsCount, addressesCount: zoneCount + lmCount, lastGlobalSyncAt };
}

export async function enqueueSyncAck(item: Omit<SyncQueueItem, 'id' | 'createdAt'>): Promise<void> {
  const db = await getDb();
  await db.put('syncQueue', {
    ...item,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
  });
}

export async function drainSyncQueue(): Promise<SyncQueueItem[]> {
  const db = await getDb();
  const items = await db.getAll('syncQueue');
  if (items.length > 0) {
    const tx = db.transaction('syncQueue', 'readwrite');
    await tx.objectStore('syncQueue').clear();
    await tx.done;
  }
  return items;
}

export async function getSyncMetaValue<T extends string | number>(key: string): Promise<T | null> {
  const db = await getDb();
  const row = await db.get('syncMeta', key);
  return row ? (row.value as T) : null;
}

export async function setSyncMetaValue(key: string, value: string | number): Promise<void> {
  const db = await getDb();
  await db.put('syncMeta', { key, value });
}

export async function deleteSyncMetaValue(key: string): Promise<void> {
  const db = await getDb();
  await db.delete('syncMeta', key);
}

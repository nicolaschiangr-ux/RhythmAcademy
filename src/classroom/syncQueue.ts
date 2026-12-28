import type {
  ClassroomBackendErrorCode,
  IClassroomBackend,
  OfflineQueuedSubmission,
  SubmissionPayload,
  SubmissionReceipt,
} from '../contracts/classroomTypes';
import { ClassroomBackendError } from './backendClient';
import { computeIntegrityHash, constantTimeEqual } from './receiptCrypto';
import { STORAGE_KEYS, type StorageLike } from './storage';

const OFFLINE_QUEUE_KEY = STORAGE_KEYS.OFFLINE_SYNC_QUEUE;

const PERMANENT_ERROR_CODES = new Set<ClassroomBackendErrorCode>([
  'MAX_ATTEMPTS_EXCEEDED',
  'ASSIGNMENT_PAST_DUE',
  'ASSIGNMENT_CLOSED',
  'INVALID_JOIN_CODE',
  'COURSE_INACTIVE',
  'ASSIGNMENT_NOT_FOUND',
  'INVALID_PAYLOAD',
]);

const memoryQueueFallback = new Map<string, string>();

const fallbackStore: StorageLike = {
  getItem(key: string): string | null {
    return memoryQueueFallback.has(key) ? (memoryQueueFallback.get(key) ?? null) : null;
  },
  setItem(key: string, value: string): void {
    memoryQueueFallback.set(key, value);
  },
  removeItem(key: string): void {
    memoryQueueFallback.delete(key);
  },
};

function resolveStorage(custom?: StorageLike): StorageLike {
  if (custom) return custom;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Blocked or unavailable localStorage
  }
  return fallbackStore;
}

function saveQueue(items: OfflineQueuedSubmission[], storage?: StorageLike): void {
  const store = resolveStorage(storage);
  try {
    store.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Ignore quota errors
  }
}

/**
 * Loads all queued offline submissions from storage.
 */
export function loadSyncQueue(storage?: StorageLike): OfflineQueuedSubmission[] {
  const store = resolveStorage(storage);
  const raw = store.getItem(OFFLINE_QUEUE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfflineQueuedSubmission =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as OfflineQueuedSubmission).queue_id === 'string' &&
        typeof (item as OfflineQueuedSubmission).client_submission_uuid === 'string' &&
        typeof (item as OfflineQueuedSubmission).integrity_hash === 'string' &&
        Boolean((item as OfflineQueuedSubmission).payload)
    );
  } catch {
    return [];
  }
}

/**
 * Enqueues a submission with a SHA-256 integrity hash for later event-driven sync.
 * Deduplicates by client_submission_uuid.
 */
export async function enqueueOfflineSubmission(
  input: {
    payload: SubmissionPayload;
    assignmentTitle: string;
    courseName: string;
  },
  storage?: StorageLike
): Promise<OfflineQueuedSubmission> {
  const current = loadSyncQueue(storage);
  const existing = current.find(
    (item) => item.client_submission_uuid === input.payload.client_submission_uuid
  );
  if (existing) {
    return existing;
  }

  const integrityHash = await computeIntegrityHash(input.payload);
  const entry: OfflineQueuedSubmission = {
    queue_id: `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    client_submission_uuid: input.payload.client_submission_uuid,
    assignment_title: input.assignmentTitle,
    course_name: input.courseName,
    payload: input.payload,
    integrity_hash: integrityHash,
    queued_at_iso: new Date().toISOString(),
    retry_count: 0,
    status: 'pending',
    last_error: null,
  };

  saveQueue([...current, entry], storage);
  return entry;
}

/**
 * Removes an item from the offline sync queue by queue_id.
 */
export function removeQueuedSubmission(
  queueId: string,
  storage?: StorageLike
): OfflineQueuedSubmission[] {
  const current = loadSyncQueue(storage);
  const next = current.filter((item) => item.queue_id !== queueId);
  saveQueue(next, storage);
  return next;
}

/**
 * Checks whether a queued submission's payload still matches its local SHA-256 seal.
 */
export async function verifyQueuedSubmissionIntegrity(
  item: OfflineQueuedSubmission
): Promise<boolean> {
  if (!item.integrity_hash || !item.payload) {
    return false;
  }
  const expected = await computeIntegrityHash(item.payload);
  return constantTimeEqual(expected, item.integrity_hash.trim().toLowerCase());
}

export interface SyncFlushResult {
  syncedReceipts: SubmissionReceipt[];
  failedIds: string[];
  pendingCount: number;
  skippedTamperedIds: string[];
}

/**
 * Flushes all pending offline submissions against the configured backend.
 * Tampered entries are flagged and skipped; permanent backend errors become 'failed';
 * NETWORK_ERROR keeps status 'pending' and increments retry_count.
 */
export async function flushSyncQueue(
  backend: IClassroomBackend,
  storage?: StorageLike
): Promise<SyncFlushResult> {
  const queue = loadSyncQueue(storage);
  const syncedReceipts: SubmissionReceipt[] = [];
  const failedIds: string[] = [];
  const skippedTamperedIds: string[] = [];
  const remaining: OfflineQueuedSubmission[] = [];

  for (const item of queue) {
    if (item.status === 'failed') {
      remaining.push(item);
      failedIds.push(item.queue_id);
      continue;
    }

    const integrityOk = await verifyQueuedSubmissionIntegrity(item);
    if (!integrityOk) {
      skippedTamperedIds.push(item.queue_id);
      failedIds.push(item.queue_id);
      remaining.push({
        ...item,
        status: 'failed',
        last_error: 'Integridad local comprometida (sello SHA-256 inválido).',
      });
      continue;
    }

    try {
      const receipt = await backend.submitAttempt(item.payload);
      syncedReceipts.push(receipt);
    } catch (err) {
      const code =
        err instanceof ClassroomBackendError ? err.code : 'NETWORK_ERROR';
      const message =
        err instanceof Error ? err.message : 'Error desconocido de sincronización.';

      if (PERMANENT_ERROR_CODES.has(code)) {
        failedIds.push(item.queue_id);
        remaining.push({
          ...item,
          retry_count: item.retry_count + 1,
          status: 'failed',
          last_error: message,
        });
      } else {
        remaining.push({
          ...item,
          retry_count: item.retry_count + 1,
          status: 'pending',
          last_error: message,
        });
      }
    }
  }

  saveQueue(remaining, storage);
  const pendingCount = remaining.filter((item) => item.status === 'pending').length;

  return {
    syncedReceipts,
    failedIds,
    pendingCount,
    skippedTamperedIds,
  };
}

/**
 * Attaches event-driven listeners ('online' and 'visibilitychange') to trigger queue flushing.
 * Strictly zero timers / intervals.
 */
export function attachOnlineSyncListener(onOnlineFlush: () => void): () => void {
  const hasWindow = typeof window !== 'undefined';
  const hasDocument = typeof document !== 'undefined';
  if (!hasWindow && !hasDocument) {
    return () => {};
  }

  const handleOnline = () => {
    onOnlineFlush();
  };

  const handleVisibility = () => {
    if (hasDocument && document.visibilityState === 'visible') {
      onOnlineFlush();
    }
  };

  if (hasWindow) {
    window.addEventListener('online', handleOnline);
  }
  if (hasDocument) {
    document.addEventListener('visibilitychange', handleVisibility);
  }

  return () => {
    if (hasWindow) {
      window.removeEventListener('online', handleOnline);
    }
    if (hasDocument) {
      document.removeEventListener('visibilitychange', handleVisibility);
    }
  };
}

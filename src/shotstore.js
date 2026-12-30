// The pictures kept beside the notes about the shared screen (Settings: Keep screen pictures). They stay on this computer:
// never emailed, shared, backed up or posted. IndexedDB 'debrief-shots', one JPEG per note, key [meetingId, t].
const STORE = 'shots';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('debrief-shots', 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: ['meetingId', 't'] });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('aborted'));
    });
  } finally {
    db.close();
  }
}

const range = (id) => IDBKeyRange.bound([id, -Infinity], [id, Infinity]);
export const saveShot = (meetingId, t, blob) => run('readwrite', (s) => s.put({ meetingId, t, blob }));
export const getShot = async (meetingId, t) => (await run('readonly', (s) => s.get([meetingId, t])))?.blob || null;
export const deleteShots = (meetingId) => run('readwrite', (s) => s.delete(range(meetingId)));
export const deleteShot = (meetingId, t) => run('readwrite', (s) => s.delete([meetingId, t]));

// How many pictures are kept and how much room they take. -> { count, bytes }
export async function totalShots() {
  const total = { count: 0, bytes: 0 };
  await run('readonly', (s) => {
    const r = s.openCursor();
    r.onsuccess = () => {
      const c = r.result;
      if (!c) return;
      total.count++;
      total.bytes += c.value.blob?.size || 0;
      c.continue();
    };
    return r;
  });
  return total;
}

// Pictures of meetings that no longer exist (the recorder can still be writing while a meeting is discarded).
export async function purgeShots(liveIds) {
  await run('readwrite', (s) => {
    const r = s.openKeyCursor();
    r.onsuccess = () => {
      const c = r.result;
      if (!c) return;
      if (!liveIds.has(c.primaryKey[0])) s.delete(c.primaryKey);
      c.continue();
    };
    return r;
  });
}

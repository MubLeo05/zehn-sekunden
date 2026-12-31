// Clips liegen nur in diesem Browser (IndexedDB), nichts wird hochgeladen.
const open = new Promise((resolve, reject) => {
  const r = indexedDB.open('zehn-sekunden', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('clips', { keyPath: 'day' });
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

async function run(mode, action) {
  const db = await open;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('clips', mode);
    const req = action(tx.objectStore('clips'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const allClips = () => run('readonly', (s) => s.getAll());
export const putClip = (clip) => run('readwrite', (s) => s.put(clip));
export const deleteClip = (day) => run('readwrite', (s) => s.delete(day));

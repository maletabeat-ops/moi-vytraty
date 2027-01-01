// Only used when the page runs inside claude.ai: account sync and file downloads.
// On GitHub Pages this file is never loaded.

/** Connect to the person's private storage. Returns null when it is not available. */
export async function connect() {
  const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
  if (!db || !user) return null;
  const uid = await user.id();
  if (!uid) return null;
  const col = db.collection('data/users/' + uid + '/lists/exp');
  const sdoc = db.doc('data/users/' + uid + '/settings');
  const [s, snap] = await Promise.all([sdoc.get(), col.get()]);
  const docs = snap.docs || [];
  return {
    initial: {
      settings: s.exists ? s.data() : null,
      records: docs.map(d => d.data()),
      empty: !s.exists && !docs.length && !snap.metadata?.fromCache
    },
    put: x => { col.doc(x.id).set(JSON.parse(JSON.stringify(x))).catch(() => {}); },
    del: id => { col.doc(id).delete().catch(() => {}); },
    settings: S => { sdoc.set(JSON.parse(JSON.stringify(S))).catch(() => {}); },
    subscribe: cb => col.onSnapshot(q => { if (!q.metadata?.fromCache) cb(q.docs.map(d => d.data())); }, () => {})
  };
}

export async function download(filename, data) {
  const d = await window.claude.use('downloads');
  if (!d) throw new Error('downloads unavailable');
  await d.save({ filename, data });
}

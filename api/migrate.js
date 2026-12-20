'use strict';
// One-time copy of the OLD diary (Vercel Blob) into the NEW storage.
// Open /api/migrate while logged in to see what would be copied (nothing is changed).
// Open /api/migrate?run=1 to copy. Nothing in the new diary is ever overwritten.
// Delete this file from GitHub when you are done.
const L = require('./_lib');

const ENTRY = /^entries\/(\d{4})\/(quadri|olamide)\/(\d{2})\.json$/;
const REACT = /^reactions\/(\d{4})\/(quadri|olamide)\.json$/;
const MEDIA = /^media\/[a-f0-9]{24}\/(meta\.json|c\d+\.bin)$/;
const hasContent = (e) => !!e && !!(((e.text || '').trim()) || ((e.win || '').trim()) || e.mood || (e.media && e.media.length));

module.exports = async function (req, res) {
  try {
    const s = L.session(req);
    if (!s) return L.json(res, 401, { error: 'Log in to the diary first, then open this address again.' });
    const run = String((req.query && req.query.run) || '') === '1';
    const blob = require('@vercel/blob');
    const token = process.env.BLOB_READ_WRITE_TOKEN;
    if (!token) return L.json(res, 500, { error: 'The old storage connection is missing.' });

    const items = [];
    let cursor;
    do {
      const r = await blob.list({ cursor, token });
      r.blobs.forEach((b) => items.push({ path: b.pathname, size: b.size }));
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);

    const report = { mode: run ? 'COPY' : 'DRY RUN (nothing changed)', found: items.length, files: [], pagesCopied: 0, pagesAlreadyThere: 0 };
    for (const it of items) {
      const row = { path: it.path, bytes: it.size, action: 'skipped' };
      try {
        const get = async () => {
          const r = await blob.get(it.path, { access: 'private', token });
          if (!r || !r.stream) throw new Error('unreadable');
          return Buffer.from(await new Response(r.stream).arrayBuffer());
        };
        if (ENTRY.test(it.path)) {
          const old = JSON.parse((await get()).toString('utf8'));
          const cur = (await L.store.readJson(it.path)) || { days: {} };
          let add = 0, there = 0;
          Object.keys(old.days || {}).forEach((d) => {
            if (hasContent(cur.days[d])) there++;
            else { add++; if (run) cur.days[d] = old.days[d]; }
          });
          if (run && add) await L.store.writeJson(it.path, cur);
          report.pagesCopied += add; report.pagesAlreadyThere += there;
          row.action = (run ? 'copied ' : 'would copy ') + add + ' page(s), ' + there + ' already in the new diary';
        } else if (REACT.test(it.path)) {
          const old = JSON.parse((await get()).toString('utf8'));
          const cur = (await L.store.readJson(it.path)) || { r: {} };
          let add = 0;
          Object.keys(old.r || {}).forEach((k) => { if (!cur.r[k]) { add++; if (run) cur.r[k] = old.r[k]; } });
          if (run && add) await L.store.writeJson(it.path, cur);
          row.action = (run ? 'copied ' : 'would copy ') + add + ' reaction(s)';
        } else if (MEDIA.test(it.path)) {
          const have = await L.store.readBuffer(it.path);
          if (have) row.action = 'already there';
          else {
            if (run) await L.store.writeBuffer(it.path, await get(), it.path.endsWith('.json') ? 'application/json' : 'application/octet-stream');
            row.action = run ? 'copied' : 'would copy';
          }
        } else if (/^users\//.test(it.path)) row.action = 'skipped (old login; you use your new accounts)';
        else if (/^push\//.test(it.path)) row.action = 'skipped (reminder settings; turn reminders on again in Account)';
      } catch (e) { row.action = 'FAILED: ' + String(e && e.message || e).slice(0, 120); }
      report.files.push(row);
    }
    report.next = run ? 'Done. Reload the diary. When you are happy, delete api/migrate.js from GitHub.' : 'Looks right? Open the same address with ?run=1 on the end to copy.';
    return L.json(res, 200, report);
  } catch (e) {
    return L.json(res, 500, { error: 'The copy stopped: ' + String(e && e.message || e).slice(0, 200) });
  }
};

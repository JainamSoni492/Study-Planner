/* store.js - opt-in, browser-local persistence (localStorage) and email validation.
 * Exposes a global `Store`. Every storage call is wrapped: private mode / blocked storage never throws. */
(function (root) {
  'use strict';

  const KEY = 'studyplanner.v1';
  const MAX_BYTES = 100000;

  /* Conservative address check. Rejects characters that could break out of a mailto: URL (? & % # / spaces, commas). */
  const EMAIL_RE = /^[A-Za-z0-9._+'-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/;
  function cleanEmail(v) {
    if (typeof v !== 'string') return '';
    const s = v.trim();
    if (!s || s.length > 254 || s.indexOf('..') !== -1) return '';
    return EMAIL_RE.test(s) ? s : '';
  }

  function create(getStorage) {
    function ls() { try { return getStorage() || null; } catch (e) { return null; } }

    function available() {
      const s = ls(); if (!s) return false;
      try { const k = KEY + '.test'; s.setItem(k, '1'); s.removeItem(k); return true; } catch (e) { return false; }
    }
    function load() {
      const s = ls(); if (!s) return null;
      try {
        const raw = s.getItem(KEY);
        if (!raw || raw.length > MAX_BYTES) return null;
        const d = JSON.parse(raw);
        return d && typeof d === 'object' && !Array.isArray(d) ? d : null;
      } catch (e) { return null; }
    }
    function save(obj) {
      const s = ls(); if (!s) return false;
      try {
        const raw = JSON.stringify(obj);
        if (typeof raw !== 'string' || raw.length > MAX_BYTES) return false;
        s.setItem(KEY, raw); return true;
      } catch (e) { return false; }
    }
    function clear() {
      const s = ls(); if (!s) return false;
      try { s.removeItem(KEY); return true; } catch (e) { return false; }
    }
    return { available: available, load: load, save: save, clear: clear };
  }

  const api = { create: create, cleanEmail: cleanEmail, KEY: KEY };
  root.Store = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

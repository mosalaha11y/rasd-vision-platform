/*
 * Rasd Encrypted Vault & Face Recognition Matcher
 * - Uses Web Crypto API (PBKDF2-SHA256 + AES-GCM 256-bit) to encrypt face embeddings
 *   and enrolled photos locally in IndexedDB.
 * - Supports two local roles: 'admin' (full control) and 'operator' (scan & read-only).
 * - Zero plaintext face templates are persisted to disk.
 * - Recognition logs store metadata only (no camera images retained).
 */
(() => {
  'use strict';

  const DB_NAME = 'rasd_secure_db';
  const DB_VERSION = 1;
  const PBKDF2_ITERATIONS = 150000;

  const te = new TextEncoder();
  const td = new TextDecoder();

  let dbPromise = null;
  let session = {
    unlocked: false,
    role: null, // 'admin' | 'operator' | null
    dek: null, // CryptoKey (AES-GCM 256) kept ONLY in RAM
    persons: [], // Decrypted in-memory cache while unlocked
  };

  // --- Binary Helpers ---
  function bytesToB64(bytes) {
    let bin = '';
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i++) {
      bin += String.fromCharCode(arr[i]);
    }
    return btoa(bin);
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function randomBytes(len) {
    const out = new Uint8Array(len);
    crypto.getRandomValues(out);
    return out;
  }

  function uid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + bytesToB64(randomBytes(6)).replace(/[^a-z0-9]/gi, '');
  }

  // --- IndexedDB Helpers ---
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('persons')) {
          const store = db.createObjectStore('persons', { keyPath: 'id' });
          store.createIndex('externalId', 'externalId', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('logs')) {
          const logStore = db.createObjectStore('logs', { keyPath: 'id' });
          logStore.createIndex('timestamp', 'timestamp', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function idbGet(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(storeName, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).put(value);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbDelete(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).delete(key);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGetAll(storeName) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbClear(storeName) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).clear();
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  // --- Web Crypto Helpers ---
  function assertCrypto() {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('المتصفح لا يدعم Web Crypto API للتشفير (يتطلب HTTPS أو localhost).');
    }
  }

  async function deriveKek(passphrase, saltBytes) {
    assertCrypto();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      te.encode(passphrase),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function generateDek() {
    assertCrypto();
    return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  }

  async function wrapDek(dek, passphrase) {
    const rawDek = await crypto.subtle.exportKey('raw', dek);
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const kek = await deriveKek(passphrase, salt);
    const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, rawDek);
    return {
      salt: bytesToB64(salt),
      iv: bytesToB64(iv),
      wrapped: bytesToB64(new Uint8Array(wrapped)),
    };
  }

  async function unwrapDek(bundle, passphrase) {
    const salt = b64ToBytes(bundle.salt);
    const iv = b64ToBytes(bundle.iv);
    const wrapped = b64ToBytes(bundle.wrapped);
    const kek = await deriveKek(passphrase, salt);
    const rawDek = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, kek, wrapped);
    return crypto.subtle.importKey('raw', rawDek, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  }

  async function encryptJson(dek, obj) {
    const iv = randomBytes(12);
    const plain = te.encode(JSON.stringify(obj));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dek, plain);
    return {
      iv: bytesToB64(iv),
      ct: bytesToB64(new Uint8Array(ct)),
    };
  }

  async function decryptJson(dek, encrypted) {
    if (!encrypted || !encrypted.iv || !encrypted.ct) return null;
    const iv = b64ToBytes(encrypted.iv);
    const ct = b64ToBytes(encrypted.ct);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, dek, ct);
    return JSON.parse(td.decode(plain));
  }

  // --- Auth & Vault Lifecycle ---
  async function getAuthMeta() {
    return idbGet('meta', 'auth');
  }

  async function isInitialized() {
    const auth = await getAuthMeta();
    return Boolean(auth && auth.adminWrap);
  }

  async function hasOperatorAccount() {
    const auth = await getAuthMeta();
    return Boolean(auth && auth.operatorWrap);
  }

  async function initializeVault(adminPassphrase) {
    if (!adminPassphrase || adminPassphrase.length < 6) {
      throw new Error('كلمة مرور المسؤول يجب أن تكون 6 أحرف على الأقل.');
    }
    const dek = await generateDek();
    const adminWrap = await wrapDek(dek, adminPassphrase);
    const authRecord = {
      key: 'auth',
      adminWrap,
      operatorWrap: null,
      policyAcceptedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      cipher: 'AES-GCM-256 / PBKDF2-SHA256',
    };
    await idbPut('meta', authRecord);
    session = {
      unlocked: true,
      role: 'admin',
      dek,
      persons: [],
    };
    await addLog({
      eventType: 'login',
      status: null,
      note: 'تهيئة الخزنة المشفّرة وتسجيل دخول المسؤول',
      actorRole: 'admin',
    });
    return { role: 'admin' };
  }

  async function unlockVault(passphrase, role = 'admin') {
    const auth = await getAuthMeta();
    if (!auth || !auth.adminWrap) {
      throw new Error('الخزنة غير مهيأة بعد.');
    }

    const wrap = role === 'operator' ? auth.operatorWrap : auth.adminWrap;
    if (!wrap) {
      throw new Error('لا يوجد حساب مشغّل مفعّل حالياً.');
    }

    let dek;
    try {
      dek = await unwrapDek(wrap, passphrase);
    } catch {
      throw new Error('كلمة المرور غير صحيحة.');
    }

    session = {
      unlocked: true,
      role,
      dek,
      persons: [],
    };

    await loadPersonsIntoMemory();
    await addLog({
      eventType: 'login',
      status: null,
      note: role === 'admin' ? 'تسجيل دخول مسؤول' : 'تسجيل دخول مشغّل (صلاحية قراءة وفحص)',
      actorRole: role,
    });
    return { role };
  }

  function lockVault() {
    // Zero out in-memory decrypted embeddings
    for (const p of session.persons) {
      if (Array.isArray(p.embeddings)) {
        for (const emb of p.embeddings) {
          if (Array.isArray(emb)) emb.fill(0);
        }
        p.embeddings = [];
      }
      if (Array.isArray(p.photos)) {
        p.photos = [];
      }
      p.avatarDataUrl = '';
    }
    session.persons = [];
    session.dek = null;
    session.role = null;
    session.unlocked = false;
  }

  async function setOperatorPassphrase(passphrase) {
    requireAdmin();
    const auth = await getAuthMeta();
    if (!passphrase) {
      auth.operatorWrap = null;
      await idbPut('meta', auth);
      await addLog({
        eventType: 'person_edited',
        note: 'تم تعطيل حساب المشغّل',
        actorRole: 'admin',
      });
      return false;
    }
    if (passphrase.length < 6) {
      throw new Error('كلمة مرور المشغّل يجب أن تكون 6 أحرف على الأقل.');
    }
    auth.operatorWrap = await wrapDek(session.dek, passphrase);
    await idbPut('meta', auth);
    await addLog({
      eventType: 'person_edited',
      note: 'تم تفعيل/تحديث كلمة مرور المشغّل',
      actorRole: 'admin',
    });
    return true;
  }

  async function changeAdminPassphrase(currentPass, newPass) {
    requireAdmin();
    if (!newPass || newPass.length < 6) {
      throw new Error('كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.');
    }
    const auth = await getAuthMeta();
    await unwrapDek(auth.adminWrap, currentPass); // Verify current
    auth.adminWrap = await wrapDek(session.dek, newPass);
    await idbPut('meta', auth);
    await addLog({
      eventType: 'person_edited',
      note: 'تم تحديث كلمة مرور المسؤول وإعادة تغليف مفتاح التشفير',
      actorRole: 'admin',
    });
  }

  function requireUnlocked() {
    if (!session.unlocked || !session.dek) {
      throw new Error('الخزنة مقفلة. يرجى تسجيل الدخول أولاً.');
    }
  }

  function requireAdmin() {
    requireUnlocked();
    if (session.role !== 'admin') {
      throw new Error('هذا الإجراء متاح للمسؤول (Admin) فقط.');
    }
  }

  // --- Persons CRUD (with AES-GCM encrypted biometric payloads) ---
  async function loadPersonsIntoMemory() {
    requireUnlocked();
    const rows = await idbGetAll('persons');
    const decrypted = [];
    for (const row of rows) {
      let sensitive = { avatarDataUrl: '', photos: [], embeddings: [] };
      if (row.encryptedPayload) {
        try {
          const parsed = await decryptJson(session.dek, row.encryptedPayload);
          if (parsed) sensitive = parsed;
        } catch (err) {
          console.error('Failed to decrypt person payload:', row.id, err);
        }
      }
      decrypted.push({
        id: row.id,
        fullName: row.fullName,
        externalId: row.externalId,
        notes: row.notes || '',
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        consent: row.consent || { granted: false, grantedAt: null, withdrawnAt: null },
        hasTemplates: Boolean(sensitive.embeddings && sensitive.embeddings.length > 0),
        templateCount: sensitive.embeddings ? sensitive.embeddings.length : 0,
        avatarDataUrl: sensitive.avatarDataUrl || '',
        photos: sensitive.photos || [],
        embeddings: sensitive.embeddings || [],
      });
    }
    decrypted.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    session.persons = decrypted;
    return decrypted;
  }

  function getPersons() {
    return session.persons;
  }

  function getPersonById(id) {
    return session.persons.find((p) => p.id === id) || null;
  }

  async function savePerson(input) {
    requireAdmin();
    const now = new Date().toISOString();
    const isNew = !input.id;
    const id = input.id || uid();
    const consentGranted = Boolean(input.consentGranted);

    // Enforce explicit consent before persisting any face templates or biometric photos
    const embeddings = consentGranted ? (input.embeddings || []) : [];
    const photos = consentGranted ? (input.photos || []) : [];
    const avatarDataUrl = consentGranted ? (input.avatarDataUrl || '') : '';

    const encryptedPayload = await encryptJson(session.dek, {
      avatarDataUrl,
      photos,
      embeddings,
    });

    const existing = isNew ? null : getPersonById(id);
    const consent = {
      granted: consentGranted,
      grantedAt: consentGranted
        ? (existing?.consent?.granted ? existing.consent.grantedAt : now)
        : null,
      withdrawnAt: !consentGranted && existing?.consent?.granted
        ? now
        : (existing?.consent?.withdrawnAt || null),
    };

    const dbRecord = {
      id,
      fullName: input.fullName.trim(),
      externalId: input.externalId.trim(),
      notes: (input.notes || '').trim(),
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      consent,
      hasTemplates: embeddings.length > 0,
      templateCount: embeddings.length,
      encryptedPayload,
    };

    await idbPut('persons', dbRecord);

    const memRecord = {
      id: dbRecord.id,
      fullName: dbRecord.fullName,
      externalId: dbRecord.externalId,
      notes: dbRecord.notes,
      createdAt: dbRecord.createdAt,
      updatedAt: dbRecord.updatedAt,
      consent: dbRecord.consent,
      hasTemplates: dbRecord.hasTemplates,
      templateCount: dbRecord.templateCount,
      avatarDataUrl,
      photos,
      embeddings,
    };

    if (isNew) {
      session.persons.unshift(memRecord);
    } else {
      const idx = session.persons.findIndex((p) => p.id === id);
      if (idx >= 0) session.persons[idx] = memRecord;
      else session.persons.unshift(memRecord);
    }

    await addLog({
      eventType: isNew ? 'person_added' : 'person_edited',
      personId: id,
      personName: dbRecord.fullName,
      externalId: dbRecord.externalId,
      note: isNew
        ? `تسجيل ملف جديد (${embeddings.length} قوالب وجه مشفّرة${consentGranted ? ' بموافقة صريحة' : ' بدون موافقة'})`
        : `تحديث بيانات الملف (${embeddings.length} قوالب وجه)`,
      actorRole: 'admin',
    });

    return memRecord;
  }

  async function withdrawConsent(id) {
    requireAdmin();
    const person = getPersonById(id);
    if (!person) return null;

    // Zero embeddings in RAM immediately
    if (Array.isArray(person.embeddings)) {
      for (const emb of person.embeddings) {
        if (Array.isArray(emb)) emb.fill(0);
      }
    }

    const now = new Date().toISOString();
    const emptyPayload = await encryptJson(session.dek, {
      avatarDataUrl: '',
      photos: [],
      embeddings: [],
    });

    const updatedDb = {
      id: person.id,
      fullName: person.fullName,
      externalId: person.externalId,
      notes: person.notes,
      createdAt: person.createdAt,
      updatedAt: now,
      consent: {
        granted: false,
        grantedAt: person.consent?.grantedAt || null,
        withdrawnAt: now,
      },
      hasTemplates: false,
      templateCount: 0,
      encryptedPayload: emptyPayload,
    };

    await idbPut('persons', updatedDb);

    person.consent = updatedDb.consent;
    person.hasTemplates = false;
    person.templateCount = 0;
    person.avatarDataUrl = '';
    person.photos = [];
    person.embeddings = [];
    person.updatedAt = now;

    await addLog({
      eventType: 'consent_withdrawn',
      personId: person.id,
      personName: person.fullName,
      externalId: person.externalId,
      note: 'سحب الموافقة وحذف جميع قوالب وصور الوجه المشفّرة نهائياً',
      actorRole: 'admin',
    });

    return person;
  }

  async function deletePerson(id) {
    requireAdmin();
    const person = getPersonById(id);
    if (!person) return false;
    await idbDelete('persons', id);
    session.persons = session.persons.filter((p) => p.id !== id);
    await addLog({
      eventType: 'person_deleted',
      personId: id,
      personName: person.fullName,
      externalId: person.externalId,
      note: 'حذف ملف الشخص وجميع بياناته المشفّرة نهائياً',
      actorRole: 'admin',
    });
    return true;
  }

  // --- Recognition & Audit Logs (NO camera images saved) ---
  async function addLog(entry) {
    const record = {
      id: uid(),
      timestamp: new Date().toISOString(),
      eventType: entry.eventType || 'recognition',
      status: entry.status || null, // 'match' | 'needs_verification' | 'unknown' | null
      personId: entry.personId || null,
      personName: entry.personName || null,
      externalId: entry.externalId || null,
      similarity: Number.isFinite(entry.similarity) ? entry.similarity : null,
      distance: Number.isFinite(entry.distance) ? Number(entry.distance.toFixed(4)) : null,
      source: entry.source || null, // 'camera' | 'video' | 'image'
      note: entry.note || '',
      actorRole: entry.actorRole || session.role || 'system',
    };
    await idbPut('logs', record);
    return record;
  }

  async function getLogs(limit = 500) {
    const all = await idbGetAll('logs');
    all.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    return all.slice(0, limit);
  }

  async function clearLogs() {
    requireAdmin();
    await idbClear('logs');
    await addLog({
      eventType: 'person_edited',
      note: 'تم مسح سجل العمليات بواسطة المسؤول',
      actorRole: 'admin',
    });
  }

  // --- Stats / Settings ---
  async function getSettings() {
    const stored = await idbGet('meta', 'settings');
    return {
      matchThreshold: stored?.matchThreshold ?? 0.48,
      verifyThreshold: stored?.verifyThreshold ?? 0.60,
      logRecognitionEvents: stored?.logRecognitionEvents ?? true,
    };
  }

  async function saveSettings(partial) {
    const current = await getSettings();
    const next = { key: 'settings', ...current, ...partial };
    await idbPut('meta', next);
    return next;
  }

  async function getDashboardStats() {
    const logs = await getLogs(2000);
    const recLogs = logs.filter((l) => l.eventType === 'recognition');
    const consentedCount = session.persons.filter((p) => p.consent?.granted && p.hasTemplates).length;
    return {
      registeredPersons: session.persons.length,
      consentedPersons: consentedCount,
      detectedFaces: recLogs.length,
      potentialMatches: recLogs.filter((l) => l.status === 'match').length,
      needsVerification: recLogs.filter((l) => l.status === 'needs_verification').length,
      unknownPersons: recLogs.filter((l) => l.status === 'unknown').length,
    };
  }

  // --- Face Embedding Distance & Matching ---
  function euclideanDistance(a, b) {
    if (!a || !b || a.length !== b.length) return Infinity;
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      const d = a[i] - b[i];
      sum += d * d;
    }
    return Math.sqrt(sum);
  }

  // Calibrated similarity % from L2 distance on face-api 128-d descriptors
  // d=0.20 -> ~95%, d=0.35 -> ~85%, d=0.48 -> ~71%, d=0.60 -> ~53%, d=0.75 -> ~34%
  function distanceToSimilarity(distance) {
    if (!Number.isFinite(distance)) return 0;
    const score = 100 * Math.exp(-Math.pow(distance / 0.78, 2.2));
    return Math.max(0, Math.min(99, Math.round(score)));
  }

  function matchEmbedding(queryDescriptor, matchThreshold = 0.48, verifyThreshold = 0.60) {
    if (!session.unlocked || !queryDescriptor) {
      return {
        status: 'unknown',
        person: null,
        distance: Infinity,
        similarity: 0,
      };
    }

    let bestPerson = null;
    let bestDist = Infinity;

    for (const p of session.persons) {
      if (!p.consent?.granted || !Array.isArray(p.embeddings) || !p.embeddings.length) {
        continue;
      }
      for (const storedEmb of p.embeddings) {
        const d = euclideanDistance(queryDescriptor, storedEmb);
        if (d < bestDist) {
          bestDist = d;
          bestPerson = p;
        }
      }
    }

    const similarity = distanceToSimilarity(bestDist);

    if (!bestPerson || bestDist > verifyThreshold) {
      return {
        status: 'unknown',
        person: null,
        distance: bestDist,
        similarity,
      };
    }

    if (bestDist <= matchThreshold) {
      return {
        status: 'match',
        person: bestPerson,
        distance: bestDist,
        similarity,
      };
    }

    return {
      status: 'needs_verification',
      person: bestPerson,
      distance: bestDist,
      similarity,
    };
  }

  // --- Full Factory Reset (delete all local DB data) ---
  async function resetVault() {
    lockVault();
    if (dbPromise) {
      try {
        const db = await dbPromise;
        db.close();
      } catch {
        // ignore
      }
      dbPromise = null;
    }
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
      req.onblocked = () => resolve(false);
    });
  }

  window.RasdVault = {
    isInitialized,
    hasOperatorAccount,
    initializeVault,
    unlockVault,
    lockVault,
    setOperatorPassphrase,
    changeAdminPassphrase,
    isUnlocked: () => session.unlocked,
    getRole: () => session.role,
    isAdmin: () => session.unlocked && session.role === 'admin',
    getPersons,
    getPersonById,
    loadPersonsIntoMemory,
    savePerson,
    withdrawConsent,
    deletePerson,
    addLog,
    getLogs,
    clearLogs,
    getSettings,
    saveSettings,
    getDashboardStats,
    euclideanDistance,
    distanceToSimilarity,
    matchEmbedding,
    resetVault,
  };
})();

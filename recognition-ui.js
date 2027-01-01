/*
 * Rasd Person Management, Face Recognition Matching UI, Dashboard & Auth Controller
 */
(() => {
  'use strict';

  const Vault = window.RasdVault;

  const STATUS_LABELS = {
    match: 'تطابق محتمل',
    needs_verification: 'Needs Verification',
    unknown: 'Unknown Person',
  };

  const EVENT_LABELS = {
    recognition: 'عملية تعرّف',
    consent_granted: 'منح موافقة',
    consent_withdrawn: 'سحب موافقة وحذف قوالب',
    person_added: 'إضافة شخص',
    person_edited: 'تعديل ملف',
    person_deleted: 'حذف ملف',
    login: 'تسجيل دخول',
    lock: 'قفل الخزنة',
  };

  const SOURCE_LABELS = {
    camera: 'كاميرا',
    video: 'فيديو',
    image: 'صورة',
  };

  const ui = {
    // Callbacks registered by app.js
    ensureModelsForRec: null,
    showToast: (msg) => console.log(msg),
    onRecognitionChanged: null,

    // State
    recognitionEnabled: false,
    matchThreshold: 0.48,
    verifyThreshold: 0.60,
    logRecognitionEvents: true,
    peopleFilter: 'all',
    peopleSearch: '',
    logFilter: 'all',
    editingPersonId: null,
    enrollItems: [], // [{ id, dataUrl, embedding, status: 'valid'|'none'|'multi'|'error', isPrimary }]
    pendingAfterAuth: null,
    authMode: 'login', // 'setup' | 'login'
    lastLogTimeByKey: new Map(), // throttle camera log spam
  };

  const $ = (id) => document.getElementById(id);

  function formatDateTime(iso) {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(iso));
    } catch {
      return iso.slice(0, 16).replace('T', ' ');
    }
  }

  function formatDateOnly(iso) {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(new Date(iso));
    } catch {
      return iso.slice(0, 10);
    }
  }

  function getInitials(name) {
    const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2);
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function toast(msg, type = 'info') {
    if (typeof ui.showToast === 'function') ui.showToast(msg, type);
  }

  // --- Resize helper for enrolled profile photos (max 256px JPEG, encrypted in Vault) ---
  function resizeImageToDataUrl(imgEl, maxDim = 256) {
    const w = imgEl.naturalWidth || imgEl.width;
    const h = imgEl.naturalHeight || imgEl.height;
    const scale = Math.min(1, maxDim / Math.max(w, h, 1));
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    c.getContext('2d').drawImage(imgEl, 0, 0, cw, ch);
    return c.toDataURL('image/jpeg', 0.82);
  }

  function loadImgFromDataUrl(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = dataUrl;
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  // --- Update Vault Header Pill & Recognition Strip ---
  async function syncVaultUI() {
    const unlocked = Vault.isUnlocked();
    const role = Vault.getRole();
    const btn = $('btn-vault-status');
    const iconLocked = $('vault-icon-locked');
    const iconUnlocked = $('vault-icon-unlocked');
    const text = $('vault-btn-text');

    btn.classList.remove('unlocked', 'operator');
    if (unlocked) {
      iconLocked.classList.add('hidden');
      iconUnlocked.classList.remove('hidden');
      if (role === 'admin') {
        btn.classList.add('unlocked');
        text.textContent = 'مسؤول (قفل)';
      } else {
        btn.classList.add('operator');
        text.textContent = 'مشغّل (قفل)';
      }
    } else {
      iconLocked.classList.remove('hidden');
      iconUnlocked.classList.add('hidden');
      text.textContent = 'دخول';
    }

    // Recognition toggle strip in scanner sidebar
    const toggle = $('toggle-face-recognition');
    const sub = $('rec-strip-sub');
    const consentedCount = unlocked
      ? Vault.getPersons().filter((p) => p.consent?.granted && p.hasTemplates).length
      : 0;

    if (!unlocked) {
      ui.recognitionEnabled = false;
      toggle.checked = false;
      sub.textContent = 'الخزنة مقفلة — فعّل للدخول والمطابقة';
    } else if (ui.recognitionEnabled) {
      toggle.checked = true;
      sub.textContent = consentedCount
        ? `مفعّل — يقارن مع ${consentedCount} سجل جاهز (بقوالب)`
        : 'مفعّل — أضف صورة وجه لشخص في «الأشخاص» لتفعيل المطابقة';
    } else {
      toggle.checked = false;
      sub.textContent = consentedCount
        ? `${consentedCount} سجل جاهز للمطابقة`
        : 'أضف صوراً في «الأشخاص» لتفعيل المطابقة';
    }

    const hudRecPill = $('hud-rec-pill');
    if (hudRecPill) hudRecPill.classList.toggle('hidden', !(unlocked && ui.recognitionEnabled));

    // People view lock gate
    $('people-vault-gate').classList.toggle('hidden', unlocked);
    $('people-content').classList.toggle('hidden', !unlocked);
    $('btn-add-person').classList.toggle('hidden', !(unlocked && role === 'admin'));

    // Dashboard view lock gate
    $('dash-vault-gate').classList.toggle('hidden', unlocked);
    $('dash-content').classList.toggle('hidden', !unlocked);
    $('admin-only-operator-row').classList.toggle('hidden', !(unlocked && role === 'admin'));
    $('admin-only-reset-row').classList.toggle('hidden', !(unlocked && role === 'admin'));
    $('btn-dash-export-logs').classList.toggle('hidden', !unlocked);
    $('btn-dash-clear-logs').classList.toggle('hidden', !(unlocked && role === 'admin'));

    if (unlocked) {
      renderPeopleGrid();
      await renderDashboard();
    }
  }

  // --- Auth Modal ---
  async function openAuthModal(onSuccess = null) {
    ui.pendingAfterAuth = onSuccess;
    const initialized = await Vault.isInitialized();
    const hasOp = initialized ? await Vault.hasOperatorAccount() : false;

    ui.authMode = initialized ? 'login' : 'setup';
    $('auth-error').classList.add('hidden');
    $('auth-passphrase').value = '';
    $('auth-passphrase-confirm').value = '';

    if (ui.authMode === 'setup') {
      $('auth-modal-title').textContent = 'إعداد الخزنة المشفّرة (أول مرة)';
      $('auth-modal-desc').textContent =
        'أنشئ كلمة مرور للمسؤول لتشفير قوالب وصور الوجوه محلياً باستخدام AES-GCM-256 داخل متصفحك. لا تُرفع أي بيانات لأي خادم، ولا يمكن استرجاع كلمة المرور عند نسيانها.';
      $('auth-role-group').classList.add('hidden');
      $('auth-confirm-group').classList.remove('hidden');
      $('auth-policy-group').classList.remove('hidden');
      $('auth-policy-check').checked = false;
      $('btn-auth-submit').textContent = 'إنشاء الخزنة والدخول';
    } else {
      $('auth-modal-title').textContent = 'تسجيل الدخول للخزنة المشفّرة';
      $('auth-modal-desc').textContent = 'أدخل كلمة المرور لفك تشفير القوالب مؤقتاً داخل الذاكرة أثناء الجلسة.';
      $('auth-role-group').classList.toggle('hidden', !hasOp);
      $('auth-role').value = 'admin';
      $('auth-confirm-group').classList.add('hidden');
      $('auth-policy-group').classList.add('hidden');
      $('btn-auth-submit').textContent = 'دخول';
    }

    $('auth-modal').classList.remove('hidden');
    setTimeout(() => $('auth-passphrase').focus(), 50);
  }

  function closeAuthModal() {
    $('auth-modal').classList.add('hidden');
    ui.pendingAfterAuth = null;
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    const errEl = $('auth-error');
    errEl.classList.add('hidden');

    const pass = $('auth-passphrase').value;
    try {
      if (ui.authMode === 'setup') {
        const confirm = $('auth-passphrase-confirm').value;
        if (pass.length < 6) {
          throw new Error('كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
        }
        if (pass !== confirm) {
          throw new Error('كلمتا المرور غير متطابقتين.');
        }
        if (!$('auth-policy-check').checked) {
          throw new Error('يرجى الموافقة على سياسة الخصوصية والاستخدام المسؤول.');
        }
        await Vault.initializeVault(pass);
        toast('تم إنشاء الخزنة المشفّرة وتسجيل دخول المسؤول', 'success');
      } else {
        const role = $('auth-role-group').classList.contains('hidden') ? 'admin' : $('auth-role').value;
        await Vault.unlockVault(pass, role);
        toast(role === 'admin' ? 'مرحباً، تم فتح الخزنة بصلاحية المسؤول' : 'تم فتح الخزنة بصلاحية المشغّل', 'success');
      }

      const settings = await Vault.getSettings();
      ui.matchThreshold = settings.matchThreshold;
      ui.verifyThreshold = settings.verifyThreshold;
      ui.logRecognitionEvents = settings.logRecognitionEvents;

      const cb = ui.pendingAfterAuth;
      closeAuthModal();
      await syncVaultUI();
      if (typeof cb === 'function') await cb();
    } catch (err) {
      errEl.textContent = err.message || 'تعذر تسجيل الدخول.';
      errEl.classList.remove('hidden');
    }
  }

  async function handleLockVault() {
    if (!Vault.isUnlocked()) {
      openAuthModal();
      return;
    }
    await Vault.addLog({ eventType: 'lock', note: 'تم قفل الخزنة ومسح القوالب من الذاكرة' });
    Vault.lockVault();
    ui.recognitionEnabled = false;
    await syncVaultUI();
    if (typeof ui.onRecognitionChanged === 'function') ui.onRecognitionChanged(false);
    toast('تم قفل الخزنة ومسح قوالب الوجه من الذاكرة');
  }

  // --- People Management Grid ---
  function renderPeopleGrid() {
    const grid = $('persons-grid');
    if (!Vault.isUnlocked()) {
      grid.innerHTML = '';
      return;
    }

    const q = ui.peopleSearch.trim().toLowerCase();
    const persons = Vault.getPersons().filter((p) => {
      if (ui.peopleFilter === 'consented' && !(p.consent?.granted && p.hasTemplates)) return false;
      if (ui.peopleFilter === 'withdrawn' && p.consent?.granted && p.hasTemplates) return false;
      if (q) {
        const hay = `${p.fullName} ${p.externalId} ${p.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!persons.length) {
      grid.innerHTML = `
        <div class="dir-empty">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" style="opacity:0.5;">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
          </svg>
          <span>${Vault.getPersons().length ? 'لا توجد نتائج مطابقة للبحث.' : 'لا يوجد أشخاص مسجلون بعد. اضغط «إضافة شخص جديد» لتسجيل أول ملف بموافقته.'}</span>
        </div>`;
      return;
    }

    const isAdmin = Vault.isAdmin();
    const frag = document.createDocumentFragment();

    for (const p of persons) {
      const card = document.createElement('article');
      card.className = 'dir-card';

      const top = document.createElement('div');
      top.className = 'dir-card-top';

      if (p.avatarDataUrl) {
        const img = document.createElement('img');
        img.className = 'dir-avatar';
        img.src = p.avatarDataUrl;
        img.alt = p.fullName;
        top.appendChild(img);
      } else {
        const av = document.createElement('div');
        av.className = 'dir-avatar';
        av.textContent = getInitials(p.fullName);
        top.appendChild(av);
      }

      const info = document.createElement('div');
      info.className = 'dir-info';
      const nameEl = document.createElement('h3');
      nameEl.className = 'dir-name';
      nameEl.textContent = p.fullName;
      const idEl = document.createElement('span');
      idEl.className = 'dir-id mono';
      idEl.textContent = p.externalId;
      const dateEl = document.createElement('span');
      dateEl.className = 'dir-date';
      dateEl.textContent = `أُضيف: ${formatDateOnly(p.createdAt)}`;
      info.append(nameEl, idEl, dateEl);
      top.appendChild(info);
      card.appendChild(top);

      if (p.notes) {
        const notes = document.createElement('p');
        notes.className = 'dir-notes';
        notes.textContent = p.notes;
        card.appendChild(notes);
      }

      const metaRow = document.createElement('div');
      metaRow.className = 'dir-meta-row';
      const consentChip = document.createElement('span');
      if (p.consent?.granted && p.hasTemplates) {
        consentChip.className = 'badge-chip ok';
        consentChip.textContent = `موافقة نشطة · ${p.templateCount} قوالب مشفّرة`;
      } else if (p.consent?.granted && !p.hasTemplates) {
        consentChip.className = 'badge-chip ok';
        consentChip.textContent = 'موافقة مسجّلة (بدون قوالب)';
      } else if (p.consent?.withdrawnAt) {
        consentChip.className = 'badge-chip warn';
        consentChip.textContent = 'تم سحب الموافقة';
      } else {
        consentChip.className = 'badge-chip muted';
        consentChip.textContent = 'بدون قوالب وجه';
      }
      metaRow.appendChild(consentChip);
      card.appendChild(metaRow);

      const actions = document.createElement('div');
      actions.className = 'dir-actions';

      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'btn btn-sm';
      viewBtn.textContent = 'عرض الملف';
      viewBtn.addEventListener('click', () => openProfileModal(p, null));
      actions.appendChild(viewBtn);

      if (isAdmin) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn btn-sm';
        editBtn.textContent = 'تعديل';
        editBtn.addEventListener('click', () => openPersonModal(p));
        actions.appendChild(editBtn);

        if (p.consent?.granted || p.hasTemplates) {
          const withdrawBtn = document.createElement('button');
          withdrawBtn.type = 'button';
          withdrawBtn.className = 'btn btn-sm btn-danger';
          withdrawBtn.textContent = 'سحب الموافقة';
          withdrawBtn.addEventListener('click', async () => {
            if (!window.confirm(`هل تريد سحب موافقة "${p.fullName}" وحذف جميع قوالب وصور وجهه المشفّرة نهائياً؟`)) return;
            await Vault.withdrawConsent(p.id);
            toast('تم سحب الموافقة وحذف قوالب الوجه نهائياً', 'success');
            await syncVaultUI();
          });
          actions.appendChild(withdrawBtn);
        }

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-sm btn-danger';
        delBtn.textContent = 'حذف';
        delBtn.addEventListener('click', async () => {
          if (!window.confirm(`حذف ملف "${p.fullName}" وجميع بياناته نهائياً؟`)) return;
          await Vault.deletePerson(p.id);
          toast('تم حذف الملف نهائياً', 'success');
          await syncVaultUI();
        });
        actions.appendChild(delBtn);
      }

      card.appendChild(actions);
      frag.appendChild(card);
    }

    grid.innerHTML = '';
    grid.appendChild(frag);
  }

  // --- Add / Edit Person Modal ---
  function nextSuggestedExternalId() {
    const existing = Vault.getPersons().length + 1;
    return `ID-${1000 + existing}`;
  }

  function openPersonModal(person = null) {
    if (!Vault.isAdmin()) {
      toast('إضافة أو تعديل الأشخاص متاح للمسؤول (Admin) فقط.', 'error');
      return;
    }

    ui.editingPersonId = person ? person.id : null;
    ui.enrollItems = [];
    $('person-form-error').classList.add('hidden');

    if (person) {
      $('person-modal-title').textContent = 'تعديل ملف شخص';
      $('person-fullname').value = person.fullName;
      $('person-external-id').value = person.externalId;
      $('person-notes').value = person.notes || '';
      $('person-consent-check').checked = Boolean(person.consent?.granted);

      const photos = person.photos || [];
      const embs = person.embeddings || [];
      for (let i = 0; i < Math.max(photos.length, embs.length); i++) {
        ui.enrollItems.push({
          id: `existing-${i}-${Date.now()}`,
          dataUrl: photos[i] || person.avatarDataUrl || '',
          embedding: embs[i] || null,
          status: embs[i] ? 'valid' : 'none',
          isPrimary: (photos[i] && photos[i] === person.avatarDataUrl) || i === 0,
        });
      }
    } else {
      $('person-modal-title').textContent = 'إضافة شخص جديد';
      $('person-fullname').value = '';
      $('person-external-id').value = nextSuggestedExternalId();
      $('person-notes').value = '';
      $('person-consent-check').checked = false;
    }

    renderEnrollPhotos();
    $('person-modal').classList.remove('hidden');
  }

  function closePersonModal() {
    $('person-modal').classList.add('hidden');
    ui.editingPersonId = null;
    ui.enrollItems = [];
  }

  function renderEnrollPhotos() {
    const grid = $('enroll-photos-grid');
    const status = $('person-photos-status');
    const validCount = ui.enrollItems.filter((it) => it.status === 'valid' && it.embedding).length;

    if (!ui.enrollItems.length) {
      grid.innerHTML = '';
      status.textContent = 'أضف صورة واضحة واحدة أو أكثر لوجه الشخص بموافقته (صورة أمامية بإضاءة جيدة).';
      return;
    }

    status.textContent = `تم استخراج ${validCount} قالب وجه صالح للتشفير من أصل ${ui.enrollItems.length} صورة.`;
    const frag = document.createDocumentFragment();

    for (const item of ui.enrollItems) {
      const box = document.createElement('div');
      box.className = `enroll-photo-item ${item.status === 'valid' ? 'valid' : 'invalid'}`;

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'enroll-remove';
      rm.textContent = '×';
      rm.title = 'إزالة الصورة';
      rm.addEventListener('click', () => {
        ui.enrollItems = ui.enrollItems.filter((x) => x.id !== item.id);
        if (item.isPrimary && ui.enrollItems.length) {
          const firstValid = ui.enrollItems.find((x) => x.status === 'valid') || ui.enrollItems[0];
          firstValid.isPrimary = true;
        }
        renderEnrollPhotos();
      });

      const img = document.createElement('img');
      img.src = item.dataUrl;
      img.alt = '';

      const meta = document.createElement('div');
      meta.className = 'enroll-photo-meta';
      const lbl = document.createElement('span');
      if (item.status === 'valid') lbl.textContent = '✓ تم استخراج القالب';
      else if (item.status === 'multi') lbl.textContent = '⚠ أكثر من وجه';
      else lbl.textContent = '⚠ لا يوجد وجه واضح';

      const prim = document.createElement('button');
      prim.type = 'button';
      prim.className = `enroll-primary-btn${item.isPrimary ? ' is-primary' : ''}`;
      prim.textContent = item.isPrimary ? 'صورة رئيسية' : 'تعيين رئيسية';
      prim.addEventListener('click', () => {
        ui.enrollItems.forEach((x) => { x.isPrimary = x.id === item.id; });
        renderEnrollPhotos();
      });

      meta.append(lbl, prim);
      box.append(rm, img, meta);
      frag.appendChild(box);
    }

    grid.innerHTML = '';
    grid.appendChild(frag);
  }

  async function handleEnrollPhotosSelected(files) {
    if (!files || !files.length) return;
    if (!$('person-consent-check').checked) {
      $('person-form-error').textContent = 'يرجى الإقرار بموافقة الشخص الصريحة أولاً قبل استخراج قوالب الوجه.';
      $('person-form-error').classList.remove('hidden');
      return;
    }
    $('person-form-error').classList.add('hidden');
    $('person-photos-status').textContent = 'جاري تحميل نموذج Face Recognition واستخراج التمثيلات الرقمية...';

    if (typeof ui.ensureModelsForRec === 'function') {
      const ok = await ui.ensureModelsForRec();
      if (!ok) {
        $('person-form-error').textContent = 'تعذر تحميل نموذج Face Recognition المحلي.';
        $('person-form-error').classList.remove('hidden');
        return;
      }
    }

    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      try {
        const rawUrl = await readFileAsDataUrl(file);
        const img = await loadImgFromDataUrl(rawUrl);
        const thumbUrl = resizeImageToDataUrl(img, 256);

        const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.45 });
        const dets = await faceapi.detectAllFaces(img, options).withFaceLandmarks(true).withFaceDescriptors();

        let status = 'none';
        let embedding = null;
        if (dets.length === 1) {
          status = 'valid';
          embedding = Array.from(dets[0].descriptor);
        } else if (dets.length > 1) {
          status = 'multi';
        }

        const isFirst = !ui.enrollItems.some((x) => x.isPrimary);
        ui.enrollItems.push({
          id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: thumbUrl,
          embedding,
          status,
          isPrimary: isFirst && status === 'valid',
        });
      } catch (err) {
        console.error('Enroll photo failed:', err);
      }
    }

    if (!ui.enrollItems.some((x) => x.isPrimary) && ui.enrollItems.length) {
      const firstValid = ui.enrollItems.find((x) => x.status === 'valid') || ui.enrollItems[0];
      firstValid.isPrimary = true;
    }

    renderEnrollPhotos();
  }

  async function handlePersonFormSubmit(e) {
    e.preventDefault();
    const errEl = $('person-form-error');
    errEl.classList.add('hidden');

    const fullName = $('person-fullname').value.trim();
    const externalId = $('person-external-id').value.trim();
    const notes = $('person-notes').value.trim();
    const consentGranted = $('person-consent-check').checked;

    if (!fullName || !externalId) {
      errEl.textContent = 'الاسم الكامل والرقم التعريفي حقول مطلوبة.';
      errEl.classList.remove('hidden');
      return;
    }

    const validItems = ui.enrollItems.filter((it) => it.status === 'valid' && it.embedding);
    if (consentGranted && !validItems.length && ui.enrollItems.length > 0) {
      errEl.textContent = 'لم يتم استخراج أي قالب وجه صالح من الصور المضافة. أضف صورة فردية واضحة للوجه.';
      errEl.classList.remove('hidden');
      return;
    }

    const primaryItem =
      validItems.find((x) => x.isPrimary) ||
      validItems[0] ||
      ui.enrollItems.find((x) => x.isPrimary) ||
      ui.enrollItems[0] ||
      null;

    try {
      await Vault.savePerson({
        id: ui.editingPersonId,
        fullName,
        externalId,
        notes,
        consentGranted,
        avatarDataUrl: consentGranted && primaryItem ? primaryItem.dataUrl : '',
        photos: consentGranted ? validItems.map((x) => x.dataUrl) : [],
        embeddings: consentGranted ? validItems.map((x) => x.embedding) : [],
      });

      toast(
        consentGranted
          ? `تم حفظ وتشفير ملف "${fullName}" (${validItems.length} قوالب وجه)`
          : `تم حفظ بيانات "${fullName}" بدون قوالب وجه (بانتظار الموافقة)`,
        'success'
      );
      closePersonModal();
      await syncVaultUI();
    } catch (err) {
      errEl.textContent = err.message || 'تعذر حفظ الملف.';
      errEl.classList.remove('hidden');
    }
  }

  // --- Profile / Match Result Modal ---
  function openProfileModal(person, matchInfo = null) {
    const body = $('profile-modal-body');
    body.innerHTML = '';

    // Match Result Card (when opened from camera/video/image or recognition log)
    if (matchInfo) {
      const mCard = document.createElement('div');
      mCard.className = `profile-match-card ${matchInfo.status}`;
      const simText = Number.isFinite(matchInfo.similarity) ? `${matchInfo.similarity}%` : '—';
      const distText = Number.isFinite(matchInfo.distance) && matchInfo.distance < 10
        ? matchInfo.distance.toFixed(3)
        : '—';

      mCard.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <strong>نتيجة المطابقة: ${STATUS_LABELS[matchInfo.status] || matchInfo.status}</strong>
          <span class="mono" style="font-size:15px;font-weight:700;">${simText}</span>
        </div>
        <div style="font-size:12px;color:var(--text-secondary);">
          المسافة الرقمية (<span class="mono">L2</span>): <span class="mono">${distText}</span>
        </div>
      `;
      body.appendChild(mCard);

      const disc = document.createElement('div');
      disc.className = 'profile-disclaimer';
      disc.innerHTML = '<strong>تنبيه مهم:</strong> نسبة التشابه تقدير احتمالي وليست إثباتاً قاطعاً للهوية. يرجى التحقق البشري قبل اتخاذ أي إجراء.';
      body.appendChild(disc);
    }

    if (person) {
      const hero = document.createElement('div');
      hero.className = 'profile-hero';
      if (person.avatarDataUrl) {
        const img = document.createElement('img');
        img.className = 'profile-avatar';
        img.src = person.avatarDataUrl;
        img.alt = person.fullName;
        hero.appendChild(img);
      } else {
        const av = document.createElement('div');
        av.className = 'profile-avatar';
        av.textContent = getInitials(person.fullName);
        hero.appendChild(av);
      }
      const hInfo = document.createElement('div');
      hInfo.innerHTML = `
        <h4 style="margin:0;font-size:18px;">${escapeHtml(person.fullName)}</h4>
        <div class="mono" style="color:var(--text-secondary);font-size:13px;margin-top:2px;">${escapeHtml(person.externalId)}</div>
        <div style="margin-top:6px;">
          <span class="badge-chip ${person.consent?.granted ? 'ok' : (person.consent?.withdrawnAt ? 'warn' : 'muted')}">
            ${person.consent?.granted && person.hasTemplates
              ? `موافقة نشطة · ${person.templateCount} قوالب`
              : person.consent?.granted
                ? 'موافقة مسجّلة (بدون قوالب)'
                : person.consent?.withdrawnAt
                  ? 'تم سحب الموافقة وحذف القوالب'
                  : 'بدون موافقة / بدون قوالب'}
          </span>
        </div>
      `;
      hero.appendChild(hInfo);
      body.appendChild(hero);

      const fields = document.createElement('div');
      fields.className = 'profile-fields';
      fields.innerHTML = `
        <div class="pf-item"><span class="pf-label">الرقم التعريفي</span><span class="pf-val mono">${escapeHtml(person.externalId)}</span></div>
        <div class="pf-item"><span class="pf-label">تاريخ إضافة السجل</span><span class="pf-val">${formatDateOnly(person.createdAt)}</span></div>
        <div class="pf-item full"><span class="pf-label">المعلومات الوصفية</span><span class="pf-val">${escapeHtml(person.notes || 'لا توجد ملاحظات إضافية')}</span></div>
      `;
      body.appendChild(fields);

      const actions = document.createElement('div');
      actions.className = 'modal-actions';

      if (matchInfo && (matchInfo.status === 'match' || matchInfo.status === 'needs_verification')) {
        const confirmBtn = document.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'btn btn-primary btn-sm';
        confirmBtn.textContent = 'تأكيد التحقق البشري';
        confirmBtn.addEventListener('click', async () => {
          await Vault.addLog({
            eventType: 'recognition',
            status: 'match',
            personId: person.id,
            personName: person.fullName,
            externalId: person.externalId,
            similarity: matchInfo.similarity,
            distance: matchInfo.distance,
            source: matchInfo.source || 'camera',
            note: 'تم تأكيد الهوية بعد التحقق البشري',
          });
          toast('تم توثيق التحقق البشري في السجل', 'success');
          $('profile-modal').classList.add('hidden');
          await renderDashboard();
        });
        actions.appendChild(confirmBtn);

        const rejectBtn = document.createElement('button');
        rejectBtn.type = 'button';
        rejectBtn.className = 'btn btn-sm';
        rejectBtn.textContent = 'رفض المطابقة';
        rejectBtn.addEventListener('click', async () => {
          await Vault.addLog({
            eventType: 'recognition',
            status: 'unknown',
            personId: null,
            personName: null,
            externalId: null,
            similarity: matchInfo.similarity,
            distance: matchInfo.distance,
            source: matchInfo.source || 'camera',
            note: `رفض مطابقة محتملة مع ${person.fullName} بعد المراجعة`,
          });
          toast('تم تسجيل رفض المطابقة');
          $('profile-modal').classList.add('hidden');
          await renderDashboard();
        });
        actions.appendChild(rejectBtn);
      }

      if (Vault.isAdmin()) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn btn-sm';
        editBtn.textContent = 'تعديل البيانات';
        editBtn.addEventListener('click', () => {
          $('profile-modal').classList.add('hidden');
          openPersonModal(person);
        });
        actions.appendChild(editBtn);

        if (person.consent?.granted || person.hasTemplates) {
          const wBtn = document.createElement('button');
          wBtn.type = 'button';
          wBtn.className = 'btn btn-sm btn-danger';
          wBtn.textContent = 'سحب الموافقة وحذف القوالب';
          wBtn.addEventListener('click', async () => {
            if (!window.confirm(`هل تريد سحب موافقة "${person.fullName}" وحذف جميع قوالب وجهه المشفّرة؟`)) return;
            await Vault.withdrawConsent(person.id);
            toast('تم سحب الموافقة وحذف القوالب نهائياً', 'success');
            $('profile-modal').classList.add('hidden');
            await syncVaultUI();
          });
          actions.appendChild(wBtn);
        }
      }

      body.appendChild(actions);
    }

    $('profile-modal').classList.remove('hidden');
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // --- Dashboard & Logs ---
  async function renderDashboard() {
    if (!Vault.isUnlocked()) return;
    const stats = await Vault.getDashboardStats();
    $('dash-stat-registered').textContent = String(stats.registeredPersons);
    $('dash-stat-consented').textContent = `${stats.consentedPersons} جاهز بقوالب وجه`;
    $('dash-stat-detected').textContent = String(stats.detectedFaces);
    $('dash-stat-matches').textContent = String(stats.potentialMatches);
    $('dash-stat-verify').textContent = String(stats.needsVerification);
    $('dash-stat-unknown').textContent = String(stats.unknownPersons);

    $('dash-role-desc').textContent = Vault.isAdmin()
      ? 'مسؤول (Admin) — صلاحيات كاملة'
      : 'مشغّل (Operator) — صلاحية فحص وقراءة فقط';

    const hasOp = await Vault.hasOperatorAccount();
    $('dash-operator-status').textContent = hasOp ? 'مفعّل — كلمة مرور منفصلة' : 'غير مفعّل';

    // Threshold sliders
    $('dash-match-threshold').value = String(ui.matchThreshold);
    $('val-dash-match').textContent = `${ui.matchThreshold.toFixed(2)} (≈${Vault.distanceToSimilarity(ui.matchThreshold)}%)`;
    $('dash-verify-threshold').value = String(ui.verifyThreshold);
    $('val-dash-verify').textContent = `${ui.verifyThreshold.toFixed(2)} (≈${Vault.distanceToSimilarity(ui.verifyThreshold)}%)`;
    $('dash-log-enabled').checked = ui.logRecognitionEvents;

    // Logs table
    const logs = await Vault.getLogs(300);
    const filtered = logs.filter((l) => {
      if (ui.logFilter === 'all') return true;
      if (ui.logFilter === 'audit') return l.eventType !== 'recognition';
      return l.eventType === 'recognition' && l.status === ui.logFilter;
    });

    const tbody = $('logs-tbody');
    const emptyEl = $('logs-empty');
    if (!filtered.length) {
      tbody.innerHTML = '';
      emptyEl.classList.remove('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    const frag = document.createDocumentFragment();
    for (const row of filtered) {
      const tr = document.createElement('tr');
      const matchedPerson = row.personId ? Vault.getPersonById(row.personId) : null;
      if (matchedPerson) {
        tr.className = 'log-clickable';
        tr.addEventListener('click', () => {
          openProfileModal(
            matchedPerson,
            row.eventType === 'recognition'
              ? { status: row.status, similarity: row.similarity, distance: row.distance, source: row.source }
              : null
          );
        });
      }

      let badgeHtml = '';
      if (row.eventType === 'recognition') {
        const cls = row.status === 'match' ? 'ok' : row.status === 'needs_verification' ? 'warn' : 'muted';
        badgeHtml = `<span class="badge-chip ${cls}">${STATUS_LABELS[row.status] || row.status}</span>`;
      } else {
        badgeHtml = `<span class="badge-chip muted">${EVENT_LABELS[row.eventType] || row.eventType}</span>`;
      }

      const nameCol = row.personName
        ? `${escapeHtml(row.personName)} <span class="mono" style="color:var(--text-muted);font-size:11px;">(${escapeHtml(row.externalId || '')})</span>`
        : (row.eventType === 'recognition' ? 'غير معروف' : '—');

      const simCol = row.similarity !== null ? `${row.similarity}%` : '—';
      const srcCol = row.source ? (SOURCE_LABELS[row.source] || row.source) : 'النظام';

      tr.innerHTML = `
        <td class="mono">${formatDateTime(row.timestamp)}</td>
        <td>${badgeHtml}</td>
        <td>${nameCol}</td>
        <td class="mono">${simCol}</td>
        <td>${srcCol}</td>
        <td class="note-cell">${escapeHtml(row.note || '')}</td>
      `;
      frag.appendChild(tr);
    }

    tbody.innerHTML = '';
    tbody.appendChild(frag);
  }

  async function exportLogsCSV() {
    if (!Vault.isUnlocked()) return;
    const logs = await Vault.getLogs(1000);
    if (!logs.length) {
      toast('لا توجد سجلات للتصدير');
      return;
    }
    const headers = ['التاريخ والوقت', 'الحدث', 'النتيجة', 'الاسم', 'الرقم التعريفي', 'نسبة التشابه (%)', 'المسافة L2', 'المصدر', 'ملاحظة'];
    const rows = logs.map((l) => [
      `"${formatDateTime(l.timestamp)}"`,
      EVENT_LABELS[l.eventType] || l.eventType,
      l.status ? STATUS_LABELS[l.status] : '',
      `"${(l.personName || '').replace(/"/g, '""')}"`,
      `"${(l.externalId || '').replace(/"/g, '""')}"`,
      l.similarity !== null ? l.similarity : '',
      l.distance !== null ? l.distance : '',
      l.source ? SOURCE_LABELS[l.source] : 'النظام',
      `"${(l.note || '').replace(/"/g, '""')}"`,
    ].join(','));

    const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rasd-recognition-logs-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast('تم تصدير سجل العمليات بصيغة CSV', 'success');
  }

  // --- Public Matching API used by app.js ---
  function matchDescriptor(descriptor, source = 'camera', trackKey = '') {
    if (!Vault.isUnlocked() || !ui.recognitionEnabled || !descriptor) {
      return null;
    }
    const res = Vault.matchEmbedding(descriptor, ui.matchThreshold, ui.verifyThreshold);

    // Privacy-respecting throttled log (NO images saved!)
    if (ui.logRecognitionEvents) {
      const logKey = `${source}:${trackKey}:${res.status}:${res.person?.id || 'unk'}`;
      const now = Date.now();
      const cooldown = source === 'image' ? 500 : 12000;
      const last = ui.lastLogTimeByKey.get(logKey) || 0;
      if (now - last > cooldown) {
        ui.lastLogTimeByKey.set(logKey, now);
        Vault.addLog({
          eventType: 'recognition',
          status: res.status,
          personId: res.person ? res.person.id : null,
          personName: res.person ? res.person.fullName : null,
          externalId: res.person ? res.person.externalId : null,
          similarity: res.similarity,
          distance: res.distance,
          source,
          note: res.status === 'match'
            ? 'تطابق محتمل (ليس إثباتاً قاطعاً للهوية)'
            : res.status === 'needs_verification'
              ? 'نتيجة غير مؤكدة — يحتاج تحقق بشري'
              : 'لم يتم العثور على تطابق موثوق',
        }).catch(() => {});
      }
    }

    return res;
  }

  function clearLogThrottle() {
    ui.lastLogTimeByKey.clear();
  }

  // --- Bind Events ---
  function bindEvents() {
    // Header Vault button
    $('btn-vault-status').addEventListener('click', () => {
      if (Vault.isUnlocked()) handleLockVault();
      else openAuthModal();
    });

    $('btn-people-unlock').addEventListener('click', () => openAuthModal());
    $('btn-dash-unlock').addEventListener('click', () => openAuthModal());
    $('btn-dash-lock').addEventListener('click', handleLockVault);

    // Auth Modal
    $('auth-form').addEventListener('submit', handleAuthSubmit);
    $('btn-close-auth').addEventListener('click', closeAuthModal);
    $('btn-auth-cancel').addEventListener('click', closeAuthModal);

    // Face Recognition toggle in Scanner Inspector
    $('toggle-face-recognition').addEventListener('change', async (e) => {
      const wantOn = e.target.checked;
      if (!wantOn) {
        ui.recognitionEnabled = false;
        await syncVaultUI();
        if (typeof ui.onRecognitionChanged === 'function') ui.onRecognitionChanged(false);
        return;
      }
      if (!Vault.isUnlocked()) {
        e.target.checked = false;
        openAuthModal(async () => {
          ui.recognitionEnabled = true;
          if (typeof ui.ensureModelsForRec === 'function') await ui.ensureModelsForRec();
          await syncVaultUI();
          if (typeof ui.onRecognitionChanged === 'function') ui.onRecognitionChanged(true);
          toast('تم تفعيل التعرف على الوجوه المسجّلة', 'success');
        });
        return;
      }
      ui.recognitionEnabled = true;
      if (typeof ui.ensureModelsForRec === 'function') await ui.ensureModelsForRec();
      await syncVaultUI();
      if (typeof ui.onRecognitionChanged === 'function') ui.onRecognitionChanged(true);
      toast('تم تفعيل التعرف على الوجوه المسجّلة', 'success');
    });

    // People Management
    $('btn-add-person').addEventListener('click', () => openPersonModal(null));
    $('person-form').addEventListener('submit', handlePersonFormSubmit);
    $('btn-close-person-modal').addEventListener('click', closePersonModal);
    $('btn-cancel-person').addEventListener('click', closePersonModal);
    $('btn-upload-person-photos').addEventListener('click', () => $('person-photos-input').click());
    $('person-photos-input').addEventListener('change', (e) => {
      handleEnrollPhotosSelected(e.target.files);
      e.target.value = '';
    });

    $('people-search').addEventListener('input', (e) => {
      ui.peopleSearch = e.target.value;
      renderPeopleGrid();
    });

    document.querySelectorAll('#people-consent-filters .filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        ui.peopleFilter = chip.dataset.pfilter;
        document.querySelectorAll('#people-consent-filters .filter-chip').forEach((c) => c.classList.toggle('active', c === chip));
        renderPeopleGrid();
      });
    });

    // Profile Modal
    $('btn-close-profile-modal').addEventListener('click', () => $('profile-modal').classList.add('hidden'));

    // Security Modal (Admin)
    $('btn-manage-security').addEventListener('click', () => $('security-modal').classList.remove('hidden'));
    $('btn-close-security-modal').addEventListener('click', () => $('security-modal').classList.add('hidden'));

    $('operator-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const pass = $('op-passphrase').value;
        const enabled = await Vault.setOperatorPassphrase(pass);
        $('op-passphrase').value = '';
        toast(enabled ? 'تم حفظ كلمة مرور المشغّل' : 'تم تعطيل حساب المشغّل', 'success');
        await renderDashboard();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btn-disable-operator').addEventListener('click', async () => {
      try {
        await Vault.setOperatorPassphrase('');
        toast('تم تعطيل حساب المشغّل');
        await renderDashboard();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('admin-pass-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const cur = $('admin-current-pass').value;
        const next = $('admin-new-pass').value;
        await Vault.changeAdminPassphrase(cur, next);
        $('admin-current-pass').value = '';
        $('admin-new-pass').value = '';
        toast('تم تحديث كلمة مرور المسؤول بنجاح', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Dashboard controls
    $('dash-match-threshold').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      ui.matchThreshold = Math.min(v, ui.verifyThreshold - 0.02);
      $('val-dash-match').textContent = `${ui.matchThreshold.toFixed(2)} (≈${Vault.distanceToSimilarity(ui.matchThreshold)}%)`;
    });
    $('dash-match-threshold').addEventListener('change', () => {
      Vault.saveSettings({ matchThreshold: ui.matchThreshold });
    });

    $('dash-verify-threshold').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      ui.verifyThreshold = Math.max(v, ui.matchThreshold + 0.02);
      $('val-dash-verify').textContent = `${ui.verifyThreshold.toFixed(2)} (≈${Vault.distanceToSimilarity(ui.verifyThreshold)}%)`;
    });
    $('dash-verify-threshold').addEventListener('change', () => {
      Vault.saveSettings({ verifyThreshold: ui.verifyThreshold });
    });

    $('dash-log-enabled').addEventListener('change', (e) => {
      ui.logRecognitionEvents = e.target.checked;
      Vault.saveSettings({ logRecognitionEvents: ui.logRecognitionEvents });
    });

    document.querySelectorAll('#log-filters .filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        ui.logFilter = chip.dataset.lfilter;
        document.querySelectorAll('#log-filters .filter-chip').forEach((c) => c.classList.toggle('active', c === chip));
        renderDashboard();
      });
    });

    $('btn-dash-export-logs').addEventListener('click', exportLogsCSV);
    $('btn-dash-clear-logs').addEventListener('click', async () => {
      if (!window.confirm('مسح جميع سجلات عمليات التعرف؟')) return;
      try {
        await Vault.clearLogs();
        toast('تم مسح سجل العمليات');
        await renderDashboard();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btn-reset-vault').addEventListener('click', async () => {
      if (!window.confirm('تحذير: سيؤدي هذا إلى حذف جميع الأشخاص وقوالب الوجه والسجلات وكلمة مرور المسؤول نهائياً. هل أنت متأكد؟')) return;
      await Vault.resetVault();
      ui.recognitionEnabled = false;
      toast('تمت إعادة ضبط الخزنة بالكامل');
      await syncVaultUI();
      if (typeof ui.onRecognitionChanged === 'function') ui.onRecognitionChanged(false);
    });

    // Close modals on Escape / backdrop click
    ['auth-modal', 'person-modal', 'profile-modal', 'security-modal'].forEach((id) => {
      const m = $(id);
      m.addEventListener('click', (e) => {
        if (e.target === m) m.classList.add('hidden');
      });
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        ['auth-modal', 'person-modal', 'profile-modal', 'security-modal'].forEach((id) => {
          $(id).classList.add('hidden');
        });
      }
    });
  }

  function init(callbacks = {}) {
    ui.ensureModelsForRec = callbacks.ensureModelsForRec || null;
    ui.showToast = callbacks.showToast || ui.showToast;
    ui.onRecognitionChanged = callbacks.onRecognitionChanged || null;
    bindEvents();
    syncVaultUI();
  }

  window.RasdRecUI = {
    init,
    isRecognitionActive: () => Vault.isUnlocked() && ui.recognitionEnabled,
    matchDescriptor,
    clearLogThrottle,
    openProfileModal,
    openAuthModal,
    syncVaultUI,
    renderDashboard,
    STATUS_LABELS,
  };
})();

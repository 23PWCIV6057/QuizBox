'use strict';

(() => {
  const els = {
    alert: document.getElementById('adminAlert'),
    modeBadge: document.getElementById('adminModeBadge'),
    navDashboardBtn: document.getElementById('navDashboardBtn'),
    logoutBtn: document.getElementById('logoutBtn'),
    viewSetupPin: document.getElementById('viewSetupPin'),
    viewLogin: document.getElementById('viewLogin'),
    viewDashboard: document.getElementById('viewDashboard'),
    viewEditor: document.getElementById('viewEditor'),
    viewSession: document.getElementById('viewSession'),
    setupPinForm: document.getElementById('setupPinForm'),
    setupTeacherNameInput: document.getElementById('setupTeacherNameInput'),
    setupPinInput: document.getElementById('setupPinInput'),
    setupPinConfirm: document.getElementById('setupPinConfirm'),
    loginForm: document.getElementById('loginForm'),
    loginPinInput: document.getElementById('loginPinInput'),
    judgeDemoCard: document.getElementById('judgeDemoCard'),
    judgeDemoBtn: document.getElementById('judgeDemoBtn'),
    setupJudgeDemoCard: document.getElementById('setupJudgeDemoCard'),
    setupJudgeDemoBtn: document.getElementById('setupJudgeDemoBtn'),
    teacherWelcomeWrap: document.getElementById('teacherWelcomeWrap'),
    teacherNameDisplay: document.getElementById('teacherNameDisplay'),
    editTeacherNameBtn: document.getElementById('editTeacherNameBtn'),
    teacherNameForm: document.getElementById('teacherNameForm'),
    teacherNameInput: document.getElementById('teacherNameInput'),
    cancelTeacherNameBtn: document.getElementById('cancelTeacherNameBtn'),
    loadSampleBtn: document.getElementById('loadSampleBtn'),
    newQuizBtn: document.getElementById('newQuizBtn'),
    draftBanner: document.getElementById('draftBanner'),
    draftBannerText: document.getElementById('draftBannerText'),
    resumeDraftBtn: document.getElementById('resumeDraftBtn'),
    discardDraftBannerBtn: document.getElementById('discardDraftBannerBtn'),
    quizList: document.getElementById('quizList'),
    sessionList: document.getElementById('sessionList'),
    editorHeading: document.getElementById('editorHeading'),
    draftStatusBadge: document.getElementById('draftStatusBadge'),
    discardDraftBtn: document.getElementById('discardDraftBtn'),
    cancelEditBtn: document.getElementById('cancelEditBtn'),
    quizForm: document.getElementById('quizForm'),
    quizTitleInput: document.getElementById('quizTitleInput'),
    quizClassInput: document.getElementById('quizClassInput'),
    quizScheduleInput: document.getElementById('quizScheduleInput'),
    addMcqBtn: document.getElementById('addMcqBtn'),
    addShortBtn: document.getElementById('addShortBtn'),
    questionsContainer: document.getElementById('questionsContainer'),
    sessStatusBadge: document.getElementById('sessStatusBadge'),
    sessCodeBadge: document.getElementById('sessCodeBadge'),
    sessTitle: document.getElementById('sessTitle'),
    sessMeta: document.getElementById('sessMeta'),
    startQuizBtn: document.getElementById('startQuizBtn'),
    endQuizBtn: document.getElementById('endQuizBtn'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    qrLobbySection: document.getElementById('qrLobbySection'),
    wifiQrFrame: document.getElementById('wifiQrFrame'),
    wifiQrForm: document.getElementById('wifiQrForm'),
    wifiSsidInput: document.getElementById('wifiSsidInput'),
    wifiPassInput: document.getElementById('wifiPassInput'),
    joinQrFrame: document.getElementById('joinQrFrame'),
    manualJoinUrl: document.getElementById('manualJoinUrl'),
    ipPickerWrap: document.getElementById('ipPickerWrap'),
    ipPicker: document.getElementById('ipPicker'),
    adminLeaderboardCard: document.getElementById('adminLeaderboardCard'),
    adminLeaderboardList: document.getElementById('adminLeaderboardList'),
    rosterHeading: document.getElementById('rosterHeading'),
    rosterSubtext: document.getElementById('rosterSubtext'),
    rosterTbody: document.getElementById('rosterTbody'),
    shortReviewCard: document.getElementById('shortReviewCard'),
    shortReviewList: document.getElementById('shortReviewList')
  };

  const DRAFT_STORAGE_KEY = 'quizbox_quiz_draft_v1';
  const TEACHER_NAME_KEY = 'quizbox_teacher_name_v1';

  let serverMeta = { mode: 'local', storage: 'local-disk', lanIps: [], port: '8080', teacherName: '' };

  function loadLocalTeacherName() {
    try {
      return localStorage.getItem(TEACHER_NAME_KEY) || '';
    } catch {
      return '';
    }
  }

  function saveLocalTeacherName(name) {
    try {
      if (name) localStorage.setItem(TEACHER_NAME_KEY, name);
    } catch {}
  }

  function renderTeacherName(name) {
    const clean = (name || loadLocalTeacherName() || '').trim();
    serverMeta.teacherName = clean;
    if (clean) {
      saveLocalTeacherName(clean);
      els.teacherNameDisplay.textContent = clean;
      els.editTeacherNameBtn.textContent = 'Edit Name';
      els.teacherWelcomeWrap.classList.remove('hidden');
      els.teacherNameForm.classList.add('hidden');
    } else {
      // Prompt existing teachers cleanly on first dashboard visit
      els.teacherNameDisplay.textContent = 'Not set yet';
      els.teacherNameInput.value = '';
      els.teacherWelcomeWrap.classList.add('hidden');
      els.teacherNameForm.classList.remove('hidden');
    }
  }
  let editingQuizId = null;
  let draftQuestions = [];
  let activeSessionId = null;
  let activeJoinCode = null;
  let sessionPollTimer = null;

  function loadLocalDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function clearLocalDraft() {
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {}
    refreshDraftBanner();
  }

  function updateDraftBadge(customText = null) {
    if (!els.draftStatusBadge) return;
    if (!navigator.onLine) {
      els.draftStatusBadge.className = 'badge badge-warning';
      els.draftStatusBadge.textContent = 'Offline — saved on this device';
      return;
    }
    els.draftStatusBadge.className = 'badge badge-accent';
    if (customText) {
      els.draftStatusBadge.textContent = customText;
    } else {
      const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      els.draftStatusBadge.textContent = `Draft auto-saved (${t})`;
    }
  }

  function persistLocalDraft() {
    const draft = {
      editingQuizId,
      title: els.quizTitleInput.value,
      className: els.quizClassInput.value,
      scheduledAt: els.quizScheduleInput.value,
      questions: draftQuestions,
      savedAt: Date.now()
    };
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
    } catch {}
    updateDraftBadge();
  }

  function refreshDraftBanner() {
    const draft = loadLocalDraft();
    if (!draft || !els.draftBanner) {
      if (els.draftBanner) els.draftBanner.classList.add('hidden');
      return;
    }
    const qCount = Array.isArray(draft.questions) ? draft.questions.length : 0;
    const label = draft.title && draft.title.trim() ? `"${draft.title.trim()}"` : 'Untitled Quiz';
    els.draftBannerText.textContent = `Unsaved draft recovered on this device: ${label} (${qCount} question${qCount === 1 ? '' : 's'}).`;
    els.draftBanner.classList.remove('hidden');
  }

  window.addEventListener('offline', () => updateDraftBadge());
  window.addEventListener('online', () => updateDraftBadge('Back online — draft safe'));

  function showAlert(msg, type = 'error') {
    if (!msg) {
      els.alert.classList.add('hidden');
      els.alert.textContent = '';
      return;
    }
    els.alert.className = `alert alert-${type}`;
    els.alert.textContent = msg;
    els.alert.classList.remove('hidden');
  }

  function showOnly(viewEl) {
    for (const v of [els.viewSetupPin, els.viewLogin, els.viewDashboard, els.viewEditor, els.viewSession]) {
      v.classList.toggle('hidden', v !== viewEl);
    }
    const loggedIn = [els.viewDashboard, els.viewEditor, els.viewSession].includes(viewEl);
    els.logoutBtn.classList.toggle('hidden', !loggedIn);
    els.navDashboardBtn.classList.toggle('hidden', !(viewEl === els.viewEditor || viewEl === els.viewSession));
  }

  function stopSessionPolling() {
    if (sessionPollTimer) {
      clearInterval(sessionPollTimer);
      sessionPollTimer = null;
    }
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      ...options,
      headers: Object.assign({ 'Content-Type': 'application/json' }, options.headers || {})
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  // ---- Auth ----
  async function checkAuth() {
    const { data } = await api('/api/admin/auth');
    serverMeta = {
      mode: data.mode || 'local',
      storage: data.storage || 'local-disk',
      lanIps: data.lanIps || [],
      port: data.port || '8080'
    };
    if (serverMeta.mode === 'local') {
      els.modeBadge.textContent = 'Local Offline Disk';
    } else if (serverMeta.storage === 'supabase') {
      els.modeBadge.textContent = 'Cloud Postgres Sync';
    } else {
      els.modeBadge.textContent = 'Cloud Demo Mode';
    }

    if (els.judgeDemoCard) {
      els.judgeDemoCard.classList.toggle('hidden', !data.demoAccessEnabled);
    }
    if (els.setupJudgeDemoCard) {
      els.setupJudgeDemoCard.classList.toggle('hidden', !data.demoAccessEnabled);
    }

    if (!data.pinConfigured) {
      showOnly(els.viewSetupPin);
      return;
    }
    if (!data.authenticated) {
      showOnly(els.viewLogin);
      return;
    }
    await openDashboard();
  }

  els.setupPinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('');
    const teacherName = els.setupTeacherNameInput.value.trim();
    const pin = els.setupPinInput.value.trim();
    const confirm = els.setupPinConfirm.value.trim();
    if (teacherName.length < 2) {
      showAlert('Please enter your name.');
      return;
    }
    if (pin !== confirm) {
      showAlert('PINs do not match.');
      return;
    }
    const { ok, data } = await api('/api/admin/setup-pin', {
      method: 'POST',
      body: JSON.stringify({ pin, teacherName })
    });
    if (!ok) return showAlert(data.error || 'Could not save PIN.');
    saveLocalTeacherName(teacherName);
    els.setupTeacherNameInput.value = '';
    els.setupPinInput.value = '';
    els.setupPinConfirm.value = '';
    showAlert(`Welcome, ${teacherName}! Admin PIN saved securely (PBKDF2-SHA256 hash).`, 'success');
    await openDashboard();
  });

  els.editTeacherNameBtn.addEventListener('click', () => {
    els.teacherNameInput.value = serverMeta.teacherName || loadLocalTeacherName();
    els.teacherWelcomeWrap.classList.add('hidden');
    els.teacherNameForm.classList.remove('hidden');
    els.teacherNameInput.focus();
  });

  els.cancelTeacherNameBtn.addEventListener('click', () => {
    els.teacherNameForm.classList.add('hidden');
    els.teacherWelcomeWrap.classList.remove('hidden');
  });

  els.teacherNameForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('');
    const name = els.teacherNameInput.value.trim();
    if (name.length < 2) return showAlert('Please enter your name (at least 2 characters).');
    saveLocalTeacherName(name);
    try {
      const { ok, data } = await api('/api/admin/profile', {
        method: 'POST',
        body: JSON.stringify({ teacherName: name })
      });
      if (!ok) return showAlert(data.error || 'Saved locally, but could not sync to server.');
      renderTeacherName(data.teacherName || name);
      showAlert(`Saved instructor name: ${data.teacherName || name}`, 'success');
    } catch {
      renderTeacherName(name);
      showAlert('Offline — instructor name saved on this device.', 'info');
    }
  });

  async function unlockJudgeDemo() {
    showAlert('');
    const { ok, data } = await api('/api/admin/demo-access', { method: 'POST' });
    if (!ok) return showAlert(data.error || 'Demo access unavailable.');
    showAlert('Judge Demo Access unlocked (Cloud Preview Mode). Feel free to create or host a quiz!', 'success');
    await openDashboard();
  }

  if (els.judgeDemoBtn) {
    els.judgeDemoBtn.addEventListener('click', unlockJudgeDemo);
  }
  if (els.setupJudgeDemoBtn) {
    els.setupJudgeDemoBtn.addEventListener('click', unlockJudgeDemo);
  }

  els.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('');
    const pin = els.loginPinInput.value;
    const { ok, data } = await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ pin })
    });
    if (!ok) return showAlert(data.error || 'Login failed.');
    els.loginPinInput.value = '';
    await openDashboard();
  });

  els.logoutBtn.addEventListener('click', async () => {
    stopSessionPolling();
    await api('/api/admin/logout', { method: 'POST' });
    showAlert('Admin portal locked.', 'info');
    showOnly(els.viewLogin);
  });

  els.navDashboardBtn.addEventListener('click', () => {
    stopSessionPolling();
    showAlert('');
    openDashboard();
  });

  // ---- Dashboard ----
  async function openDashboard() {
    stopSessionPolling();
    activeSessionId = null;
    const { ok, status, data } = await api('/api/admin/quizzes');
    if (status === 401) return showOnly(els.viewLogin);
    if (!ok) return showAlert(data.error || 'Failed to load quizzes.');

    renderTeacherName(data.teacherName || '');
    renderQuizList(data.quizzes || []);
    renderSessionList(data.sessions || []);
    refreshDraftBanner();
    showOnly(els.viewDashboard);
  }

  function renderQuizList(quizzes) {
    els.quizList.innerHTML = '';
    if (quizzes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'card-muted';
      empty.style.gridColumn = '1 / -1';
      empty.textContent = 'No quizzes yet. Click "+ New Quiz" or "Load Sample Quiz" to get started.';
      els.quizList.appendChild(empty);
      return;
    }
    quizzes.forEach((quiz) => {
      const card = document.createElement('article');
      card.className = 'card stack';

      const head = document.createElement('div');
      head.className = 'row-between';
      const title = document.createElement('h3');
      title.textContent = quiz.title;
      const cls = document.createElement('span');
      cls.className = 'badge badge-primary';
      cls.textContent = quiz.className;
      head.appendChild(title);
      head.appendChild(cls);

      const meta = document.createElement('div');
      meta.className = 'small muted';
      const sched = quiz.scheduledAt ? ` • Scheduled: ${quiz.scheduledAt.replace('T', ' ')}` : '';
      const totalSec = quiz.questions.reduce((acc, q) => acc + (q.timeLimitSec || 30), 0);
      meta.textContent = `${quiz.questions.length} questions • ~${Math.ceil(totalSec / 60)} min${sched}`;

      const actions = document.createElement('div');
      actions.className = 'row';

      const hostBtn = document.createElement('button');
      hostBtn.type = 'button';
      hostBtn.className = 'btn btn-accent btn-sm';
      hostBtn.textContent = 'Host Quiz';
      hostBtn.addEventListener('click', () => handleHostQuiz(quiz.id));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-outline btn-sm';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => openEditor(quiz));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-outline btn-sm';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => handleDeleteQuiz(quiz.id, quiz.title));

      actions.appendChild(hostBtn);
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);

      card.appendChild(head);
      card.appendChild(meta);
      card.appendChild(actions);
      els.quizList.appendChild(card);
    });
  }

  function renderSessionList(sessions) {
    els.sessionList.innerHTML = '';
    if (sessions.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted small';
      p.style.margin = '0';
      p.textContent = 'No hosted sessions yet. Click "Host Quiz" on any quiz above.';
      els.sessionList.appendChild(p);
      return;
    }
    sessions.slice(0, 12).forEach((s) => {
      const row = document.createElement('div');
      row.className = 'row-between card-muted';
      row.style.padding = '12px 14px';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.style.fontWeight = '700';
      title.textContent = `${s.quizTitle} (${s.className})`;
      const sub = document.createElement('div');
      sub.className = 'small muted mono';
      sub.textContent = `Code: ${s.joinCode} • ${s.studentCount} students • ${s.status.toUpperCase()}`;
      info.appendChild(title);
      info.appendChild(sub);

      const btns = document.createElement('div');
      btns.className = 'row';
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn-outline btn-sm';
      openBtn.textContent = s.status === 'finished' ? 'View Results' : 'Open Live Room';
      openBtn.addEventListener('click', () => openSessionView(s.id));

      const csvLink = document.createElement('a');
      csvLink.className = 'btn btn-outline btn-sm';
      csvLink.href = `/api/admin/sessions/${encodeURIComponent(s.id)}/export.csv`;
      csvLink.textContent = 'CSV';

      btns.appendChild(openBtn);
      btns.appendChild(csvLink);
      row.appendChild(info);
      row.appendChild(btns);
      els.sessionList.appendChild(row);
    });
  }

  async function handleDeleteQuiz(id, title) {
    if (!window.confirm(`Delete "${title}"?`)) return;
    const { ok, data } = await api(`/api/admin/quizzes/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!ok) return showAlert(data.error || 'Delete failed.');
    showAlert('Quiz deleted.', 'info');
    await openDashboard();
  }

  els.loadSampleBtn.addEventListener('click', async () => {
    showAlert('');
    const sample = {
      title: 'CS-201 Computer Networks Quick Quiz',
      className: 'BSCS-5A',
      scheduledAt: new Date(Date.now() + 15 * 60000).toISOString().slice(0, 16),
      questions: [
        {
          type: 'mcq',
          prompt: 'Which layer of the OSI model handles IP addressing and packet routing?',
          timeLimitSec: 20,
          options: ['Network Layer', 'Data Link Layer', 'Transport Layer', 'Session Layer'],
          correctIndex: 0
        },
        {
          type: 'mcq',
          prompt: 'Which protocol is connectionless and does not guarantee packet delivery?',
          timeLimitSec: 25,
          options: ['TCP', 'UDP', 'HTTP/2', 'SSH'],
          correctIndex: 1
        },
        {
          type: 'short',
          prompt: 'What does DNS stand for? (Short answer)',
          timeLimitSec: 35,
          acceptedKeywords: ['domain name system']
        },
        {
          type: 'mcq',
          prompt: 'What is the default port number for HTTP?',
          timeLimitSec: 15,
          options: ['22', '53', '80', '443'],
          correctIndex: 2
        }
      ]
    };
    const { ok, data } = await api('/api/admin/quizzes', {
      method: 'POST',
      body: JSON.stringify(sample)
    });
    if (!ok) return showAlert(data.error || 'Could not create sample quiz.');
    showAlert('Sample quiz created! Click "Host Quiz" to launch it.', 'success');
    await openDashboard();
  });

  // ---- Quiz Editor (with automatic localStorage persistence on every edit) ----
  els.newQuizBtn.addEventListener('click', () => openEditor(null));
  els.resumeDraftBtn.addEventListener('click', () => {
    const draft = loadLocalDraft();
    if (!draft) return;
    openEditor(
      {
        id: draft.editingQuizId || null,
        title: draft.title || '',
        className: draft.className || '',
        scheduledAt: draft.scheduledAt || '',
        questions: Array.isArray(draft.questions) && draft.questions.length > 0 ? draft.questions : []
      },
      true
    );
  });
  els.discardDraftBannerBtn.addEventListener('click', () => {
    clearLocalDraft();
    showAlert('Unsaved draft discarded.', 'info');
  });
  els.discardDraftBtn.addEventListener('click', () => {
    if (!window.confirm('Discard unsaved local draft changes?')) return;
    clearLocalDraft();
    showAlert('Draft discarded.', 'info');
    openDashboard();
  });
  els.cancelEditBtn.addEventListener('click', () => {
    showAlert('');
    openDashboard();
  });

  els.quizTitleInput.addEventListener('input', persistLocalDraft);
  els.quizClassInput.addEventListener('input', persistLocalDraft);
  els.quizScheduleInput.addEventListener('input', persistLocalDraft);

  function openEditor(quiz, isRecoveredDraft = false) {
    showAlert('');
    editingQuizId = quiz && quiz.id ? quiz.id : null;
    els.editorHeading.textContent = editingQuizId ? 'Edit Quiz' : 'Create New Quiz';
    els.quizTitleInput.value = quiz ? quiz.title || '' : '';
    els.quizClassInput.value = quiz ? quiz.className || '' : '';
    els.quizScheduleInput.value = quiz ? quiz.scheduledAt || '' : '';
    draftQuestions =
      quiz && Array.isArray(quiz.questions) && quiz.questions.length > 0
        ? JSON.parse(JSON.stringify(quiz.questions))
        : [
            {
              type: 'mcq',
              prompt: '',
              timeLimitSec: 25,
              options: ['', '', '', ''],
              correctIndex: 0
            }
          ];
    renderDraftQuestions();
    showOnly(els.viewEditor);
    if (isRecoveredDraft) {
      updateDraftBadge('Recovered local draft');
    } else {
      persistLocalDraft();
    }
  }

  els.addMcqBtn.addEventListener('click', () => {
    draftQuestions.push({
      type: 'mcq',
      prompt: '',
      timeLimitSec: 25,
      options: ['', '', '', ''],
      correctIndex: 0
    });
    renderDraftQuestions();
    persistLocalDraft();
  });

  els.addShortBtn.addEventListener('click', () => {
    draftQuestions.push({
      type: 'short',
      prompt: '',
      timeLimitSec: 40,
      acceptedKeywords: []
    });
    renderDraftQuestions();
    persistLocalDraft();
  });

  function renderDraftQuestions() {
    els.questionsContainer.innerHTML = '';
    draftQuestions.forEach((q, idx) => {
      const box = document.createElement('div');
      box.className = 'q-editor-card stack';

      const top = document.createElement('div');
      top.className = 'row-between';

      const badge = document.createElement('span');
      badge.className = q.type === 'mcq' ? 'badge badge-primary' : 'badge badge-accent';
      badge.textContent = `Q${idx + 1} • ${q.type === 'mcq' ? 'Multiple Choice' : 'Short Answer'}`;

      const rightControls = document.createElement('div');
      rightControls.className = 'row';

      const timeLabel = document.createElement('label');
      timeLabel.className = 'small';
      timeLabel.textContent = 'Time (sec):';

      const timeInput = document.createElement('input');
      timeInput.type = 'number';
      timeInput.min = '5';
      timeInput.max = '600';
      timeInput.value = q.timeLimitSec || 30;
      timeInput.style.width = '88px';
      timeInput.style.minHeight = '36px';
      timeInput.addEventListener('input', () => {
        q.timeLimitSec = Number(timeInput.value) || 30;
        persistLocalDraft();
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn-outline btn-sm';
      removeBtn.textContent = 'Remove';
      removeBtn.disabled = draftQuestions.length <= 1;
      removeBtn.addEventListener('click', () => {
        draftQuestions.splice(idx, 1);
        renderDraftQuestions();
        persistLocalDraft();
      });

      rightControls.appendChild(timeLabel);
      rightControls.appendChild(timeInput);
      rightControls.appendChild(removeBtn);
      top.appendChild(badge);
      top.appendChild(rightControls);

      const promptField = document.createElement('div');
      promptField.className = 'field';
      const pLabel = document.createElement('label');
      pLabel.textContent = 'Question Text';
      const pInput = document.createElement('input');
      pInput.type = 'text';
      pInput.placeholder = 'Write your question here...';
      pInput.value = q.prompt || '';
      pInput.required = true;
      pInput.addEventListener('input', () => {
        q.prompt = pInput.value;
        persistLocalDraft();
      });
      promptField.appendChild(pLabel);
      promptField.appendChild(pInput);

      box.appendChild(top);
      box.appendChild(promptField);

      if (q.type === 'mcq') {
        const optsWrap = document.createElement('div');
        optsWrap.className = 'grid-2';
        (q.options || ['', '', '', '']).forEach((optVal, optIdx) => {
          const optRow = document.createElement('div');
          optRow.className = 'row';
          optRow.style.flexWrap = 'nowrap';

          const radio = document.createElement('input');
          radio.type = 'radio';
          radio.name = `correct_${idx}`;
          radio.checked = q.correctIndex === optIdx;
          radio.title = 'Mark as correct answer';
          radio.style.width = '20px';
          radio.style.height = '20px';
          radio.style.flexShrink = '0';
          radio.addEventListener('change', () => {
            q.correctIndex = optIdx;
            persistLocalDraft();
          });

          const optInput = document.createElement('input');
          optInput.type = 'text';
          optInput.placeholder = `Option ${String.fromCharCode(65 + optIdx)}${optIdx < 2 ? ' (required)' : ''}`;
          optInput.value = optVal;
          if (optIdx < 2) optInput.required = true;
          optInput.addEventListener('input', () => {
            q.options[optIdx] = optInput.value;
            persistLocalDraft();
          });

          optRow.appendChild(radio);
          optRow.appendChild(optInput);
          optsWrap.appendChild(optRow);
        });
        const hint = document.createElement('div');
        hint.className = 'small muted';
        hint.textContent = 'Select the radio button next to the correct option. Options are shuffled for each student.';
        box.appendChild(optsWrap);
        box.appendChild(hint);
      } else {
        const kwField = document.createElement('div');
        kwField.className = 'field';
        const kwLabel = document.createElement('label');
        kwLabel.textContent = 'Auto-Grade Keywords (optional, comma-separated)';
        const kwInput = document.createElement('input');
        kwInput.type = 'text';
        kwInput.placeholder = 'e.g. photosynthesis, chlorophyll (leave blank to grade manually in 1 click)';
        kwInput.value = Array.isArray(q.acceptedKeywords) ? q.acceptedKeywords.join(', ') : '';
        kwInput.addEventListener('input', () => {
          q.acceptedKeywords = kwInput.value
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          persistLocalDraft();
        });
        kwField.appendChild(kwLabel);
        kwField.appendChild(kwInput);
        box.appendChild(kwField);
      }

      els.questionsContainer.appendChild(box);
    });
  }

  els.quizForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('');
    persistLocalDraft();

    const payload = {
      title: els.quizTitleInput.value.trim(),
      className: els.quizClassInput.value.trim(),
      scheduledAt: els.quizScheduleInput.value,
      questions: draftQuestions
    };

    try {
      let url = editingQuizId
        ? `/api/admin/quizzes/${encodeURIComponent(editingQuizId)}`
        : '/api/admin/quizzes';
      let method = editingQuizId ? 'PUT' : 'POST';

      let res = await api(url, { method, body: JSON.stringify(payload) });

      // If an older quiz ID was not found on server, save cleanly as a new quiz instead of losing work
      if (res.status === 404 && editingQuizId) {
        res = await api('/api/admin/quizzes', { method: 'POST', body: JSON.stringify(payload) });
      }

      if (res.status === 401) {
        showAlert('Session locked — your draft is safely saved on this device. Please unlock with your PIN to save.', 'info');
        showOnly(els.viewLogin);
        return;
      }

      if (!res.ok) {
        return showAlert((res.data && res.data.error) || 'Could not save quiz. Your draft is safely stored locally.');
      }

      clearLocalDraft();
      showAlert('Quiz saved!', 'success');
      await openDashboard();
    } catch {
      updateDraftBadge('Offline — saved on this device');
      showAlert(
        'Connection lost! Your entire quiz draft is safely auto-saved on this device. Click "Save Quiz" again once reconnected.',
        'info'
      );
    }
  });

  // ---- Host & Live Session ----
  async function handleHostQuiz(quizId) {
    showAlert('');
    const { ok, data } = await api(`/api/admin/quizzes/${encodeURIComponent(quizId)}/host`, {
      method: 'POST'
    });
    if (!ok) return showAlert(data.error || 'Failed to host quiz.');
    await openSessionView(data.session.id, data.session);
  }

  function buildJoinUrl(joinCode) {
    if (serverMeta.mode === 'local' && serverMeta.lanIps.length > 0) {
      const selectedIp = els.ipPicker.value || serverMeta.lanIps[0].ip;
      const portPart = serverMeta.port && serverMeta.port !== '80' ? `:${serverMeta.port}` : '';
      return `http://${selectedIp}${portPart}/q/${joinCode}`;
    }
    return `${window.location.origin}/q/${joinCode}`;
  }

  function updateJoinQr() {
    if (!activeJoinCode) return;
    const url = buildJoinUrl(activeJoinCode);
    els.manualJoinUrl.textContent = url;
    els.joinQrFrame.innerHTML = '';
    const img = document.createElement('img');
    img.alt = `QR Code to open ${url}`;
    img.src = `/api/qr?text=${encodeURIComponent(url)}`;
    els.joinQrFrame.appendChild(img);
  }

  els.ipPicker.addEventListener('change', updateJoinQr);

  els.wifiQrForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('');
    const ssid = els.wifiSsidInput.value.trim();
    const password = els.wifiPassInput.value;
    const security = password ? 'WPA' : 'nopass';
    const { ok, data } = await api('/api/admin/wifi-qr', {
      method: 'POST',
      body: JSON.stringify({ ssid, password, security })
    });
    if (!ok) return showAlert(data.error || 'Could not generate Wi-Fi QR.');
    els.wifiQrFrame.innerHTML = data.svg;
  });

  async function openSessionView(sessionId, preloaded = null) {
    stopSessionPolling();
    activeSessionId = sessionId;

    // Populate LAN IP selector if running locally with multiple interfaces
    if (serverMeta.mode === 'local' && serverMeta.lanIps.length > 0) {
      els.ipPicker.innerHTML = '';
      serverMeta.lanIps.forEach((item) => {
        const opt = document.createElement('option');
        opt.value = item.ip;
        opt.textContent = `${item.ip} (${item.iface})`;
        els.ipPicker.appendChild(opt);
      });
      els.ipPickerWrap.classList.toggle('hidden', serverMeta.lanIps.length <= 1);
    } else {
      els.ipPickerWrap.classList.add('hidden');
    }

    showOnly(els.viewSession);
    if (preloaded) {
      renderSession(preloaded);
    }
    await pollSession();
    sessionPollTimer = setInterval(pollSession, 1500);
  }

  async function pollSession() {
    if (!activeSessionId) return;
    const { ok, status, data } = await api(`/api/admin/sessions/${encodeURIComponent(activeSessionId)}`);
    if (status === 401) {
      stopSessionPolling();
      showOnly(els.viewLogin);
      return;
    }
    if (ok && data.session) {
      if (Array.isArray(data.lanIps) && serverMeta.mode === 'local') {
        const oldKey = serverMeta.lanIps.map((x) => x.ip).join(',');
        const newKey = data.lanIps.map((x) => x.ip).join(',');
        if (oldKey !== newKey) {
          serverMeta.lanIps = data.lanIps;
          els.ipPicker.innerHTML = '';
          serverMeta.lanIps.forEach((item) => {
            const opt = document.createElement('option');
            opt.value = item.ip;
            opt.textContent = `${item.ip} (${item.iface})`;
            els.ipPicker.appendChild(opt);
          });
          els.ipPickerWrap.classList.toggle('hidden', serverMeta.lanIps.length <= 1);
        }
      }
      renderSession(data.session);
    }
  }

  function renderSession(s) {
    activeJoinCode = s.joinCode;
    els.sessTitle.textContent = s.quizTitle;
    els.sessMeta.textContent = `${s.className} • ${s.totalQuestions} questions • ${s.finishedCount}/${s.studentCount} finished`;
    els.sessCodeBadge.textContent = `Code: ${s.joinCode}`;
    els.exportCsvBtn.href = `/api/admin/sessions/${encodeURIComponent(s.id)}/export.csv`;

    if (s.status === 'lobby') {
      els.sessStatusBadge.className = 'badge badge-warning';
      els.sessStatusBadge.textContent = 'Waiting Room Open';
      els.startQuizBtn.classList.remove('hidden');
      els.startQuizBtn.disabled = s.studentCount === 0;
      els.endQuizBtn.classList.add('hidden');
      els.qrLobbySection.classList.remove('hidden');
      els.adminLeaderboardCard.classList.add('hidden');
      updateJoinQr();
    } else if (s.status === 'active') {
      els.sessStatusBadge.className = 'badge badge-accent';
      els.sessStatusBadge.textContent = 'Quiz In Progress';
      els.startQuizBtn.classList.add('hidden');
      els.endQuizBtn.classList.remove('hidden');
      els.qrLobbySection.classList.add('hidden');
      els.adminLeaderboardCard.classList.add('hidden');
    } else {
      els.sessStatusBadge.className = 'badge badge-primary';
      els.sessStatusBadge.textContent = 'Finished';
      els.startQuizBtn.classList.add('hidden');
      els.endQuizBtn.classList.add('hidden');
      els.qrLobbySection.classList.add('hidden');
      els.adminLeaderboardCard.classList.remove('hidden');
      renderAdminLeaderboard(s.leaderboard || []);
    }

    els.rosterHeading.textContent = `Students (${s.studentCount})`;
    els.rosterSubtext.textContent = s.status === 'finished' ? 'Final saved results' : 'Live updates every 1.5s';

    els.rosterTbody.innerHTML = '';
    if (s.students.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'muted';
      td.textContent = 'Waiting for students to scan QR #2 or open the link...';
      tr.appendChild(td);
      els.rosterTbody.appendChild(tr);
    } else {
      s.students.forEach((st) => {
        const tr = document.createElement('tr');
        const tdRoll = document.createElement('td');
        tdRoll.className = 'mono';
        tdRoll.textContent = st.rollNo;

        const tdName = document.createElement('td');
        tdName.style.fontWeight = '600';
        tdName.textContent = st.fullName;

        const tdProg = document.createElement('td');
        tdProg.textContent = st.finished
          ? 'Finished'
          : s.status === 'lobby'
          ? 'Waiting'
          : `Q${Math.min(st.currentIndex + 1, st.totalQuestions)} / ${st.totalQuestions}`;

        const tdScore = document.createElement('td');
        tdScore.style.fontWeight = '700';
        tdScore.textContent = `${st.score} / ${st.totalQuestions} (${st.percentage}%)`;

        const tdFlags = document.createElement('td');
        if (st.tabSwitches > 0) {
          const b = document.createElement('span');
          b.className = 'badge badge-danger';
          b.textContent = `${st.tabSwitches} switch${st.tabSwitches > 1 ? 'es' : ''}`;
          tdFlags.appendChild(b);
        } else {
          tdFlags.className = 'muted';
          tdFlags.textContent = 'Clean';
        }

        const tdAct = document.createElement('td');
        if (s.status === 'lobby') {
          const kick = document.createElement('button');
          kick.type = 'button';
          kick.className = 'btn btn-outline btn-sm';
          kick.textContent = 'Remove';
          kick.addEventListener('click', () => handleKick(s.id, st.rollNo));
          tdAct.appendChild(kick);
        } else {
          tdAct.className = 'small muted';
          tdAct.textContent = st.needsReview > 0 ? `${st.needsReview} to review` : 'Done';
        }

        tr.appendChild(tdRoll);
        tr.appendChild(tdName);
        tr.appendChild(tdProg);
        tr.appendChild(tdScore);
        tr.appendChild(tdFlags);
        tr.appendChild(tdAct);
        els.rosterTbody.appendChild(tr);
      });
    }

    // Short answer review panel
    const shortItems = [];
    s.students.forEach((st) => {
      (st.shortAnswers || []).forEach((sa) => {
        if (sa.rawAnswer !== null) {
          shortItems.push({ student: st, sa });
        }
      });
    });

    if (shortItems.length > 0) {
      els.shortReviewCard.classList.remove('hidden');
      els.shortReviewList.innerHTML = '';
      shortItems.forEach(({ student, sa }) => {
        const item = document.createElement('div');
        item.className = 'row-between card-muted';
        item.style.padding = '12px 14px';

        const left = document.createElement('div');
        const who = document.createElement('div');
        who.className = 'small muted';
        who.textContent = `${student.fullName} (${student.rollNo}) • ${sa.prompt}`;
        const ans = document.createElement('div');
        ans.style.fontWeight = '700';
        ans.style.marginTop = '4px';
        ans.textContent = sa.rawAnswer || '(Blank)';
        left.appendChild(who);
        left.appendChild(ans);

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = sa.isCorrect ? 'btn btn-accent btn-sm' : 'btn btn-outline btn-sm';
        toggleBtn.textContent = sa.isCorrect ? 'Marked Correct' : 'Mark Correct';
        toggleBtn.addEventListener('click', () =>
          handleGradeOverride(s.id, student.rollNo, sa.questionId, !sa.isCorrect)
        );

        item.appendChild(left);
        item.appendChild(toggleBtn);
        els.shortReviewList.appendChild(item);
      });
    } else {
      els.shortReviewCard.classList.add('hidden');
    }
  }

  function renderAdminLeaderboard(list) {
    els.adminLeaderboardList.innerHTML = '';
    if (list.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted small';
      p.textContent = 'No students participated in this session.';
      els.adminLeaderboardList.appendChild(p);
      return;
    }
    list.forEach((entry) => {
      const row = document.createElement('div');
      row.className = `leader-row ${entry.rank === 1 ? 'rank-1' : ''}`;

      const left = document.createElement('div');
      left.className = 'row';
      const badge = document.createElement('span');
      badge.className = 'rank-badge';
      badge.textContent = `#${entry.rank}`;
      const info = document.createElement('div');
      const name = document.createElement('div');
      name.style.fontWeight = '700';
      name.textContent = entry.fullName;
      const roll = document.createElement('div');
      roll.className = 'small muted mono';
      roll.textContent = entry.rollNo;
      info.appendChild(name);
      info.appendChild(roll);
      left.appendChild(badge);
      left.appendChild(info);

      const score = document.createElement('div');
      score.style.fontWeight = '800';
      score.textContent = `${entry.score} / ${entry.total} (${entry.percentage}%)`;

      row.appendChild(left);
      row.appendChild(score);
      els.adminLeaderboardList.appendChild(row);
    });
  }

  els.startQuizBtn.addEventListener('click', async () => {
    if (!activeSessionId) return;
    showAlert('');
    const { ok, data } = await api(`/api/admin/sessions/${encodeURIComponent(activeSessionId)}/start`, {
      method: 'POST'
    });
    if (!ok) return showAlert(data.error || 'Could not start quiz.');
    renderSession(data.session);
  });

  els.endQuizBtn.addEventListener('click', async () => {
    if (!activeSessionId) return;
    if (!window.confirm('End quiz now and display the Top 5 Leaderboard to all students?')) return;
    const { ok, data } = await api(`/api/admin/sessions/${encodeURIComponent(activeSessionId)}/end`, {
      method: 'POST'
    });
    if (!ok) return showAlert(data.error || 'Could not end quiz.');
    renderSession(data.session);
  });

  async function handleKick(sessionId, rollNo) {
    const { ok, data } = await api(`/api/admin/sessions/${encodeURIComponent(sessionId)}/kick`, {
      method: 'POST',
      body: JSON.stringify({ rollNo })
    });
    if (ok && data.session) renderSession(data.session);
  }

  async function handleGradeOverride(sessionId, rollNo, questionId, isCorrect) {
    const { ok, data } = await api(`/api/admin/sessions/${encodeURIComponent(sessionId)}/grade`, {
      method: 'POST',
      body: JSON.stringify({ rollNo, questionId, isCorrect })
    });
    if (ok && data.session) renderSession(data.session);
  }

  checkAuth();
})();

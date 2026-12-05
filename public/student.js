'use strict';

(() => {
  const STORAGE_KEY = 'quizbox_student_v1';

  const els = {
    errorBox: document.getElementById('errorBox'),
    identityBadge: document.getElementById('studentIdentityBadge'),
    viewJoin: document.getElementById('viewJoin'),
    viewWaiting: document.getElementById('viewWaiting'),
    viewQuestion: document.getElementById('viewQuestion'),
    viewSubmitted: document.getElementById('viewSubmitted'),
    viewResults: document.getElementById('viewResults'),
    joinForm: document.getElementById('joinForm'),
    joinCodeInput: document.getElementById('joinCodeInput'),
    fullNameInput: document.getElementById('fullNameInput'),
    rollNoInput: document.getElementById('rollNoInput'),
    joinBtn: document.getElementById('joinBtn'),
    waitQuizTitle: document.getElementById('waitQuizTitle'),
    waitClassName: document.getElementById('waitClassName'),
    waitCountText: document.getElementById('waitCountText'),
    qProgressBadge: document.getElementById('qProgressBadge'),
    qTimerText: document.getElementById('qTimerText'),
    qTimerBar: document.getElementById('qTimerBar'),
    qPromptText: document.getElementById('qPromptText'),
    mcqContainer: document.getElementById('mcqContainer'),
    shortForm: document.getElementById('shortForm'),
    shortAnswerInput: document.getElementById('shortAnswerInput'),
    shortSubmitBtn: document.getElementById('shortSubmitBtn'),
    qHintText: document.getElementById('qHintText'),
    resQuizTitle: document.getElementById('resQuizTitle'),
    resMyScore: document.getElementById('resMyScore'),
    resLeaderboard: document.getElementById('resLeaderboard'),
    leaveQuizBtn: document.getElementById('leaveQuizBtn')
  };

  let sessionCreds = null; // { joinCode, token, fullName, rollNo }
  let currentQuestionId = null;
  let questionDeadlineMs = 0;
  let questionTotalMs = 30000;
  let isSubmitting = false;
  let pollTimer = null;
  let countdownTimer = null;
  let lastViewState = null;

  function showError(msg) {
    if (!msg) {
      els.errorBox.classList.add('hidden');
      els.errorBox.textContent = '';
      return;
    }
    els.errorBox.textContent = msg;
    els.errorBox.classList.remove('hidden');
  }

  function showOnly(viewEl) {
    for (const v of [els.viewJoin, els.viewWaiting, els.viewQuestion, els.viewSubmitted, els.viewResults]) {
      v.classList.toggle('hidden', v !== viewEl);
    }
  }

  function saveCreds(creds) {
    sessionCreds = creds;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(creds));
    } catch {}
  }

  function clearCreds() {
    sessionCreds = null;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
  }

  function loadCreds() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function getUrlCode() {
    const m = window.location.pathname.match(/^\/q\/([A-Za-z0-9]{2,12})$/);
    if (m) return m[1].toUpperCase();
    const params = new URLSearchParams(window.location.search);
    return (params.get('code') || '').trim().toUpperCase();
  }

  async function apiFetch(url, options = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    if (sessionCreds && sessionCreds.token) {
      headers['X-Student-Token'] = sessionCreds.token;
    }
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  function stopTimers() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  function startCountdown() {
    if (countdownTimer) clearInterval(countdownTimer);
    const tick = () => {
      const leftMs = Math.max(0, questionDeadlineMs - Date.now());
      const leftSec = Math.ceil(leftMs / 1000);
      const pct = Math.max(0, Math.min(100, (leftMs / questionTotalMs) * 100));
      els.qTimerText.textContent = `${leftSec}s`;
      els.qTimerBar.style.width = `${pct}%`;
      const danger = leftSec <= 5;
      els.qTimerText.classList.toggle('danger', danger);
      els.qTimerBar.classList.toggle('danger', danger);
      if (leftMs <= 0) {
        clearInterval(countdownTimer);
        countdownTimer = null;
        // Ask server to advance cleanly
        setTimeout(pollState, 350);
      }
    };
    tick();
    countdownTimer = setInterval(tick, 250);
  }

  function renderLeaderboard(list) {
    els.resLeaderboard.innerHTML = '';
    if (!list || list.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted small';
      empty.textContent = 'No scores recorded yet.';
      els.resLeaderboard.appendChild(empty);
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
      const nameEl = document.createElement('div');
      nameEl.style.fontWeight = '700';
      nameEl.textContent = entry.fullName;
      const rollEl = document.createElement('div');
      rollEl.className = 'small muted mono';
      rollEl.textContent = entry.rollNo;
      info.appendChild(nameEl);
      info.appendChild(rollEl);
      left.appendChild(badge);
      left.appendChild(info);

      const scoreEl = document.createElement('div');
      scoreEl.style.fontWeight = '800';
      scoreEl.textContent = `${entry.score} / ${entry.total}`;

      row.appendChild(left);
      row.appendChild(scoreEl);
      els.resLeaderboard.appendChild(row);
    });
  }

  function renderView(view) {
    if (!view) return;
    lastViewState = view.state;
    els.identityBadge.textContent = `${view.student.fullName} (${view.student.rollNo})`;

    if (view.state === 'waiting') {
      currentQuestionId = null;
      if (countdownTimer) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
      els.waitQuizTitle.textContent = view.quizTitle;
      const hostPart = view.teacherName ? ` • Hosted by ${view.teacherName}` : '';
      els.waitClassName.textContent = `${view.className}${hostPart} • Code: ${view.joinCode}`;
      els.waitCountText.textContent = `Students joined: ${view.joinedCount}`;
      showOnly(els.viewWaiting);
      return;
    }

    if (view.state === 'question' && view.question) {
      const q = view.question;
      showOnly(els.viewQuestion);

      // Sync timer deadline from server remainingMs
      questionTotalMs = q.timeLimitSec * 1000;
      questionDeadlineMs = Date.now() + q.remainingMs;

      if (currentQuestionId !== q.id) {
        currentQuestionId = q.id;
        isSubmitting = false;
        els.qProgressBadge.textContent = `Question ${view.questionNumber} of ${view.student.totalQuestions}`;
        els.qPromptText.textContent = q.prompt;

        if (q.type === 'mcq') {
          els.shortForm.classList.add('hidden');
          els.mcqContainer.classList.remove('hidden');
          els.mcqContainer.innerHTML = '';
          els.qHintText.textContent = 'Tap an option to submit immediately and move to the next question.';
          const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
          q.options.forEach((optText, idx) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'option-btn';
            const letter = document.createElement('span');
            letter.className = 'option-letter';
            letter.textContent = letters[idx] || String(idx + 1);
            const label = document.createElement('span');
            label.textContent = optText;
            btn.appendChild(letter);
            btn.appendChild(label);
            btn.addEventListener('click', () => handleSubmitMcq(q.id, idx, btn));
            els.mcqContainer.appendChild(btn);
          });
        } else {
          els.mcqContainer.classList.add('hidden');
          els.shortForm.classList.remove('hidden');
          els.shortAnswerInput.value = '';
          els.shortSubmitBtn.disabled = false;
          els.qHintText.textContent = 'Submit your answer before the timer runs out.';
          els.shortAnswerInput.focus();
        }
      }
      startCountdown();
      return;
    }

    if (view.state === 'submitted') {
      currentQuestionId = null;
      if (countdownTimer) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
      showOnly(els.viewSubmitted);
      return;
    }

    if (view.state === 'results') {
      currentQuestionId = null;
      stopTimers();
      els.resQuizTitle.textContent = view.quizTitle;
      if (view.myScore) {
        els.resMyScore.textContent = `${view.myScore.score} / ${view.myScore.total} (${view.myScore.percentage}%)`;
      }
      renderLeaderboard(view.leaderboard || []);
      showOnly(els.viewResults);
    }
  }

  async function handleSubmitMcq(questionId, optionIndex, clickedBtn) {
    if (isSubmitting) return;
    isSubmitting = true;
    showError('');
    // Lock all option buttons so accidental double-taps cannot skip next question
    const buttons = els.mcqContainer.querySelectorAll('button');
    buttons.forEach((b) => {
      b.disabled = true;
    });
    clickedBtn.style.borderColor = 'var(--primary)';
    clickedBtn.style.background = 'var(--primary-soft)';

    const { ok, data } = await apiFetch('/api/student/answer', {
      method: 'POST',
      body: JSON.stringify({
        joinCode: sessionCreds.joinCode,
        questionId,
        optionIndex
      })
    });
    if (!ok && data.error) {
      showError(data.error);
      isSubmitting = false;
    }
    if (data.view) {
      renderView(data.view);
    } else {
      pollState();
    }
  }

  els.shortForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting || !currentQuestionId) return;
    isSubmitting = true;
    els.shortSubmitBtn.disabled = true;
    showError('');

    const { ok, data } = await apiFetch('/api/student/answer', {
      method: 'POST',
      body: JSON.stringify({
        joinCode: sessionCreds.joinCode,
        questionId: currentQuestionId,
        text: els.shortAnswerInput.value
      })
    });
    if (!ok && data.error) {
      showError(data.error);
      isSubmitting = false;
      els.shortSubmitBtn.disabled = false;
    }
    if (data.view) {
      renderView(data.view);
    } else {
      pollState();
    }
  });

  async function pollState() {
    if (!sessionCreds) return;
    try {
      const { ok, status, data } = await apiFetch(
        `/api/student/state?code=${encodeURIComponent(sessionCreds.joinCode)}`,
        { method: 'GET' }
      );
      if (status === 401 || status === 404) {
        stopTimers();
        clearCreds();
        showOnly(els.viewJoin);
        showError(data.error || 'Session ended or removed by teacher.');
        return;
      }
      if (ok && data.view) {
        renderView(data.view);
      }
    } catch {
      // Transient LAN hiccup — keep retrying silently without losing state
    }
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(pollState, 1800);
  }

  els.joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    els.joinBtn.disabled = true;

    const joinCode = els.joinCodeInput.value.trim().toUpperCase();
    const fullName = els.fullNameInput.value.trim();
    const rollNo = els.rollNoInput.value.trim();
    const saved = loadCreds();
    const reuseToken = saved && saved.joinCode === joinCode ? saved.token : '';

    try {
      const { ok, data } = await apiFetch('/api/student/join', {
        method: 'POST',
        body: JSON.stringify({ joinCode, fullName, rollNo, token: reuseToken })
      });
      if (!ok) {
        showError(data.error || 'Could not join quiz.');
        els.joinBtn.disabled = false;
        return;
      }
      saveCreds({
        joinCode: data.view.joinCode,
        token: data.token,
        fullName: data.view.student.fullName,
        rollNo: data.view.student.rollNo
      });
      renderView(data.view);
      startPolling();
    } catch {
      showError('Cannot reach QuizBox server. Check your Wi-Fi connection.');
      els.joinBtn.disabled = false;
    }
  });

  els.leaveQuizBtn.addEventListener('click', () => {
    stopTimers();
    clearCreds();
    els.identityBadge.textContent = 'Student';
    els.joinBtn.disabled = false;
    showOnly(els.viewJoin);
  });

  // Quietly log tab/app switches during active questions for teacher visibility
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && sessionCreds && lastViewState === 'question') {
      apiFetch('/api/student/tab-switch', {
        method: 'POST',
        body: JSON.stringify({ joinCode: sessionCreds.joinCode })
      }).catch(() => {});
    }
  });

  // Auto-init: prefill join code from URL or active server session, and auto-resume if already joined
  async function init() {
    const urlCode = getUrlCode();
    if (urlCode) {
      els.joinCodeInput.value = urlCode;
    } else {
      try {
        const res = await fetch('/api/info');
        const info = await res.json();
        if (info.activeSession && info.activeSession.joinCode) {
          els.joinCodeInput.value = info.activeSession.joinCode;
        }
      } catch {}
    }

    const saved = loadCreds();
    if (saved && saved.token && (!urlCode || saved.joinCode === urlCode)) {
      sessionCreds = saved;
      const { ok, data } = await apiFetch(
        `/api/student/state?code=${encodeURIComponent(saved.joinCode)}`,
        { method: 'GET' }
      );
      if (ok && data.view) {
        renderView(data.view);
        if (data.view.state !== 'results') startPolling();
        return;
      }
      clearCreds();
    }
    showOnly(els.viewJoin);
  }

  init();
})();

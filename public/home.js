'use strict';

fetch('/api/info')
  .then((r) => r.json())
  .then((info) => {
    const badge = document.getElementById('modeBadge');
    if (badge) {
      badge.textContent =
        info.mode === 'local' ? 'Local Offline Server Active' : 'Live Cloud Demo Mode';
    }
    const adminLabel = document.getElementById('homeAdminBtnLabel');
    if (adminLabel && info.demoAccessEnabled) {
      adminLabel.textContent = 'Teacher Portal (Judge Demo — No Login)';
    }
    if (info.activeSession) {
      const banner = document.getElementById('activeBanner');
      if (banner) {
        banner.classList.remove('hidden');
        banner.textContent = `Live Quiz Open: ${info.activeSession.quizTitle} (${info.activeSession.className}) — Code: ${info.activeSession.joinCode} `;
        const link = document.createElement('a');
        link.href = `/q/${encodeURIComponent(info.activeSession.joinCode)}`;
        link.textContent = 'Join Now';
        link.style.fontWeight = '800';
        link.style.marginLeft = '8px';
        banner.appendChild(link);
      }
    }
  })
  .catch(() => {});

// ════════════════════════════════════════════════
//  HR Manager — Main App Entry
// ════════════════════════════════════════════════
import { api, setToken, loadToken, getToken, clearCache } from './api.js?v=20261209-recruitment-v1';
import { realtime } from './realtime.js';
import { EventBus } from './event-bus.js';
import { initNativeShell, verifyBiometricIfAvailable } from './native.js';
import { setAvatar, toast, initials, avatarColor, closeModal, isHcnsDepartment, canAccessAuditLogs, canAccessRecruitment, roleLabel, yieldToMain, emptyHTML, esc } from './utils.js?v=20261209-recruitment-v1';
import { icon } from './icons.js';
import { playChatSound, playMentionSound, playTaskSound, isSoundEnabled, toggleSound } from './sound.js';
import { autoSyncPushSubscription } from './push.js';
import { initCopilot, resetCopilot } from './copilot.js?v=20261005-copilot-stream-v33';

// ── Lazy view imports ───────────────────────────
let _viewModules = {};
async function getView(name) {
  if (!_viewModules[name]) {
    if (name === 'dashboard')    _viewModules[name] = await import('./views/dashboard.js?v=20260817-dash-geo-v1');
    else if (name === 'attendance')  _viewModules[name] = await import('./views/attendance.js?v=20261006-ot-day-badge-v1');
    else if (name === 'tasks')       _viewModules[name] = await import('./views/tasks.js?v=20260826-project-members-picker-v7');
    else if (name === 'invoices')    _viewModules[name] = await import('./views/invoices.js?v=20260916-invoice-export-fix-v2');
    else if (name === 'users')       _viewModules[name] = await import('./views/users.js?v=20260826-leave-annual-policy-v6');
    else if (name === 'wifi')        _viewModules[name] = await import('./views/wifi.js?v=20260817-geofence-soft-v1');
    else if (name === 'settings')    _viewModules[name] = await import('./views/settings.js?v=20260826-webpush-lockscreen-v25');
    else if (name === 'taskpanel')   _viewModules[name] = await import('./views/taskpanel.js?v=20260826-taskpanel-mention-fix-v10');
    else if (name === 'departments') _viewModules[name] = await import('./views/departments.js');
    else if (name === 'recruitment') _viewModules[name] = await import('./views/recruitment.js?v=20261209-recruitment-v4');
    else if (name === 'public-apply') _viewModules[name] = await import('./views/public-apply.js?v=20261209-recruitment-v3');
    else if (name === 'payroll')     _viewModules[name] = await import('./views/payroll.js?v=20260916-excel-payroll-v5');
    else if (name === 'leave')       _viewModules[name] = await import('./views/leave.js?v=20260921-two-step-approval-v2');
    else if (name === 'campaigns')   _viewModules[name] = await import('./views/campaigns.js?v=20260811-hr-access-v1');
    else if (name === 'evaluation')  _viewModules[name] = await import('./views/evaluation.js?v=20260903-fix-v1');
    else if (name === 'kpis')        _viewModules[name] = await import('./views/kpis.js?v=20260730-manual-kpi');
    else if (name === 'notifications') _viewModules[name] = await import('./views/notifications.js?v=20260826-notification-tabs-count-v15');
    else if (name === 'assets')      _viewModules[name] = await import('./views/assets.js?v=20260903-fix-v1');
    else if (name === 'audit-logs')  _viewModules[name] = await import('./views/audit-logs.js?v=20261205-audit-logs-v1');
    else if (name === 'db-admin')    _viewModules[name] = await import('./views/dbadmin.js');
    else if (name === 'chat')        _viewModules[name] = await import('./views/chat.js?v=20260826-audio-notification-chimes-v20');
    else if (name === 'announcements') _viewModules[name] = await import('./views/announcements.js?v=20260919-announcements-v2');
  }
  return _viewModules[name];
}

// ── State ───────────────────────────────────────
let me = null;
let _currentView = null;
let _appInitialized = false;
let _activeViewNode = null;
let _activeViewCleanup = null;
let _routeGeneration = 0;
let _chatUnreadRequestInFlight = false;
let _chatUnreadWatchersBound = false;
let _realtimeUnsubs = [];

// ── DOM refs ────────────────────────────────────
const loginScreen    = document.getElementById('login-screen');
const publicApplyEl  = document.getElementById('public-apply-screen');
const appEl          = document.getElementById('app');
const contentEl      = document.getElementById('content');
const sidebarEl      = document.getElementById('sidebar');
const sidebarOverlay = document.getElementById('sidebar-overlay');
const isDesktop = () => window.innerWidth >= 768;

function getPublicApplySlug() {
  const hash = location.hash || '';
  const cleaned = hash.replace(/^#\/?/, '').split('?')[0];
  const segments = cleaned.split('/').filter(Boolean);
  if (segments[0] === 'apply') return segments[1] || '';
  if (location.pathname === '/apply' || location.pathname.startsWith('/apply/')) {
    return location.pathname.replace(/^\/apply\/?/, '').split('/')[0] || '';
  }
  return null;
}

function isPublicApplyRoute() {
  return getPublicApplySlug() !== null;
}

async function mountPublicApply() {
  const slug = getPublicApplySlug() || '';
  loginScreen?.classList.add('hidden');
  appEl?.classList.add('hidden');
  publicApplyEl?.classList.remove('hidden');
  const mod = await getView('public-apply');
  if (mod && typeof mod.renderPublicApply === 'function' && publicApplyEl) {
    await mod.renderPublicApply(publicApplyEl, { slug, isAuthenticated: Boolean(me) });
    normalizeIcons(publicApplyEl);
  }
}

function unmountPublicApply() {
  if (publicApplyEl) {
    publicApplyEl.classList.add('hidden');
    publicApplyEl.innerHTML = '';
  }
}

// ════════════════════════════════════════════════
//  LOGIN
// ════════════════════════════════════════════════
const loginForm  = document.getElementById('login-form');
const loginUser  = document.getElementById('login-user');
const loginPw    = document.getElementById('login-pw');
const loginError = document.getElementById('login-error');
const loginBtn   = document.getElementById('login-btn');
const pwEye      = document.getElementById('pw-eye');

pwEye.addEventListener('click', () => {
  loginPw.type = loginPw.type === 'password' ? 'text' : 'password';
  pwEye.innerHTML = loginPw.type === 'password' ? icon('eye', 'sm') : icon('eyeOff', 'sm');
});

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const user = loginUser.value.trim();
  const pw   = loginPw.value;
  if (!user || !pw) { showLoginError('Vui lòng nhập đầy đủ thông tin'); return; }
  loginBtn.disabled = true;
  loginBtn.textContent = 'Đang đăng nhập...';
  loginError.classList.add('hidden');
  try {
    const { token, user: userData } = await api.login(user, pw);
    await setToken(token);
    me = userData;
    realtime.connect({ user: me, token });
    if (me.must_change_password) window.location.hash = '#/settings';
    document.documentElement?.classList?.add('has-auth-token');
    loginScreen.classList.add('hidden');
    appEl.classList.remove('hidden');
    initApp();
  } catch(e) {
    document.documentElement?.classList?.remove('has-auth-token');
    showLoginError(e.message || 'Đăng nhập thất bại');
  } finally {
    loginBtn.disabled = false;
    loginBtn.textContent = 'Đăng nhập';
  }
});

function showLoginError(msg) {
  loginError.textContent = msg;
  loginError.classList.remove('hidden');
}

// ════════════════════════════════════════════════
//  BOOT — try resuming session
// ════════════════════════════════════════════════
async function boot() {
  loginUser.value = '';
  loginPw.value = '';

  if (isPublicApplyRoute()) {
    await mountPublicApply();
    return;
  }
  unmountPublicApply();

  const token = await loadToken();
  if (!token) {
    document.documentElement?.classList?.remove('has-auth-token');
    appEl.classList.add('hidden');
    loginScreen.classList.remove('hidden');
    return;
  }

  loginBtn.disabled = true;
  loginBtn.textContent = 'Đang kiểm tra phiên...';
  loginError.classList.add('hidden');
  try {
    await verifyBiometricIfAvailable();
    const { user: userData } = await api.me();
    me = userData;
    realtime.connect({ user: me, token });
    if (me.must_change_password) window.location.hash = '#/settings';
    document.documentElement?.classList?.add('has-auth-token');
    loginScreen.classList.add('hidden');
    appEl.classList.remove('hidden');
    initApp();
  } catch (_) {
    realtime.disconnect();
    await setToken(null);
    clearCache();
    resetCopilot();
    loginUser.value = '';
    loginPw.value = '';
    document.documentElement?.classList?.remove('has-auth-token');
    loginScreen.classList.remove('hidden');
    appEl.classList.add('hidden');
  } finally {
    loginBtn.disabled = false;
    loginBtn.textContent = 'Đăng nhập';
  }
}

// ════════════════════════════════════════════════
//  APP INIT
// ════════════════════════════════════════════════
let _alertBadgeInFlight = false;
let _alertBadgeTimer = null;
export function refreshEmployeeAlertBadge(immediate = false) {
  if (_alertBadgeTimer) clearTimeout(_alertBadgeTimer);
  if (immediate) {
    _doRefreshEmployeeAlertBadge();
  } else {
    _alertBadgeTimer = setTimeout(_doRefreshEmployeeAlertBadge, 150);
  }
}

async function _doRefreshEmployeeAlertBadge() {
  if (_alertBadgeInFlight || !me) return;
  _alertBadgeInFlight = true;
  const iconHost = document.getElementById('employee-alert-icon');
  const countHost = document.getElementById('employee-alert-count');
  const bottomBadge = document.getElementById('bottom-nav-notif-badge');
  if (iconHost && !iconHost.firstElementChild) iconHost.innerHTML = icon('bell', 'sm');
  try {
    const response = await api.getNotifications({ window: 30, page: 1, page_size: 10 });
    const count = Number(response.active_total || 0);
    const badgeText = count > 99 ? '99+' : String(count);
    if (countHost) {
      countHost.textContent = badgeText;
      countHost.classList.toggle('hidden', count < 1);
    }
    if (bottomBadge) {
      bottomBadge.textContent = badgeText;
      bottomBadge.classList.toggle('hidden', count < 1);
    }
  } catch (_) {
    if (countHost) countHost.classList.add('hidden');
    if (bottomBadge) bottomBadge.classList.add('hidden');
  } finally {
    _alertBadgeInFlight = false;
  }
}

let _announcementBadgeInFlight = false;
let _announcementBadgeTimer = null;
let _lastAnnouncementUnreadCount = null;

export function refreshAnnouncementBadge(immediate = false) {
  if (_announcementBadgeTimer) clearTimeout(_announcementBadgeTimer);
  if (immediate) {
    _doRefreshAnnouncementBadge();
  } else {
    _announcementBadgeTimer = setTimeout(_doRefreshAnnouncementBadge, 150);
  }
}

async function _doRefreshAnnouncementBadge() {
  if (_announcementBadgeInFlight || !me) return;
  _announcementBadgeInFlight = true;
  const linkEl = document.getElementById('sidebar-announcements-link');
  const badgeEl = document.getElementById('sidebar-announcement-badge');
  try {
    const { unread_count = 0 } = await api.getUnreadAnnouncementCount();
    const count = Number(unread_count || 0);
    if (_lastAnnouncementUnreadCount !== null && count > _lastAnnouncementUnreadCount) {
      try { playTaskSound(); } catch (_) {}
    }
    _lastAnnouncementUnreadCount = count;

    if (badgeEl) {
      badgeEl.textContent = count > 99 ? '99+' : String(count);
      badgeEl.classList.toggle('hidden', count < 1);
    }
    if (linkEl) {
      linkEl.classList.toggle('nav-item-glowing', count > 0);
      linkEl.setAttribute('title', count > 0 ? `Thông báo (${count} mới)` : 'Thông báo');
    }
  } catch (_) {
    if (badgeEl) badgeEl.classList.add('hidden');
    if (linkEl) linkEl.classList.remove('nav-item-glowing');
  } finally {
    _announcementBadgeInFlight = false;
  }
}

// ── Employee Decision Popups ─────────────────────────
let _pendingPopupsQueue = [];
let _isShowingDecisionPopup = false;
let _popupsFetching = false;

export async function checkAndShowPendingDecisionPopups() {
  if (!me?.id || _popupsFetching) return;
  _popupsFetching = true;
  try {
    const { popups = [] } = await api.getPendingPopups();
    if (Array.isArray(popups) && popups.length > 0) {
      const existingIds = new Set(_pendingPopupsQueue.map(p => p.id));
      for (const p of popups) {
        if (!existingIds.has(p.id)) {
          _pendingPopupsQueue.push(p);
        }
      }
      if (!_isShowingDecisionPopup && _pendingPopupsQueue.length > 0) {
        displayNextDecisionPopup();
      }
    }
  } catch (e) {
    console.warn('Failed to check decision popups:', e);
  } finally {
    _popupsFetching = false;
  }
}

function displayNextDecisionPopup() {
  const overlay = document.getElementById('decision-popup-overlay');
  const card = document.getElementById('decision-popup-card');
  const body = document.getElementById('decision-popup-body');
  if (!overlay || !card || !body) return;

  if (!_pendingPopupsQueue.length) {
    _isShowingDecisionPopup = false;
    overlay.classList.add('hidden');
    return;
  }

  _isShowingDecisionPopup = true;
  const current = _pendingPopupsQueue.shift();
  const isApproved = current.decision === 'approved';
  
  card.className = `decision-popup-card ${isApproved ? 'is-approved' : 'is-rejected'}`;

  const typeLabels = {
    wfh: 'Làm việc tại nhà (WFH)',
    overtime: 'Làm thêm giờ (OT)',
    overtime_form: 'Bảng kê OT tháng',
    leave: 'Đơn xin nghỉ phép'
  };
  const typeLabel = typeLabels[current.request_type] || 'Đơn yêu cầu';

  let details = {};
  try {
    details = typeof current.details_json === 'string' ? JSON.parse(current.details_json) : (current.details_json || current.details || {});
  } catch (_) {}

  const dateVal = details.date || details.work_date || (details.start_date ? `${details.start_date} → ${details.end_date}` : '') || details.period_month || '';
  const reviewerVal = details.reviewer_name || current.actor_name || (isApproved ? 'Anh Hậu (Phó Tổng Giám Đốc)' : 'Quản trị viên');
  const reasonVal = details.reason || details.note || '';

  body.innerHTML = `
    <div class="decision-popup-icon-wrap">
      ${icon(isApproved ? 'check' : 'x', 'lg')}
    </div>
    <div class="decision-popup-chip">
      ${icon(current.request_type === 'leave' ? 'calendar' : current.request_type === 'wfh' ? 'home' : 'clock3', 'xs')}
      <span>${esc(typeLabel)}</span>
    </div>
    <h3 class="decision-popup-title" id="decision-popup-title">${esc(current.title || (isApproved ? 'Đơn đã được phê duyệt!' : 'Đơn bị từ chối'))}</h3>
    <p class="decision-popup-message">${esc(current.message || '')}</p>

    <div class="decision-popup-details">
      <div class="decision-popup-detail-row">
        <span class="decision-popup-detail-label">Kết quả:</span>
        <span class="decision-popup-detail-val" style="color:${isApproved ? '#059669' : '#e11d48'};font-weight:700;">
          ${isApproved ? 'ĐÃ PHÊ DUYỆT' : 'BỊ TỪ CHỐI'}
        </span>
      </div>
      ${dateVal ? `
        <div class="decision-popup-detail-row">
          <span class="decision-popup-detail-label">Thời gian:</span>
          <span class="decision-popup-detail-val">${esc(dateVal)}</span>
        </div>
      ` : ''}
      ${details.approved_minutes ? `
        <div class="decision-popup-detail-row">
          <span class="decision-popup-detail-label">Số phút duyệt:</span>
          <span class="decision-popup-detail-val">${details.approved_minutes} phút</span>
        </div>
      ` : ''}
      <div class="decision-popup-detail-row">
        <span class="decision-popup-detail-label">${isApproved ? 'Người duyệt:' : 'Người từ chối:'}</span>
        <span class="decision-popup-detail-val">${esc(reviewerVal)}</span>
      </div>
      ${reasonVal ? `
        <div class="decision-popup-detail-row" style="align-items:flex-start;">
          <span class="decision-popup-detail-label">${isApproved ? 'Ghi chú:' : 'Lý do:'}</span>
          <span class="decision-popup-detail-val" style="white-space:normal;text-align:right;">${esc(reasonVal)}</span>
        </div>
      ` : ''}
    </div>

    <div class="decision-popup-actions">
      <button type="button" class="decision-popup-btn-confirm" id="btn-decision-popup-confirm">
        ${icon('check', 'xs')}
        <span>Đã hiểu</span>
      </button>
      <button type="button" class="decision-popup-btn-view" id="btn-decision-popup-view">
        ${icon('externalLink', 'xs')}
        <span>Xem chi tiết</span>
      </button>
    </div>
  `;

  overlay.classList.remove('hidden');
  try { playTaskSound(); } catch (_) {}

  document.getElementById('btn-decision-popup-confirm')?.addEventListener('click', async () => {
    try {
      if (current.id) await api.dismissPopup(current.id);
    } catch (_) {}
    displayNextDecisionPopup();
  });

  document.getElementById('btn-decision-popup-view')?.addEventListener('click', async () => {
    try {
      if (current.id) await api.dismissPopup(current.id);
    } catch (_) {}
    overlay.classList.add('hidden');
    _isShowingDecisionPopup = false;
    const targetRoute = current.request_type === 'leave' ? '#/leave' : '#/attendance';
    navigate(targetRoute);
  });
}

let _lastTaskMentionCount = null;
let _lastChatUnreadCount = null;
let _lastChatMentionKey = null;

let _taskMentionInFlight = false;
let _taskMentionTimer = null;
export function refreshTaskMentionBadge(immediate = false) {
  if (_taskMentionTimer) clearTimeout(_taskMentionTimer);
  if (immediate) {
    _doRefreshTaskMentionBadge();
  } else {
    _taskMentionTimer = setTimeout(_doRefreshTaskMentionBadge, 150);
  }
}

async function _doRefreshTaskMentionBadge() {
  if (_taskMentionInFlight || !me) return;
  const badge = document.getElementById('task-mention-badge');
  if (!badge) return;
  _taskMentionInFlight = true;
  try {
    const { count = 0 } = await api.getUnreadMentionCount();
    const numCount = Number(count || 0);
    if (_lastTaskMentionCount !== null && numCount > _lastTaskMentionCount) {
      playTaskSound();
    }
    _lastTaskMentionCount = numCount;
    badge.textContent = numCount > 99 ? '99+' : String(numCount);
    badge.classList.toggle('hidden', numCount < 1);
  } catch (_) {
  } finally {
    _taskMentionInFlight = false;
  }
}

function setChatUnreadBadge(unreadCount, mentionCount = 0) {
  const unread = Math.max(0, Number(unreadCount) || 0);
  const mentions = Math.max(0, Number(mentionCount) || 0);

  // 1. Sidebar Chat item
  const sidebarChatLink = document.getElementById('sidebar-chat-link');
  const sidebarMentionBadge = document.getElementById('sidebar-chat-mention-badge');
  const isInChat = location.hash.startsWith('#/chat');

  if (sidebarChatLink) {
    // Glow when there are unread messages, unless currently viewing chat
    const shouldGlow = unread > 0 && !isInChat;
    sidebarChatLink.classList.toggle('nav-item-glowing', shouldGlow);
    sidebarChatLink.setAttribute('title', unread > 0 ? `Chat (${unread} tin nhắn mới)` : 'Chat');
  }

  if (sidebarMentionBadge) {
    // Show red number badge when there are mentions (@bạn / @all), like tasks
    if (mentions > 0 && !isInChat) {
      sidebarMentionBadge.textContent = mentions > 99 ? '99+' : String(mentions);
      sidebarMentionBadge.classList.remove('hidden');
    } else {
      sidebarMentionBadge.classList.add('hidden');
    }
  }

  // 2. Top header chat button (keep hidden as chat is now in sidebar)
  const button = document.getElementById('header-chat-button');
  if (button) button.classList.add('hidden');
}

function clearChatAttention() {
  const container = document.getElementById('header-chat-attention');
  const mention = document.getElementById('header-chat-mention');
  const event = document.getElementById('header-chat-event');
  mention?.classList.add('hidden');
  event?.classList.add('hidden');
  container?.classList.add('hidden');
}

function setChatAttention(summary = {}) {
  const container = document.getElementById('header-chat-attention');
  const mentionChip = document.getElementById('header-chat-mention');
  const eventChip = document.getElementById('header-chat-event');
  const mention = summary.mention;
  const upcoming = summary.upcoming_event;
  const setChip = (chip, iconName, text, label, data, className = '') => {
    if (!chip || !data) { chip?.classList.add('hidden'); return; }
    chip.className = `header-attention-chip ${className}`.trim();
    chip.innerHTML = `${icon(iconName, 'sm')}<span></span>`;
    chip.querySelector('span').textContent = text;
    chip.setAttribute('aria-label', label);
    chip.dataset.conversationId = String(data.conversation_id || '');
    chip.dataset.messageId = String(data.message_id || '');
  };
  const mentionText = mention ? (Number(mention.mention_all) ? `@all ${mention.sender_name} đã nhắc cả nhóm` : `${mention.sender_name} đã nhắc bạn`) : '';
  setChip(mentionChip, 'atSign', mentionText, mention ? `${mentionText} trong ${mention.conversation_name || 'Chat'}` : '', mention);
  let eventText = '';
  let eventClass = '';
  if (upcoming) {
    const start = new Date(String(upcoming.start_at || '').replace(' ', 'T'));
    const end = upcoming.end_at ? new Date(String(upcoming.end_at).replace(' ', 'T')) : null;
    const mins = Number.isNaN(start.getTime()) ? null : Math.round((start - new Date()) / 60000);
    if (end && !Number.isNaN(end.getTime()) && start <= new Date() && end >= new Date()) { eventText = `Đang họp · ${upcoming.title}`; eventClass = 'header-attention-chip--active'; }
    else if (mins !== null && mins >= 0 && mins <= 30) { eventText = `Còn ${mins} phút · ${upcoming.title}`; eventClass = 'header-attention-chip--soon'; }
    else eventText = `${start.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} · ${upcoming.title}`;
  }
  setChip(eventChip, 'calendarDays', eventText, upcoming ? `Lịch họp ${upcoming.title} lúc ${eventText.split(' · ')[0]}` : '', upcoming, eventClass);
  container?.classList.toggle('hidden', !mention && !upcoming);
}

async function refreshChatHeaderSummary() {
  if (!me || _chatUnreadRequestInFlight) return;
  const userIdAtStart = me.id;
  _chatUnreadRequestInFlight = true;
  try {
    const summary = await api.get('/api/chat/header-summary');
    if (!me || Number(me.id) !== Number(userIdAtStart)) return;
    const unread = Number(summary.unread_count || 0);
    const mentionCount = Number(summary.mention_count || 0);
    const mention = summary.mention;
    const mentionKey = mention ? `${mention.conversation_id}:${mention.message_id}` : null;

    if (mentionKey && mentionKey !== _lastChatMentionKey) {
      if (_lastChatMentionKey !== null) {
        playMentionSound();
      }
      _lastChatMentionKey = mentionKey;
    } else if (!mentionKey) {
      _lastChatMentionKey = null;
    }

    if (_lastChatUnreadCount !== null && unread > _lastChatUnreadCount && !mentionKey) {
      playChatSound();
    }
    _lastChatUnreadCount = unread;

    setChatUnreadBadge(unread, mentionCount);
    setChatAttention(summary);
  } catch (_) {
    // Keep the last known header state when a transient request fails.
  } finally {
    _chatUnreadRequestInFlight = false;
  }
}

function onChatUnreadForeground() {
  if (!document.hidden) {
    refreshChatHeaderSummary();
    refreshTaskMentionBadge();
    refreshEmployeeAlertBadge();
    checkAndShowPendingDecisionPopups();
    document.dispatchEvent(new CustomEvent('hr-window-focused'));
  }
}

function onChatUnreadChanged(event) {
  setChatUnreadBadge(event.detail?.count);
  refreshChatHeaderSummary();
}

function onDataMutated() {
  refreshEmployeeAlertBadge();
  refreshTaskMentionBadge();
}

function setupRealtimeBusListeners() {
  _realtimeUnsubs.forEach(unsub => { try { unsub(); } catch (_) {} });
  _realtimeUnsubs = [];

  // Chat events -> refresh header summary & unread badges reactively
  _realtimeUnsubs.push(EventBus.on('chat', () => refreshChatHeaderSummary()));
  _realtimeUnsubs.push(EventBus.on('chat:*', () => refreshChatHeaderSummary()));

  // Task mentions & comments -> refresh task mention badge reactively
  _realtimeUnsubs.push(EventBus.on('notification:mention', () => {
    refreshTaskMentionBadge();
    refreshEmployeeAlertBadge();
  }));
  _realtimeUnsubs.push(EventBus.on('task:mention', () => refreshTaskMentionBadge()));
  _realtimeUnsubs.push(EventBus.on('comment:created', () => refreshTaskMentionBadge()));
  _realtimeUnsubs.push(EventBus.on('task-mentions-read', () => refreshTaskMentionBadge()));

  // Notification center & HR alerts -> refresh alert badge reactively
  _realtimeUnsubs.push(EventBus.on('notifications', () => refreshEmployeeAlertBadge()));
  _realtimeUnsubs.push(EventBus.on('notification:*', () => refreshEmployeeAlertBadge()));

  // Company announcements -> refresh announcement badge and glow effect
  _realtimeUnsubs.push(EventBus.on('announcements', () => refreshAnnouncementBadge()));
  _realtimeUnsubs.push(EventBus.on('announcement:*', () => refreshAnnouncementBadge()));

  // Tasks mutations -> refresh badges
  _realtimeUnsubs.push(EventBus.on('tasks', () => refreshTaskMentionBadge()));
  _realtimeUnsubs.push(EventBus.on('task:*', (data, topic) => {
    refreshTaskMentionBadge();
    if (topic === 'task:completed_notif' && data?.title) {
      refreshEmployeeAlertBadge();
      toast(`Hoàn thành: ${data.title} (${data.completedBy || 'Nhân viên'})`, 'info', 4000);
    }
  }));

  // Leave & Attendance & Invoices -> refresh alert badge
  _realtimeUnsubs.push(EventBus.on('leave', () => refreshEmployeeAlertBadge()));
  _realtimeUnsubs.push(EventBus.on('leave:*', () => refreshEmployeeAlertBadge()));
  _realtimeUnsubs.push(EventBus.on('attendance', () => refreshEmployeeAlertBadge()));
  _realtimeUnsubs.push(EventBus.on('attendance:*', () => refreshEmployeeAlertBadge()));
  _realtimeUnsubs.push(EventBus.on('invoices', () => refreshEmployeeAlertBadge()));
  _realtimeUnsubs.push(EventBus.on('invoice:*', () => refreshEmployeeAlertBadge()));

  // Decision popups for employee
  _realtimeUnsubs.push(EventBus.on('popup:new', (event) => {
    const payload = event?.payload || event || {};
    if (Number(payload.user_id) === Number(me?.id)) {
      _pendingPopupsQueue.push(payload);
      if (!_isShowingDecisionPopup) {
        displayNextDecisionPopup();
      }
    }
  }));

  // User profile / avatar updates
  _realtimeUnsubs.push(EventBus.on('users', (event) => {
    const payload = event?.payload || {};
    const uid = payload.id !== undefined ? payload.id : event?.actorId;
    if (Number(uid) === Number(me?.id)) {
      if (payload.avatar_url !== undefined) {
        me.avatar_url = payload.avatar_url;
        setAvatar(document.getElementById('sidebar-av'), me.full_name, me.avatar_color, me.avatar_initials, me.avatar_url);
        setAvatar(document.getElementById('header-av'), me.full_name, me.avatar_color, me.avatar_initials, me.avatar_url);
      }
      if (payload.full_name) {
        me.full_name = payload.full_name;
        document.getElementById('sidebar-name').textContent = me.full_name;
      }
      if (payload.role) {
        me.role = payload.role;
        document.getElementById('sidebar-role').textContent = roleLabel(me.role);
      }
    }
  }));

  // Reconnection / overflow resync
  _realtimeUnsubs.push(EventBus.on('realtime:replayed', () => {
    refreshChatHeaderSummary();
    refreshEmployeeAlertBadge();
    refreshTaskMentionBadge();
  }));
  _realtimeUnsubs.push(EventBus.on('realtime:overflow', () => {
    refreshChatHeaderSummary();
    refreshEmployeeAlertBadge();
    refreshTaskMentionBadge();
  }));
}

function startChatUnreadWatcher() {
  if (!_chatUnreadWatchersBound) {
    document.addEventListener('visibilitychange', onChatUnreadForeground);
    window.addEventListener('focus', onChatUnreadForeground);
    document.addEventListener('hr-chat-unread-changed', onChatUnreadChanged);
    document.addEventListener('hr-data-mutated', onDataMutated);
    _chatUnreadWatchersBound = true;
  }
  setupRealtimeBusListeners();
  refreshChatHeaderSummary();
  refreshEmployeeAlertBadge();
  refreshTaskMentionBadge();
}

function stopChatUnreadWatcher() {
  if (_chatUnreadWatchersBound) {
    document.removeEventListener('visibilitychange', onChatUnreadForeground);
    window.removeEventListener('focus', onChatUnreadForeground);
    document.removeEventListener('hr-chat-unread-changed', onChatUnreadChanged);
    document.removeEventListener('hr-data-mutated', onDataMutated);
    _chatUnreadWatchersBound = false;
  }
  _realtimeUnsubs.forEach(unsub => { try { unsub(); } catch (_) {} });
  _realtimeUnsubs = [];
  _chatUnreadRequestInFlight = false;
  setChatUnreadBadge(0);
  clearChatAttention();
  document.getElementById('header-chat-button')?.classList.add('hidden');
}

function renderSoundButton() {
  const iconHost = document.getElementById('header-sound-icon');
  const btn = document.getElementById('header-sound-button');
  if (!iconHost || !btn) return;
  const enabled = isSoundEnabled();
  iconHost.innerHTML = icon(enabled ? 'volume2' : 'volumeX', 'sm');
  btn.setAttribute('aria-label', enabled ? 'Đang bật âm thanh thông báo (Bấm để tắt)' : 'Đang tắt âm thanh thông báo (Bấm để bật)');
  btn.setAttribute('title', enabled ? 'Âm thanh thông báo: BẬT (Bấm để tắt)' : 'Âm thanh thông báo: TẮT (Bấm để bật)');
  btn.classList.toggle('header-btn-muted', !enabled);
}

function initApp() {
  normalizeIcons(document);
  setAvatar(document.getElementById('sidebar-av'), me.full_name, me.avatar_color, me.avatar_initials, me.avatar_url);
  document.getElementById('sidebar-name').textContent = me.full_name;
  document.getElementById('sidebar-role').textContent = roleLabel(me.role);
  setAvatar(document.getElementById('header-av'), me.full_name, me.avatar_color, me.avatar_initials, me.avatar_url);
  document.getElementById('sidebar-profile-link').href = `#/users/${me.id}`;
  const bottomProfileLink = document.getElementById('bottom-nav-profile-link');
  if (bottomProfileLink) bottomProfileLink.href = `#/users/${me.id}`;

  // Admin nav visibility
  const isManager = me.role === 'admin' || me.role === 'manager' || isHcnsDepartment(me.department);
  const adminNav = document.getElementById('admin-nav');
  if (!isManager) adminNav.style.display = 'none';
  else adminNav.style.display = '';
  document.getElementById('recruitment-nav-item')?.classList.toggle('hidden', !canAccessRecruitment(me));
  document.getElementById('audit-logs-nav-item')?.classList.toggle('hidden', !canAccessAuditLogs(me));
  document.getElementById('db-admin-nav-item')?.classList.toggle('hidden', me.role !== 'admin');
  const alertButton = document.getElementById('employee-alert-button');
  alertButton?.classList.remove('hidden');
  renderSoundButton();
  refreshEmployeeAlertBadge();
  refreshTaskMentionBadge();
  refreshAnnouncementBadge();
  checkAndShowPendingDecisionPopups();
  if (!realtime.isConnected()) {
    const token = getToken();
    if (token) realtime.connect({ user: me, token });
  }
  startChatUnreadWatcher();
  autoSyncPushSubscription().catch(() => {});
  initCopilot(me);

  // Restore sidebar preference on desktop
  if (isDesktop() && localStorage.getItem('sidebar_collapsed') === '1') {
    appEl.classList.add('sidebar-collapsed');
    document.body.classList.add('sidebar-collapsed');
    document.documentElement.classList.add('sidebar-collapsed');
  }

  if (_appInitialized) {
    route();
    return;
  }
  _appInitialized = true;

  startClock();

  document.getElementById('sidebar-edge-toggle')?.addEventListener('click', toggleSidebar);
  document.getElementById('btn-menu')?.addEventListener('click', toggleSidebar);
  document.getElementById('sidebar-close')?.addEventListener('click', closeMobileSidebar);
  document.getElementById('sidebar-overlay')?.addEventListener('click', closeMobileSidebar);
  document.getElementById('header-av-btn')?.addEventListener('click', () => navigate(`#/users/${me.id}`));
  document.getElementById('sidebar-profile-link')?.addEventListener('click', closeMobileSidebar);
  document.querySelectorAll('.bottom-nav-item').forEach(link => {
    link.addEventListener('click', (e) => {
      closeMobileSidebar();
      const href = link.getAttribute('href');
      if (href) {
        e.preventDefault();
        navigate(href);
      }
    });
  });
  document.addEventListener('hr-avatar-updated', event => {
    const { userId, url } = event.detail || {};
    if (Number(userId) !== Number(me?.id)) return;
    me.avatar_url = url || '';
    setAvatar(document.getElementById('sidebar-av'), me.full_name, me.avatar_color, me.avatar_initials, me.avatar_url);
    setAvatar(document.getElementById('header-av'), me.full_name, me.avatar_color, me.avatar_initials, me.avatar_url);
  });
  document.addEventListener('task-mentions-read', refreshTaskMentionBadge);
  document.getElementById('header-sound-button')?.addEventListener('click', () => {
    const next = toggleSound();
    renderSoundButton();
    toast(next ? 'Đã bật âm thanh thông báo' : 'Đã tắt âm thanh thông báo', 'info');
  });
  document.addEventListener('hr-sound-toggled', renderSoundButton);
  document.getElementById('employee-alert-button')?.addEventListener('click', () => navigate('#/notifications'));
  document.getElementById('header-chat-button')?.addEventListener('click', () => navigate('#/chat'));
  document.getElementById('header-chat-attention')?.addEventListener('click', event => {
    const chip = event.target.closest('.header-attention-chip:not(.hidden)');
    if (!chip?.dataset.conversationId || !chip.dataset.messageId) return;
    navigate(`#/chat/${chip.dataset.conversationId}/${chip.dataset.messageId}`);
  });

  document.querySelectorAll('.nav-item[data-nav]').forEach(link => {
    link.addEventListener('click', closeMobileSidebar);
  });

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) {
      const target = e.target;
      const isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (!isInput) {
        e.preventDefault();
        toggleSidebar();
      }
    }
  });

  // Mobile virtual keyboard detection (hides bottom nav bar only when virtual keyboard is active on mobile)
  if (window.visualViewport) {
    let initialViewportH = window.visualViewport.height;
    let _kbRaf = false;
    window.visualViewport.addEventListener('resize', () => {
      if (window.innerWidth >= 768) {
        if (document.body.classList.contains('keyboard-open')) {
          document.body.classList.remove('keyboard-open');
        }
        return;
      }
      if (!_kbRaf) {
        _kbRaf = true;
        requestAnimationFrame(() => {
          _kbRaf = false;
          const isKeyboard = window.visualViewport.height < initialViewportH * 0.82;
          document.body.classList.toggle('keyboard-open', isKeyboard);
        });
      }
    });
  }

  document.getElementById('btn-logout').addEventListener('click', async () => {
    try { await api.logout(); } catch(_) {}
    realtime.disconnect();
    stopChatUnreadWatcher();
    await setToken(null);
    me = null;
    // Clear all caches on logout
    clearCache();
    resetCopilot();
    _destroyAllViews();
    _appInitialized = false;
    document.documentElement?.classList?.remove('has-auth-token');
    appEl.classList.add('hidden');
    loginScreen.classList.remove('hidden');
    loginUser.value = '';
    loginPw.value = '';
  });

  document.getElementById('btn-change-pw').addEventListener('click', () => {
    closeMobileSidebar();
    navigate('#/settings');
  });

  document.getElementById('modal-close').addEventListener('click', closeModal);

  window.addEventListener('hashchange', route);
  route();
}

export function normalizeIcons(root = document) {
  renderDataIcons(root);
}

if (typeof window !== 'undefined') {
  window.normalizeIcons = normalizeIcons;
}

function renderDataIcons(root = document) {
  if (!root) return;
  const nodes = [];
  if (root.nodeType === 1 && root.matches?.('[data-icon]')) nodes.push(root);
  if (root.querySelectorAll) nodes.push(...root.querySelectorAll('[data-icon]'));
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    if (el.dataset.iconRendered === '1') continue;
    const size = el.dataset.iconSize || (el.classList?.contains('nav-icon') ? 'lg' : 'sm');
    el.innerHTML = icon(el.dataset.icon, size);
    el.dataset.iconRendered = '1';
  }
}

function syncBottomNav(hash, path, segments) {
  const isSelfProfile = path === 'users' && segments[1] && String(segments[1]) === String(me?.id);
  let activeNav = '';
  if (path === 'dashboard') activeNav = 'dashboard';
  else if (path === 'attendance') activeNav = 'attendance';
  else if (path === 'notifications') activeNav = 'notifications';
  else if (isSelfProfile) activeNav = 'profile';
  else if (path === 'users') activeNav = 'users';

  document.querySelectorAll('.bottom-nav-item[data-bottom-nav]').forEach(item => {
    item.classList.toggle('active', item.dataset.bottomNav === activeNav);
  });
}

// ════════════════════════════════════════════════
//  ROUTER  (DOM-level view cache)
// ════════════════════════════════════════════════
async function route() {
  const routeGeneration = ++_routeGeneration;
  const hash = location.hash || '#/dashboard';
  const routeKey = hash.replace('#/', '').replace(/^\/+|\/+$/g, '') || 'dashboard';
  const segments = routeKey.split('/').filter(Boolean);
  const path = segments[0] || 'dashboard';

  if (isPublicApplyRoute()) {
    await mountPublicApply();
    return;
  }
  unmountPublicApply();
  if (me) {
    appEl?.classList.remove('hidden');
    loginScreen?.classList.add('hidden');
  }

  if (me && me.must_change_password && path !== 'settings') {
    toast('Bạn phải đổi mật khẩu mặc định trước khi sử dụng hệ thống', 'warning');
    location.hash = '#/settings';
    return;
  }

  if (path === 'departments' || path === 'campaigns') {
    location.hash = '#/dashboard';
    return;
  }

  if (path === 'recruitment' && me && !canAccessRecruitment(me)) {
    toast('Bạn không có quyền truy cập phân hệ Tuyển dụng', 'warning');
    location.hash = '#/dashboard';
    return;
  }

  if (path === 'audit-logs' && me && !canAccessAuditLogs(me)) {
    toast('Bạn không có quyền truy cập màn hình Nhật ký kiểm toán', 'warning');
    location.hash = '#/dashboard';
    return;
  }

  // 1. Immediately update active nav state (instant paint for INP < 16ms)
  document.querySelectorAll('.nav-item[data-nav]').forEach(link => {
    link.classList.toggle('active', link.dataset.nav === path);
  });

  // If navigating to chat, immediately dismiss chat glow and mention badge
  if (path === 'chat') {
    const chatLink = document.getElementById('sidebar-chat-link');
    const chatMentionBadge = document.getElementById('sidebar-chat-mention-badge');
    chatLink?.classList.remove('nav-item-glowing');
    chatMentionBadge?.classList.add('hidden');
  }

  syncBottomNav(hash, path, segments);

  try {
    const mod = await getView(path);
    if (routeGeneration !== _routeGeneration) return;

    // Cleanup previous active view
    if (_activeViewCleanup) {
      try { _activeViewCleanup(); } catch (error) { console.warn('View cleanup failed', error); }
    }
    _activeViewCleanup = null;

    // Create and mount the container node for this view
    const viewNode = document.createElement('div');
    viewNode.className = 'view-container';
    viewNode.dataset.view = routeKey;

    // Replace children atomically so viewNode is in document immediately
    contentEl.replaceChildren(viewNode);
    _activeViewNode = viewNode;

    const fnName = 'render' + path.split('-').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('');
    if (mod && typeof mod[fnName] === 'function') {
      await mod[fnName](viewNode, me, { hash, routeKey, segments });
      if (routeGeneration !== _routeGeneration) {
        if (viewNode._cleanup) viewNode._cleanup();
        return;
      }
      normalizeIcons(viewNode);
      _activeViewCleanup = viewNode._cleanup || null;
      viewNode._cleanup = null;
    } else {
      viewNode.innerHTML = `<div class="empty-state"><div class="empty-icon">404</div><div class="empty-text">Trang không tìm thấy</div></div>`;
    }
  } catch(e) {
    console.error('Route error:', e);
    const viewNode = document.createElement('div');
    viewNode.className = 'view-container';
    viewNode.dataset.view = routeKey;
    viewNode.innerHTML = emptyHTML('triangleAlert', e.message);

    if (_activeViewCleanup) {
      try { _activeViewCleanup(); } catch (_) {}
    }
    _activeViewCleanup = null;
    contentEl.replaceChildren(viewNode);
    _activeViewNode = viewNode;
  }
}

// Destroy all cached view nodes (e.g. on logout)
function _destroyAllViews() {
  if (_activeViewCleanup) _activeViewCleanup();
  _activeViewCleanup = null;
  if (_activeViewNode) _activeViewNode.remove();
  _activeViewNode = null;
  contentEl.querySelectorAll(':scope > .view-container').forEach(node => node.remove());
  _currentView = null;
}

// Invalidate a specific view's DOM cache so it re-renders fresh on next visit
export function invalidateView(_name) {
  // Route DOM is not cached: the next hashchange always renders a fresh view.
}

export function navigate(hash) {
  location.hash = hash;
}

// ════════════════════════════════════════════════
//  TASK PANEL
// ════════════════════════════════════════════════
export async function openTaskPanel(taskId) {
  const mod = await getView('taskpanel');
  mod.openPanel(taskId, me);
}

// ════════════════════════════════════════════════
//  SIDEBAR
// ════════════════════════════════════════════════
export function toggleSidebar(e) {
  if (e) {
    e.preventDefault?.();
    e.stopPropagation?.();
  }
  const app = document.getElementById('app') || document.body;
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const isDesktop = window.matchMedia('(min-width: 768px)').matches;

  if (isDesktop) {
    // Desktop: toggle collapsed state
    const isCollapsed = app.classList.toggle('sidebar-collapsed');
    document.body.classList.toggle('sidebar-collapsed', isCollapsed);
    document.documentElement.classList.toggle('sidebar-collapsed', isCollapsed);
    try { localStorage.setItem('sidebar_collapsed', isCollapsed ? '1' : '0'); } catch(_) {}
    sidebar?.classList.remove('open');
    overlay?.classList.remove('active');
  } else {
    // Mobile: toggle open drawer
    app.classList.remove('sidebar-collapsed');
    document.body.classList.remove('sidebar-collapsed');
    document.documentElement.classList.remove('sidebar-collapsed');
    const willOpen = !sidebar?.classList.contains('open');
    if (willOpen) {
      sidebar?.classList.add('open');
      overlay?.classList.add('active');
    } else {
      sidebar?.classList.remove('open');
      overlay?.classList.remove('active');
    }
  }
}

export function openMobileSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const app = document.getElementById('app') || document.body;
  app.classList.remove('sidebar-collapsed');
  document.body.classList.remove('sidebar-collapsed');
  document.documentElement.classList.remove('sidebar-collapsed');
  sidebar?.classList.add('open');
  overlay?.classList.add('active');
}

export function closeMobileSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  sidebar?.classList.remove('open');
  overlay?.classList.remove('active');
}

window.addEventListener('resize', () => {
  const app = document.getElementById('app');
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  if (window.innerWidth >= 768) {
    sidebar?.classList.remove('open');
    overlay?.classList.remove('active');
    const isCollapsed = localStorage.getItem('sidebar_collapsed') === '1';
    app?.classList.toggle('sidebar-collapsed', isCollapsed);
    document.body.classList.toggle('sidebar-collapsed', isCollapsed);
    document.documentElement.classList.toggle('sidebar-collapsed', isCollapsed);
  } else {
    app?.classList.remove('sidebar-collapsed');
    document.body.classList.remove('sidebar-collapsed');
    document.documentElement.classList.remove('sidebar-collapsed');
  }
});

window.toggleSidebar = toggleSidebar;
window.closeMobileSidebar = closeMobileSidebar;
window.openMobileSidebar = openMobileSidebar;

// ════════════════════════════════════════════════
//  CLOCK
// ════════════════════════════════════════════════
function startClock() {
  const dateEl  = document.getElementById('header-date');
  const clockEl = document.getElementById('header-clock');
  function tick() {
    const now = new Date();
    if (dateEl)  dateEl.textContent  = now.toLocaleDateString('vi-VN', { weekday:'short', day:'2-digit', month:'2-digit', year:'numeric' });
    if (clockEl) clockEl.textContent = now.toLocaleTimeString('vi-VN', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
  }
  tick();
  setInterval(tick, 1000);
}


// ════════════════════════════════════════════════
//  START
// ════════════════════════════════════════════════
window.addEventListener('hashchange', () => {
  if (!me) {
    if (isPublicApplyRoute()) {
      mountPublicApply();
    } else {
      unmountPublicApply();
      boot();
    }
  }
});
window.onerror = (msg, src, line, col, err) => console.error('APP ERROR:', msg, err);
initNativeShell();
normalizeIcons(document);
boot();

(() => {
'use strict';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
function readSession(key) {
  for (const storage of ['localStorage','sessionStorage']) {
    try {
      const value = window[storage].getItem(key);
      if (value) return value;
    } catch { /* Try the next available storage. */ }
  }
  return '';
}
function saveSession(token) {
  state.token = token;
  for (const storage of ['localStorage','sessionStorage']) {
    try {
      if (token) {
        window[storage].setItem('pw_token', token);
        window[storage].removeItem('pw_signed_out');
      }
      else window[storage].removeItem('pw_token');
    } catch { /* Storage may be unavailable in a restricted browser. */ }
  }
}
window.addEventListener('storage', event => {
  if (event.key === 'pw_token' && !event.newValue && state.token) logout(false);
});
const state = {
  token: readSession('pw_token') || '',
  user: null,
  stores: [],
  docs: [],
  selectedStore: null
};

const isAdmin = () => state.user?.role === 'SUPER_ADMIN';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));
const idOf = x => x?.id ?? x?._id ?? x?.storeId ?? null;
const fmt = v => v ? new Date(v).toLocaleDateString('en-US', {
  month:'short', day:'2-digit', year:'numeric', timeZone:'UTC'
}) : '—';

function toast(message, bad = false) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.className = `toast show${bad ? ' toast-error' : ''}`;
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => { el.className = 'toast'; }, 4000);
}

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const token = state.token;
  const request = () => fetch(url, { cache:'no-store', ...options, headers });
  let response = await request();
  // Recheck read-only startup requests once on a transient server failure.
  if (token && ['/api/auth/me','/api/stores'].includes(url) && !options.method &&
      (response.status === 401 || response.status >= 500)) {
    await new Promise(resolve => setTimeout(resolve, 500));
    if (token !== state.token) throw new Error('Session changed.');
    response = await request();
  }
  if (token !== state.token) throw new Error('Session changed.');
  if (response.status === 401 && (token || url === '/api/auth/me')) {
    if (!token) showLogin(); else logout(false);
    throw new Error('Your session expired. Please sign in again.');
  }
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : null;
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
  return data ?? response;
}

function showLogin() {
  $('#sessionView').classList.add('hidden');
  $('#loginView')?.classList.remove('hidden');
  $('#appView')?.classList.add('hidden');
}
function showApp() {
  $('#sessionView').classList.add('hidden');
  $('#loginView')?.classList.add('hidden');
  $('#appView')?.classList.remove('hidden');
}
function logout(showMessage = true) {
  if (showMessage) {
    // An offline sign-out must also prevent cookie restoration on this device.
    for (const storage of ['localStorage','sessionStorage']) {
      try { window[storage].setItem('pw_signed_out','1'); } catch {}
    }
    fetch('/api/auth/logout', {method:'POST', keepalive:true}).catch(() => {});
  }
  try { sessionStorage.removeItem('pw_page'); } catch {}
  $('#recentReports').replaceChildren();
  $('#reportSummary').textContent = 'Loading reports…';
  saveSession('');

  $('#uploadDate').value = '';
  $('#uploadSearch').value = '';
  state.user = null;
  state.stores = [];
  state.docs = [];
  state.selectedStore = null;
  $('#modalBackdrop').classList.add('hidden');
  $('#homeUploads').replaceChildren();
  $('#allUploads').replaceChildren();

  $('#dailyUploadForm').classList.remove('hidden');
  for (const form of [$('#loginForm'), $('#dailyUploadForm'), $('#otherUploadForm')]) form.reset();
  showLogin();
  if (showMessage) toast('Signed out.');
}

function closeMobileMenu() {
  $('#sidebar')?.classList.remove('open');
  $('#sidebarBackdrop')?.classList.remove('show');
  $('#sidebarToggle')?.setAttribute('aria-expanded', 'false');
}
function toggleMobileMenu() {
  const open = $('#sidebar')?.classList.toggle('open') || false;
  $('#sidebarBackdrop')?.classList.toggle('show', open);
  $('#sidebarToggle')?.setAttribute('aria-expanded', String(open));
}

function restorePage() {
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem('pw_page')); } catch {}
  if (!saved || saved.user !== state.user.id) return 'home';
  if (saved.page === 'uploads') return 'uploads';
  if (!isAdmin()) return 'home';
  if (saved.page === 'stores') return 'stores';
  if (saved.page === 'store-detail') {
    state.selectedStore = state.stores.find(store => idOf(store) === saved.store);
    if (state.selectedStore) return 'store-detail';
  }
  return 'home';
}

function nav(page) {
  if (!state.user) return;
  if (!isAdmin() && ['stores','store-detail'].includes(page)) page = 'home';
  try {
    sessionStorage.setItem('pw_page', JSON.stringify({
      user:state.user.id, page, store:idOf(state.selectedStore)
    }));
  } catch { /* Navigation still works without tab storage. */ }
  $$('.page').forEach(el => el.classList.toggle('active', el.id === `page-${page}`));
  $$('.nav-item,.mobile-nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.page === (page === 'store-detail' ? 'stores' : page));
  });
  closeMobileMenu();
  const crumb = $('#crumb');
  if (crumb) crumb.textContent = page === 'store-detail' ? 'Store details' : page[0].toUpperCase() + page.slice(1);
  if (page === 'home') loadHome();
  if (page === 'stores') loadStores();
  if (page === 'uploads') loadUploads();
  if (page === 'store-detail') loadStoreDetail().catch(e => toast(e.message, true));
}

async function enter(user) {
  if (!user) throw new Error('Login response did not include a user.');
  state.user = user;
  $('#userName').textContent = user.name || 'User';
  $('#userRole').textContent = isAdmin() ? 'Super Admin' : 'Store Manager';
  $('#userAvatar').textContent = (user.name || 'U').charAt(0).toUpperCase();
  $$('[data-admin],.admin-only').forEach(el => el.classList.toggle('hidden', !isAdmin()));
  $('#reportPanel').classList.toggle('hidden', isAdmin());
  $('#managerPanel').classList.toggle('hidden', isAdmin());
  $('#adminHome').classList.toggle('hidden', !isAdmin());
  $('#recentHeading').textContent = isAdmin() ? 'Recent store uploads' : 'Other files';
  $('#recentHeading + p').textContent = isAdmin() ? 'Dates are shown beside each upload.' : 'Newest dates first';
  $('#welcomeTitle').textContent = `Welcome, ${(user.name || 'User').split(' ')[0]}`;
  const stores = await api('/api/stores');
  state.stores = Array.isArray(stores) ? stores : [];
  for (const input of $$('.upload-panel input[type=date]')) input.value = localDay();
  nav(restorePage());
  showApp();
}

async function login(email, password) {
  const result = await api('/api/auth/login', {
    method:'POST',
    body:JSON.stringify({ email, password })
  });
  saveSession(result.token);
  $('#loginView').classList.add('hidden');
  await restoreSession(result.user);
}

function fileRow(doc) {
  const fileId = idOf(doc);
  return `<div class="upload-row">
    <div class="file-thumb">${doc.mimeType?.startsWith('image/') ? '▧' : '▤'}</div>
    <div class="file-info"><strong>${esc(doc.originalName || doc.title || 'Uploaded file')}</strong>
    <span>${esc(doc.store?.name || 'Your store')} · ${fmt(doc.documentDate || doc.createdAt)}</span></div>
    <button type="button" class="row-action" data-preview="${esc(fileId)}">View</button>
    <button type="button" class="row-action" data-download="${esc(fileId)}">↓</button>
    ${isAdmin() ? `<button type="button" class="row-action" data-edit-file="${esc(fileId)}">Edit</button><button type="button" class="row-action danger-action" data-delete-file="${esc(fileId)}">Delete</button>` : ''}
  </div>`;
}

let homeRequest = 0;
async function loadHome() {
  const request = ++homeRequest;
  try {
    const docs = await api('/api/documents');
    if (request !== homeRequest) return;
    if (!Array.isArray(docs)) throw new Error('Unable to load reports.');
    state.docs = docs;
    if (!isAdmin()) {
      const store = state.stores.find(s => idOf(s) === state.user.storeId);
      const recent = { missed:0, limit:4 };
      $('#recentReports').innerHTML = reportRows(docs, '', '', store, recent) ||
        '<div class="empty-state">No active report dates.</div>';
      $('#reportSummary').textContent = recent.missed
        ? `${recent.missed} missed ${recent.missed === 1 ? 'day' : 'days'} · Upload anytime`
        : 'No missed days';
      $('#homeUploads').innerHTML = docs.filter(d => d.category !== 'DAILY_REPORT')
        .slice(0,10).map(fileRow).join('') || '<div class="empty-state">No other files yet.</div>';
    } else {
      $('#homeUploads').innerHTML = docs.slice(0,10).map(fileRow).join('') || '<div class="empty-state">No uploads yet.</div>';
      $('#adminStoreCount').textContent = state.stores.length;
      $('#adminFileCount').textContent = state.docs.length;
      const drive = await api('/api/drive/status');
      $('#driveStatus').textContent = drive.connected
        ? `Connected${drive.email ? ` as ${drive.email}` : ''}`
        : 'Not connected — connect the Google account for monthly workbooks.';
      $('#connectDrive').textContent = drive.connected ? 'Reconnect Google Drive' : 'Connect Google Drive';
      await loadUsers();
    }
  } catch (e) {
    if (request !== homeRequest) return;
    if (!isAdmin()) $('#reportSummary').textContent = 'Could not refresh reports. Tap Home to retry.';
    toast(e.message, true);
  }
}

// Store directory and store detail
async function loadStores() {
  try {
    const result = await api('/api/stores');
    state.stores = Array.isArray(result) ? result : [];
    renderStores();
  } catch (e) { toast(e.message, true); }
}
function renderStores() {
  const host = $('#storeCards');
  if (!host) return;
  const query = ($('#storeSearch')?.value || '').trim().toLowerCase();
  const matches = state.stores.filter(s => String(s.name || '').toLowerCase().includes(query));
  host.innerHTML = matches.length ? matches.map(store => {
    const storeId = idOf(store);
    return `<div class="store-card-wrap"><button type="button" class="store-card" data-open-store="${esc(storeId)}">
      <span class="store-card-icon">▣</span>
      <span class="store-card-text"><strong>${esc(store.name || 'Unnamed store')}</strong>
      <small>${Number(store._count?.documents || 0)} uploaded files · ${store.active === false ? 'Inactive' : 'Active'}</small></span>
      <span class="store-card-arrow">→</span>
    </button><div class="admin-card-actions"><button type="button" class="row-action" data-edit-store="${esc(storeId)}">Edit</button><button type="button" class="row-action" data-toggle-store="${esc(storeId)}" data-active="${store.active !== false}">${store.active === false ? 'Activate' : 'Deactivate'}</button><button type="button" class="row-action danger-action" data-delete-store="${esc(storeId)}">Delete</button></div></div>`;
  }).join('') : '<div class="empty-state">No stores found.</div>';
}
async function openStore(id) {
  try {
    if (!id) throw new Error('This store has no ID. Check the /api/stores response.');
    let store = state.stores.find(s => String(idOf(s)) === String(id));
    if (!store) {
      const result = await api('/api/stores');
      state.stores = Array.isArray(result) ? result : [];
      store = state.stores.find(s => String(idOf(s)) === String(id));
    }
    if (!store) throw new Error('Store not found. Refresh the store list and try again.');
    state.selectedStore = { ...store, id: String(idOf(store)) };
    nav('store-detail');
  } catch (e) { toast(e.message || 'Could not open this store.', true); }
}
async function loadStoreDetail() {
  const store = state.selectedStore;
  const storeId = idOf(store);
  if (!store || !storeId) throw new Error('Select a valid store first.');
  $('#storeTitle').textContent = store.name || 'Store details';
  const select = $('#monthYear');
  if (!select.options.length) {
    const currentYear = new Date().getFullYear();
    select.innerHTML = Array.from({length:12}, (_,i) => currentYear + 5 - i)
      .map(y => `<option value="${y}" ${y === currentYear ? 'selected' : ''}>${y}${y === currentYear ? ' (Current year)' : ''}</option>`).join('');
  }
  const year = Number(select.value) || new Date().getFullYear();
  const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  $('#monthCards').innerHTML = months.map((month,i) =>
    `<button type="button" class="month-card" data-month="${i+1}">
      <span>${month}</span><small>${year}</small><b>Open workbook →</b>
    </button>`).join('');
  const docs = await api(`/api/documents?storeId=${encodeURIComponent(storeId)}`);
  $('#storeUploads').innerHTML = reportRows(docs, '', '', store) ||
    '<div class="empty-state">No files uploaded for this store yet.</div>';
}

// Backend currently exposes GET /api/stores/:id/monthly.xlsx.
// It returns a Google Drive webViewLink for the generated Excel workbook.
async function openMonth(month) {
  try {
    const storeId = idOf(state.selectedStore);
    if (!storeId) throw new Error('Select a store before opening a month.');
    const year = Number($('#monthYear').value) || new Date().getFullYear();
    const monthNumber = Number(month);
    if (!Number.isInteger(monthNumber) || monthNumber < 1 || monthNumber > 12) {
      throw new Error('Invalid month selected.');
    }
    const result = await api(`/api/stores/${encodeURIComponent(storeId)}/monthly.xlsx?year=${year}&month=${monthNumber}`);
    const target = result.webViewLink || result.url;
    if (!target) throw new Error(result.error || 'The server did not return a Google Drive workbook link.');
    window.open(target, '_blank', 'noopener');
  } catch (e) { toast(e.message || 'Could not open the monthly workbook.', true); }
}

// Modal helpers
function openModal(title, fields, submit, action = 'Save') {
  $('#modalSubmit').textContent = action;
  let submitting = false;
  $('#modalTitle').textContent = title;
  $('#modalFields').innerHTML = fields;
  $('#modalError').textContent = '';
  $('#modalBackdrop').classList.remove('hidden');
  $('#modalForm').onsubmit = async event => {
    event.preventDefault();
    if (submitting) return;
    submitting = true;
    const button = $('#modalSubmit');
    button.disabled = true;
    try {
      await submit(new FormData(event.currentTarget));
      $('#modalBackdrop').classList.add('hidden');
    } catch (e) {
      $('#modalError').textContent = e.message;
    } finally { submitting = false; button.disabled = false; }
  };
}
function addStore() {
  openModal('Add a store',
    '<label class="full-field">Store name<input name="name" required placeholder="Enter store name"></label>',
    async form => {
      await api('/api/stores', { method:'POST', body:JSON.stringify({name:form.get('name')}) });
      await loadStores();
      toast('Store added.');
    });
}
async function loadUsers() {
  if (!isAdmin() || !$('#adminUsers')) return;
  try {
    const users = await api('/api/users');
    $('#adminUsers').innerHTML = users.map(user => `<div class="upload-row"><div class="file-thumb">${esc((user.name||'U').slice(0,1).toUpperCase())}</div><div class="file-info"><strong>${esc(user.name)}</strong><span>${esc(user.email)} · ${esc(user.role)} · ${user.active ? 'Active' : 'Inactive'}${user.store?.name ? ` · ${esc(user.store.name)}` : ''}</span></div><button type="button" class="row-action" data-edit-user="${esc(user.id)}">Edit</button><button type="button" class="row-action" data-toggle-user="${esc(user.id)}" data-active="${user.active}">${user.active ? 'Deactivate' : 'Activate'}</button><button type="button" class="row-action danger-action" data-delete-user="${esc(user.id)}">Delete</button></div>`).join('') || '<div class="empty-state">No users found.</div>';
  } catch(e) { $('#adminUsers').innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; }
}
async function editUser(id) {
  const users=await api('/api/users'); const user=users.find(u=>String(u.id)===String(id)); if(!user)return toast('User not found.',true);
  const options=state.stores.map(s=>`<option value="${esc(idOf(s))}" ${user.storeId===idOf(s)?'selected':''}>${esc(s.name)}</option>`).join('');
  openModal('Edit user',`<label class="full-field">Name<input name="name" required value="${esc(user.name)}"></label><label class="full-field">Email<input name="email" type="email" required value="${esc(user.email)}"></label><label class="full-field">Role<select name="role"><option value="STORE_MANAGER" ${user.role==='STORE_MANAGER'?'selected':''}>Store manager</option><option value="SUPER_ADMIN" ${user.role==='SUPER_ADMIN'?'selected':''}>Super admin</option></select></label><label class="full-field">Assigned store<select name="storeId"><option value="">No store</option>${options}</select></label><label class="full-field">New password (optional, 10+ characters)<input name="password" type="password" minlength="10"></label>`,async form=>{const body=Object.fromEntries(form.entries());if(!body.password)delete body.password;await api(`/api/users/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify(body)});await loadUsers();toast('User updated.');});
}
async function toggleUser(id, active) {
  const users=await api('/api/users');const user=users.find(u=>String(u.id)===String(id));if(!user)return;
  const action=active?'deactivate':'activate';if(!confirm(`${action} ${user.name}'s account?`))return;
  try{await api(`/api/users/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify({active:!active})});await loadUsers();toast(`User ${action}d.`);}catch(e){toast(e.message,true);}
}
async function deleteUser(id) {
  const users=await api('/api/users');const user=users.find(u=>String(u.id)===String(id));if(!user)return;
  if(!confirm(`Permanently delete user ${user.name} (${user.email})? This cannot be undone.`))return;
  try{await api(`/api/users/${encodeURIComponent(id)}`,{method:'DELETE'});await loadUsers();toast('User deleted.');}catch(e){toast(e.message,true);}
}

async function editStore(id) {
  const store = state.stores.find(s => String(idOf(s)) === String(id));
  if (!store) return toast('Store not found. Refresh and try again.', true);
  openModal('Edit store', `<label class="full-field">Store name<input name="name" required value="${esc(store.name)}"></label>`, async form => {
    await api(`/api/stores/${encodeURIComponent(id)}`, {method:'PATCH', body:JSON.stringify({name:form.get('name')})});
    await loadStores(); toast('Store updated.');
  });
}
async function toggleStore(id, active) {
  const store = state.stores.find(s => String(idOf(s)) === String(id));
  if (!store) return;
  const action = active ? 'deactivate' : 'activate';
  if (!confirm(`${action.toUpperCase()} "${store.name}"? ${active ? 'Managers will no longer be able to use this store.' : 'This store will become active again.'}`)) return;
  try { await api(`/api/stores/${encodeURIComponent(id)}`, {method:'PATCH',body:JSON.stringify({active:!active})}); await loadStores(); toast(`Store ${action}d.`); }
  catch(e) { toast(e.message,true); }
}
async function deleteStore(id) {
  const store = state.stores.find(s => String(idOf(s)) === String(id));
  if (!store) return;
  if (!confirm(`PERMANENTLY DELETE "${store.name}"? This also deletes its uploaded file records and stored files, monthly slip entries, and deactivates its manager accounts. This cannot be undone. Continue?`)) return;
  if (!confirm(`Final confirmation: permanently delete ${store.name}?`)) return;
  try { const result=await api(`/api/stores/${encodeURIComponent(id)}`,{method:'DELETE'}); await loadStores(); toast(`Store deleted. ${result.deletedDocuments || 0} file records removed.`); }
  catch(e) { toast(e.message,true); }
}
async function editFile(id) {
  const docs = await api('/api/documents');
  const doc = docs.find(d => String(idOf(d)) === String(id));
  if (!doc) return toast('File not found.', true);
  openModal('Edit uploaded file', `<label class="full-field">Title<input name="title" value="${esc(doc.title || '')}" required></label><label class="full-field">File name<input name="originalName" value="${esc(doc.originalName || '')}"></label><label class="full-field">Reference number<input name="referenceNumber" value="${esc(doc.referenceNumber || '')}"></label><label class="full-field">Financial year<input name="financialYear" value="${esc(doc.financialYear || '')}"></label><label class="full-field">Amount<input name="amount" type="number" step="0.01" value="${esc(doc.amount ?? '')}"></label><label class="full-field">Currency<input name="currency" value="${esc(doc.currency || 'INR')}"></label><label class="full-field">Notes<textarea name="notes">${esc(doc.notes || '')}</textarea></label><label class="full-field">Status<select name="status">${['DRAFT','SUBMITTED','APPROVED','REJECTED','CORRECTION_REQUESTED','ARCHIVED'].map(x=>`<option ${doc.status===x?'selected':''}>${x}</option>`).join('')}</select></label>`, async form => {
    const body=Object.fromEntries(form.entries()); await api(`/api/documents/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify(body)}); await loadUploads(); if(state.selectedStore) await loadStoreDetail(); toast('File details updated.');
  });
}
async function deleteFile(id) {
  const docs=await api('/api/documents'); const doc=docs.find(d=>String(idOf(d))===String(id));
  if(!doc)return toast('File not found.',true);
  if(!confirm(`Permanently delete "${doc.originalName || doc.title}"? The uploaded file and its record will be removed. This cannot be undone.`))return;
  try{await api(`/api/documents/${encodeURIComponent(id)}`,{method:'DELETE'});await loadUploads();await loadHome();if(state.selectedStore)await loadStoreDetail();toast('File deleted.');}catch(e){toast(e.message,true);}
}

function createManager() {
  if (!state.stores.length) { toast('Add a store before creating a manager login.', true); return; }
  const options = state.stores.map(s => `<option value="${esc(idOf(s))}">${esc(s.name)}</option>`).join('');
  openModal('Create store login', `
    <label class="full-field">Manager display name<input name="name" required></label>
    <label class="full-field">Email address<input name="email" type="email" required></label>
    <label class="full-field">Temporary password (10+ characters)<input name="password" type="password" minlength="10" required></label>
    <label class="full-field">Assigned store<select name="storeId" required>${options}</select></label>`,
    async form => {
      await api('/api/users', { method:'POST', body:JSON.stringify({
        name:form.get('name'), email:form.get('email'), password:form.get('password'),
        role:'STORE_MANAGER', storeId:form.get('storeId')
      })});
      toast('Store login created.');
    });
}

// Use local calendar dates for the device and UTC keys for stored date-only fields.
function localDay(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'),
    String(date.getDate()).padStart(2,'0')].join('-');
}

// Android may suspend timers while the WebView is in the background.
let calendarDay = localDay();
function checkCalendarDay() {
  const today = localDay();
  if (today === calendarDay || document.hidden) return;
  const previous = calendarDay;
  calendarDay = today;
  if (!state.user || isAdmin() || $('#appView').classList.contains('hidden')) return;
  for (const form of [$('#dailyUploadForm'), $('#otherUploadForm')]) {
    const input = form.elements.documentDate;
    if (input.value === previous && !form.elements.file.files.length) input.value = today;
  }
  if ($('#page-home').classList.contains('active')) loadHome();
  if ($('#page-uploads').classList.contains('active')) loadUploads();
}
document.addEventListener('visibilitychange', checkCalendarDay);
window.setInterval(checkCalendarDay, 30000);

function reportDate(day, options = {day:'numeric', month:'short', year:'numeric'}) {
  return new Date(day).toLocaleDateString('en-GB', {...options, timeZone:'UTC'});
}

function reportRows(docs, date = '', search = '', store = state.stores.find(s => idOf(s) === state.user.storeId), recent = null) {
  const storeId = idOf(store) || state.user.storeId;
  const storeName = store?.name || docs[0]?.store?.name || '';
  const query = search.trim().toLowerCase();
  const matches = (...values) => !query || values.some(v => String(v || '').toLowerCase().includes(query));
  const byDay = new Map();
  const bucket = day => {
    if (!byDay.has(day)) byDay.set(day, {daily:[], other:[]});
    return byDay.get(day);
  };
  for (const doc of docs) {
    const day = doc.documentDate?.slice(0,10) || localDay(new Date(doc.createdAt));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const daily = doc.category === 'DAILY_REPORT' && (!doc.storeId || doc.storeId === storeId);
    bucket(day)[daily ? 'daily' : 'other'].push(doc);
  }
  // Imported reports can predate store registration. Use the earliest known day.
  const starts = [...byDay.keys()];
  if (store?.createdAt && Number.isFinite(Date.parse(store.createdAt))) starts.push(localDay(new Date(store.createdAt)));
  const today = localDay();
  const first = starts.sort()[0] || today;
  const track = storeId && store?.active !== false && first;
  if (track && !isAdmin()) bucket(today);
  for (let t = Date.parse(today)-86400000; track && t >= Date.parse(first); t -= 86400000) {
    const day = new Date(t).toISOString().slice(0,10);
    if (recent && !byDay.get(day)?.daily.length) recent.missed++;
    if (!date || date === day) bucket(day);
  }
  let days = [...byDay.keys()].sort().reverse().filter(day => !date || day === date);
  if (recent) days = days.filter(day => day <= today).slice(0, recent.limit);
  return days.map(day => {
    const {daily, other} = byDay.get(day);
    const weekday = new Date(day).toLocaleDateString('en-US',{weekday:'long',timeZone:'UTC'});
    const due = day === today && !isAdmin();
    const status = daily.length ? 'Uploaded' : due ? 'Due today' : 'Missed';
    const label = reportDate(day);
    const row = doc => `<div class="upload-row day-row ${doc ? 'complete' : due ? 'due' : 'missed'}" data-day="${day}">
      <div class="file-info"><strong>${label}</strong><span>${due ? 'Today' : weekday}</span></div>
      <span class="day-status">${status}</span>
      <div class="day-actions">${doc ?
        `<button class="row-action" data-preview="${esc(idOf(doc))}">View</button>
        ${recent ? '' : `<button class="row-action" aria-label="Download for ${label}" data-download="${esc(idOf(doc))}">↓</button>`}` :
        `<button type="button" class="btn btn-small btn-primary" data-gap="${day}" aria-label="Upload for ${label}">Upload</button>`}
      </div></div>`;
    const matchDay = matches(storeName, storeName.replace(/\s+/g,'_'), day, label, fmt(day), weekday, 'Daily Shift Report');
    const report = daily.length
      ? daily.filter(d => matchDay || matches(d.originalName,d.title,status)).map(row).join('')
      : track && day >= first && (day < today || due) && (matchDay || matches(status, due ? '' : 'Missing')) ? row(null) : '';
    if (recent) return report;
    return report + other.filter(d => matches(storeName,day,fmt(day),d.originalName,d.title)).map(fileRow).join('');
  }).join('');
}

document.addEventListener('click', event => {
  const day = event.target.closest('[data-gap]')?.dataset.gap;
  if (!day) return;
  const adminStore = isAdmin() ? state.selectedStore : null;
  if (isAdmin() && (!adminStore || !event.target.closest('#storeUploads'))) return;
  const late = day < localDay();
  const shortDate = reportDate(day, {day:'numeric', month:'short'});
  openModal(late ? 'Upload missed report' : 'Daily Shift Report', `
    ${late ? '<p class="report-note">The report will be saved under the missed date.</p>' : ''}
    <label class="full-field">Report date
    <input readonly value="${reportDate(day, {weekday:'long', day:'numeric', month:'short', year:'numeric'})}"></label>
    <label class="full-field">Report image
    <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required></label>`, async data => {
    data.set('kind','DAILY_SHIFT_REPORT');
    data.set('documentDate',day);
    if (adminStore) data.set('storeId',idOf(adminStore));
    await api('/api/documents', {method:'POST', body:data});
    await loadHome();
    if (adminStore) await loadStoreDetail();
    if ($('#page-uploads').classList.contains('active')) await loadUploads();
    toast(reportDate(day) + ' · Uploaded ✓');
  }, 'Upload for ' + shortDate);
});

// Uploads
function attachUploadForm(form, kind, errorId) {
  if (!form) return;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const file = form.elements.file?.files?.[0];
    if (!file) return;
    const data = new FormData();
    data.append('file', file);
    data.append('kind', kind);
    data.append('documentDate', form.elements.documentDate.value);
    const button = form.querySelector('button');
    const error = $('#' + errorId);
    button.disabled = true;
    if (error) error.textContent = '';
    try {
      await api('/api/documents', { method:'POST', body:data });
      form.reset();
      form.elements.documentDate.value = localDay();
      toast(kind === 'DAILY_SHIFT_REPORT' ? 'Daily Shift Report uploaded.' : 'Other file uploaded.');
      await loadHome();
    } catch (e) {
      if (error) error.textContent = e.message;
      else toast(e.message, true);
    } finally { button.disabled = false; }
  });
}
let uploadRequest = 0;
async function loadUploads() {
  const request = ++uploadRequest;
  try {
    const q = $('#uploadSearch').value || '';
    const date = $('#uploadDate').value;
    // Build the calendar from the full store history before filtering.
    const docs = await api(isAdmin() ? `/api/documents?q=${encodeURIComponent(q)}${date ? `&date=${date}` : ''}` : '/api/documents');
    if (request !== uploadRequest) return;
    $('#allUploads').innerHTML = (!isAdmin() ? reportRows(docs, date, q) : docs.map(fileRow).join('')) ||
      '<div class="empty-state">No matching uploads.</div>';
  } catch (e) { toast(e.message, true); }
}
async function fileAction(id, preview) {
  let tab = null;
  try {
    if (preview) tab = window.open('about:blank', '_blank');
    const response = await fetch(`/api/documents/${encodeURIComponent(id)}/file`, {
      headers:{ Authorization:`Bearer ${state.token}` }
    });
    if (!response.ok) {
      let message = 'Could not open file';
      try { message = (await response.json()).error || message; } catch {}
      throw new Error(message);
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    if (preview && tab) tab.location.href = objectUrl;
    else {
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = preview ? '' : 'paper-work-file';
      if (preview) a.target = '_blank';
      document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
  } catch (e) {
    if (tab) tab.close();
    toast(e.message, true);
  }
}

// All listeners are guarded so a missing optional element cannot stop the app.
function on(selector, event, handler) {
  const element = $(selector);
  if (element) element.addEventListener(event, handler);
}

on('#loginForm','submit',async e => {
  e.preventDefault();
  const form = new FormData(e.currentTarget);
  $('#loginError').textContent = '';
  try { await login(form.get('email'), form.get('password')); }
  catch (error) { $('#loginError').textContent = error.message; }
});
on('#logoutBtn','click',() => logout());
$$('.nav-item,.mobile-nav-item').forEach(button => button.addEventListener('click', () => nav(button.dataset.page)));
on('#sidebarToggle','click',toggleMobileMenu);
on('#allDates','click', () => {
  $('#uploadDate').value = '';
  $('#uploadSearch').value = '';
  nav('uploads');
});
on('#openStoresHome','click',() => nav('stores'));
on('#sidebarBackdrop','click',closeMobileMenu);
$$('[data-go]').forEach(button => button.addEventListener('click',() => nav(button.dataset.go)));
on('#addStoreBtn','click',addStore);
on('#backStores','click',() => nav('stores'));
on('#monthYear','change',() => { if (state.selectedStore) loadStoreDetail().catch(e => toast(e.message,true)); });
on('#closeModal','click',() => $('#modalBackdrop').classList.add('hidden'));
on('#cancelModal','click',() => $('#modalBackdrop').classList.add('hidden'));
on('#storeSearch','input',renderStores);
on('#uploadSearch','input',loadUploads);
on('#uploadDate','change',loadUploads);
on('#createManager','click',createManager);
on('#connectDrive','click',async () => {
  try {
    const result = await api('/api/drive/connect');
    if (!result.url) throw new Error('Google authorization URL was not returned.');
    window.location.href = result.url;
  } catch (e) { toast(e.message,true); }
});
on('#organizeDrive','click',async () => {
  const button = $('#organizeDrive');
  if (!confirm('Organize existing Paper Work files in Google Drive? This moves files into folders but does not change their contents.')) return;
  button.disabled = true;
  try {
    const result = await api('/api/admin/drive/organize-existing', { method:'POST' });
    const detail = `Moved ${result.movedDocuments} uploaded files and ${result.movedWorkbooks} workbooks. ${result.skipped} skipped.`;
    toast(result.errors?.length ? `${detail} ${result.errors.length} items need attention.` : `${detail} Google Drive is organized.`, !!result.errors?.length);
  } catch (e) { toast(e.message,true); }
  finally { button.disabled = false; }
});
attachUploadForm($('#dailyUploadForm'),'DAILY_SHIFT_REPORT','dailyError');
attachUploadForm($('#otherUploadForm'),'OTHER_FILE','otherError');

document.addEventListener('click', event => {
  const deleteUserButton = event.target.closest('[data-delete-user]');
  if (deleteUserButton) { deleteUser(deleteUserButton.dataset.deleteUser); return; }
  const editUserButton = event.target.closest('[data-edit-user]');
  if (editUserButton) { editUser(editUserButton.dataset.editUser); return; }
  const toggleUserButton = event.target.closest('[data-toggle-user]');
  if (toggleUserButton) { toggleUser(toggleUserButton.dataset.toggleUser, toggleUserButton.dataset.active === 'true'); return; }
  const deleteStoreButton = event.target.closest('[data-delete-store]');
  if (deleteStoreButton) { deleteStore(deleteStoreButton.dataset.deleteStore); return; }
  const editStoreButton = event.target.closest('[data-edit-store]');
  if (editStoreButton) { editStore(editStoreButton.dataset.editStore); return; }
  const toggleStoreButton = event.target.closest('[data-toggle-store]');
  if (toggleStoreButton) { toggleStore(toggleStoreButton.dataset.toggleStore, toggleStoreButton.dataset.active === 'true'); return; }
  const deleteFileButton = event.target.closest('[data-delete-file]');
  if (deleteFileButton) { deleteFile(deleteFileButton.dataset.deleteFile); return; }
  const editFileButton = event.target.closest('[data-edit-file]');
  if (editFileButton) { editFile(editFileButton.dataset.editFile); return; }
  const storeButton = event.target.closest('[data-open-store]');
  if (storeButton) { openStore(storeButton.dataset.openStore); return; }
  const monthButton = event.target.closest('[data-month]');
  if (monthButton) { openMonth(monthButton.dataset.month); return; }
  const previewButton = event.target.closest('[data-preview]');
  if (previewButton) { fileAction(previewButton.dataset.preview,true); return; }
  const downloadButton = event.target.closest('[data-download]');
  if (downloadButton) fileAction(downloadButton.dataset.download,false);
});

async function restoreSession(user) {
  if (!state.token && readSession('pw_signed_out')) { showLogin(); return; }
  $('#sessionView').classList.remove('hidden');
  $('#sessionActions').classList.add('hidden');
  $('#sessionStatus').textContent = 'Restoring your workspace…';
  try {
    if (!user) {
      const result = await api('/api/auth/me');

      if (!state.token && result.token) saveSession(result.token);
      if (!state.token) { showLogin(); return; }
      user = result.user || result;
    }
    await enter(user);
  } catch (e) {
    if ($('#sessionView').classList.contains('hidden')) return;
    $('#sessionStatus').textContent = 'Could not open your workspace. Please try again.';
    $('#sessionActions').classList.remove('hidden');
  }
}
on('#retrySession','click', () => restoreSession());
on('#exitSession','click', () => logout());
restoreSession();
})();

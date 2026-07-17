const API = "";

// ---------------------------------------------------------------------------
// tabs
// ---------------------------------------------------------------------------
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('view-' + tab.dataset.tab).classList.add('active');
  });
});

// ---------------------------------------------------------------------------
// shared helpers
// ---------------------------------------------------------------------------
function getLocation(){
  return new Promise((resolve) => {
    navigator.geolocation?.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve({ lat: 17.385 + (Math.random()-0.5)*0.05, lng: 78.4867 + (Math.random()-0.5)*0.05 })
    );
    // if geolocation API itself is unavailable
    if (!navigator.geolocation) {
      resolve({ lat: 17.385 + (Math.random()-0.5)*0.05, lng: 78.4867 + (Math.random()-0.5)*0.05 });
    }
  });
}

function toast(message, kind='default'){
  const stack = document.getElementById('toast-stack');
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function bump(elId){
  const el = document.getElementById(elId);
  el.classList.add('bump');
  setTimeout(() => el.classList.remove('bump'), 300);
}

async function refreshStats(){
  try {
    const res = await fetch(API + "/api/stats");
    const s = await res.json();
    setStat('stat-sos', s.active_sos);
    setStat('stat-requests', s.open_requests);
    setStat('stat-users', s.registered_users);
    setStat('stat-volunteers', s.volunteers);
  } catch(e) { /* stats are cosmetic, fail quietly */ }
}

function setStat(id, value){
  const el = document.getElementById(id);
  if (el.textContent != String(value)) bump(id);
  el.textContent = value;
}

// ---------------------------------------------------------------------------
// SOS
// ---------------------------------------------------------------------------
async function sendSOS(){
  const statusEl = document.getElementById('sos-status');
  statusEl.textContent = "Getting your location...";
  const { lat, lng } = await getLocation();
  await submitSOS(lat, lng);
}

async function submitSOS(lat, lng){
  const statusEl = document.getElementById('sos-status');
  const body = {
    name: document.getElementById('sos-name').value || "Anonymous",
    blood_group: document.getElementById('sos-blood').value,
    disaster_type: document.getElementById('sos-disaster').value,
    emergency_contact: document.getElementById('sos-contact').value || "N/A",
    notes: document.getElementById('sos-notes').value,
    lat, lng
  };
  try {
    const res = await fetch(API + "/api/sos", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify(body)
    });
    const data = await res.json();
    statusEl.textContent = "✅ SOS sent — alert #" + data.alert.id + ". Nearby responders notified.";
  } catch(e){
    statusEl.textContent = "⚠️ Could not reach server: " + e;
  }
}

// ---------------------------------------------------------------------------
// Live feed via WebSocket (SOS + Module 2 events)
// ---------------------------------------------------------------------------
function addFeedItem({ type, title, subtitle, meta }){
  const feed = document.getElementById('feed');
  const empty = feed.querySelector('.empty');
  if (empty) empty.remove();
  const el = document.createElement('div');
  el.className = 'feed-item type-' + type;
  el.innerHTML = `
    <div class="top"><span>${title}</span></div>
    <div class="name">${subtitle}</div>
    <div class="meta">${meta}</div>
  `;
  feed.prepend(el);
  while (feed.children.length > 25) feed.removeChild(feed.lastChild);
}

function connectWS(){
  try {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/dashboard`);
    ws.onmessage = (evt) => {
      const msg = JSON.parse(evt.data);
      handleWSMessage(msg);
    };
    ws.onclose = () => setTimeout(connectWS, 2000);
  } catch(e){ console.warn("WS unavailable", e); }
}

function handleWSMessage(msg){
  if (msg.type === 'new_sos') {
    const a = msg.alert;
    addFeedItem({ type:'sos', title: `#${a.id} · ${a.disaster_type.toUpperCase()}`, subtitle: `🆘 ${a.name}`, meta: `🩸 ${a.blood_group} · ${a.lat.toFixed(3)}, ${a.lng.toFixed(3)}` });
    toast(`New SOS from ${a.name}`, 'sos');
  } else if (msg.type === 'new_user') {
    const u = msg.user;
    addFeedItem({ type:'user', title: `#${u.id} · REGISTERED`, subtitle: `🪪 ${u.name} joined as ${u.role}`, meta: u.org_name ? u.org_name : '' });
    toast(`${u.name} registered as ${u.role}`, 'user');
  } else if (msg.type === 'new_request') {
    const r = msg.request;
    addFeedItem({ type:'request', title: `#${r.id} · ${r.urgency.toUpperCase()} REQUEST`, subtitle: `📦 ${r.resource_type} × ${r.quantity}`, meta: `requested by ${r.requester_name}` });
    toast(`${r.requester_name} needs ${r.resource_type}`, 'default');
  } else if (msg.type === 'new_offer') {
    const o = msg.offer;
    addFeedItem({ type:'offer', title: `#${msg.request_id} · OFFER`, subtitle: `🤝 ${o.helper_name} (${o.role}) is helping`, meta: `contact: ${o.contact}` });
    toast(`${o.helper_name} offered to help`, 'offer');
  } else if (msg.type === 'request_fulfilled') {
    toast(`Request #${msg.request_id} fulfilled ✅`, 'offer');
  }

  // keep marketplace list + header stats in sync with any live event
  if (['new_request','new_offer','request_fulfilled'].includes(msg.type)) renderRequests();
  refreshStats();
}

connectWS();

// load existing SOS alerts into the feed on page load
fetch(API + "/api/sos").then(r => r.json()).then(d => {
  d.alerts.slice(0, 10).reverse().forEach(a => {
    addFeedItem({ type:'sos', title: `#${a.id} · ${a.disaster_type.toUpperCase()}`, subtitle: `🆘 ${a.name}`, meta: `🩸 ${a.blood_group} · ${a.lat.toFixed(3)}, ${a.lng.toFixed(3)}` });
  });
});
refreshStats();
setInterval(refreshStats, 15000);

// ---------------------------------------------------------------------------
// Module 2: Registration
// ---------------------------------------------------------------------------
const ROLE_ICONS = {
  "Citizen": "🧑", "Volunteer": "🙋", "NGO": "🏛️", "Government Official": "🏢",
  "Medical Team": "⚕️", "Police": "👮", "Fire Department": "🚒",
};
let selectedRole = null;

function renderRoleGrid(){
  const grid = document.getElementById('role-grid');
  grid.innerHTML = Object.entries(ROLE_ICONS).map(([role, icon]) => `
    <div class="role-card" data-role="${role}" onclick="selectRole('${role}')">
      <span class="icon">${icon}</span>
      <span class="label">${role}</span>
    </div>
  `).join('');
}

function selectRole(role){
  selectedRole = role;
  document.querySelectorAll('.role-card').forEach(c => c.classList.toggle('selected', c.dataset.role === role));
  document.getElementById('reg-org-wrap').style.display = (role === 'NGO' || role === 'Government Official') ? 'block' : 'none';
}

async function registerUser(){
  const statusEl = document.getElementById('reg-status');
  if (!selectedRole){ statusEl.textContent = "⚠️ Pick a role first."; return; }
  const name = document.getElementById('reg-name').value;
  if (!name){ statusEl.textContent = "⚠️ Enter your name."; return; }

  statusEl.textContent = "Getting your location...";
  const { lat, lng } = await getLocation();

  const body = {
    name, role: selectedRole,
    phone: document.getElementById('reg-phone').value || "N/A",
    org_name: document.getElementById('reg-org').value || "",
    lat, lng
  };

  try {
    const res = await fetch(API + "/api/register", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify(body)
    });
    const data = await res.json();
    statusEl.textContent = `✅ Registered as ${selectedRole} — welcome aboard, ${name}.`;
  } catch(e){
    statusEl.textContent = "⚠️ Could not reach server: " + e;
  }
}

renderRoleGrid();

// ---------------------------------------------------------------------------
// Module 2: Resource Marketplace
// ---------------------------------------------------------------------------
const RESOURCE_ICONS = {
  "Food": "🍚", "Medicine": "💊", "Blankets": "🧣", "Generators": "🔌", "Power Banks": "🔋",
  "Boats": "🚤", "Blood": "🩸", "Ambulance": "🚑", "Water": "💧", "Rescue Equipment": "🧰",
};
let selectedResource = null;
let selectedUrgency = "Medium";

function renderResourceGrid(){
  const grid = document.getElementById('resource-grid');
  grid.innerHTML = Object.entries(RESOURCE_ICONS).map(([type, icon]) => `
    <div class="resource-card" data-type="${type}" onclick="selectResourceType('${type}')">
      <span class="icon">${icon}</span>
      <span>${type}</span>
    </div>
  `).join('');
}

function selectResourceType(type){
  selectedResource = type;
  document.querySelectorAll('.resource-card').forEach(c => c.classList.toggle('selected', c.dataset.type === type));
}

document.getElementById('urgency-picker').addEventListener('click', (e) => {
  const opt = e.target.closest('.urgency-opt');
  if (!opt) return;
  selectedUrgency = opt.dataset.val;
  document.querySelectorAll('.urgency-opt').forEach(o => o.classList.remove('active'));
  opt.classList.add('active');
});

async function requestResource(){
  const statusEl = document.getElementById('res-status');
  if (!selectedResource){ statusEl.textContent = "⚠️ Pick a resource type first."; return; }
  const requester_name = document.getElementById('res-name').value || "Anonymous";

  statusEl.textContent = "Getting your location...";
  const { lat, lng } = await getLocation();

  const body = {
    requester_name,
    resource_type: selectedResource,
    quantity: document.getElementById('res-qty').value || "1",
    urgency: selectedUrgency,
    notes: document.getElementById('res-notes').value,
    lat, lng
  };

  try {
    const res = await fetch(API + "/api/resource-requests", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify(body)
    });
    const data = await res.json();
    statusEl.textContent = `✅ Request posted — #${data.request.id}. Nearby responders can now offer help.`;
    document.getElementById('res-notes').value = '';
  } catch(e){
    statusEl.textContent = "⚠️ Could not reach server: " + e;
  }
}

async function renderRequests(){
  const res = await fetch(API + "/api/resource-requests");
  const data = await res.json();
  const list = document.getElementById('requests-list');

  if (!data.requests.length){
    list.innerHTML = '<p class="empty">No open requests yet.</p>';
    return;
  }

  list.innerHTML = data.requests.map(r => `
    <div class="request-card">
      <div class="request-top">
        <div class="request-title">${RESOURCE_ICONS[r.resource_type] || '📦'} ${r.resource_type} × ${r.quantity}
          <span class="badge ${r.urgency}">${r.urgency}</span>
          <span class="badge status-${r.status}">${r.status}</span>
        </div>
      </div>
      <div class="request-meta">requested by ${r.requester_name} · ${r.lat.toFixed(3)}, ${r.lng.toFixed(3)}</div>
      ${r.notes ? `<div class="request-notes">${r.notes}</div>` : ''}
      <div class="offers-row">
        <span class="offers-count">${r.offers.length} offer${r.offers.length===1?'':'s'}</span>
        ${r.status !== 'FULFILLED' ? `<button class="secondary" onclick="toggleOfferForm('${r.id}')">I can help</button>` : ''}
      </div>
      <div class="offer-inline" id="offer-form-${r.id}">
        <input id="offer-name-${r.id}" placeholder="Your name" />
        <input id="offer-contact-${r.id}" placeholder="Contact" />
        <button class="primary" style="width:auto;" onclick="submitOffer('${r.id}')">Send Offer</button>
      </div>
    </div>
  `).join('');
}

function toggleOfferForm(requestId){
  const form = document.getElementById('offer-form-' + requestId);
  form.classList.toggle('open');
}

async function submitOffer(requestId){
  const name = document.getElementById('offer-name-' + requestId).value || "Anonymous Helper";
  const contact = document.getElementById('offer-contact-' + requestId).value || "N/A";
  try {
    await fetch(API + `/api/resource-requests/${requestId}/offer`, {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ helper_name: name, role: "Volunteer", contact })
    });
    // renderRequests() also fires from the WS broadcast, but call it directly
    // too in case the WS round-trip is slow on this network
    renderRequests();
  } catch(e){
    alert("Could not send offer: " + e);
  }
}

renderResourceGrid();
renderRequests();

// ---------------------------------------------------------------------------
// Hazard detector
// ---------------------------------------------------------------------------
let selectedFile = null;
const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('file-input');
dropzone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => {
  selectedFile = e.target.files[0];
  if (!selectedFile) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    const preview = document.getElementById('preview');
    preview.src = ev.target.result;
    preview.style.display = 'block';
  };
  reader.readAsDataURL(selectedFile);
});

async function detectHazard(){
  if (!selectedFile) { alert("Choose an image first"); return; }
  const fd = new FormData();
  fd.append("file", selectedFile);
  const res = await fetch(API + "/api/detect-hazard", { method: "POST", body: fd });
  const data = await res.json();

  const box = document.getElementById('hazard-result');
  box.style.display = 'block';
  const labelColor = {flood: 'var(--amber)', fire: 'var(--red)', debris_or_damage: '#ff8a5c', clear_road: 'var(--green)'}[data.label] || 'var(--text)';
  let bars = Object.entries(data.scores).map(([k,v]) => `
    <div class="bar-row">
      <span style="width:120px;">${k}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${v*100}%"></div></div>
      <span>${(v*100).toFixed(0)}%</span>
    </div>`).join('');

  box.innerHTML = `
    <div class="result-label" style="color:${labelColor}">${data.label.replace(/_/g,' ').toUpperCase()}</div>
    <p class="sub" style="margin-top:6px;">${data.advice}</p>
    ${bars}
  `;
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------
async function sendChat(){
  const input = document.getElementById('chat-input');
  const msg = input.value.trim();
  if (!msg) return;
  const win = document.getElementById('chat-window');

  const userEl = document.createElement('div');
  userEl.className = 'msg user';
  userEl.textContent = msg;
  win.appendChild(userEl);
  input.value = '';
  win.scrollTop = win.scrollHeight;

  const thinking = document.createElement('div');
  thinking.className = 'msg bot';
  thinking.textContent = '...';
  win.appendChild(thinking);
  win.scrollTop = win.scrollHeight;

  try {
    const res = await fetch(API + "/api/chat", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({message: msg})
    });
    const data = await res.json();
    thinking.textContent = data.reply;
  } catch(e){
    thinking.textContent = "⚠️ Could not reach the assistant.";
  }
}

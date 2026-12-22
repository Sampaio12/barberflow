// Painel administrativo do BarberFlow.
const $ = (id) => document.getElementById(id);
const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
let token = sessionStorage.getItem('bf_token') || '';
let barbersCache = [];
let servicesCache = [];

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token) { logout(); throw new Error('Sessão expirada. Faça login de novo.'); }
  if (!res.ok) throw new Error(data.error || 'Algo deu errado.');
  return data;
}

function msg(text, ok = false) {
  const el = $('appMsg');
  el.textContent = text;
  el.className = 'msg ' + (ok ? 'ok' : 'err');
  setTimeout(() => { el.className = 'msg'; }, 5000);
}
const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ---------- Login ----------
async function login() {
  const el = $('loginMsg');
  try {
    const data = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: $('passwordInput').value }) });
    token = data.token;
    sessionStorage.setItem('bf_token', token);
    if (data.shopName) $('shopSub').textContent = data.shopName;
    showApp();
  } catch (e) {
    el.textContent = e.message; el.className = 'msg err';
  }
}
function logout() {
  if (token) api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  token = '';
  sessionStorage.removeItem('bf_token');
  $('appSection').classList.add('hidden');
  $('loginSection').classList.remove('hidden');
}
function showApp() {
  $('loginSection').classList.add('hidden');
  $('appSection').classList.remove('hidden');
  refreshAll();
}

// ---------- Agenda ----------
async function loadAgenda() {
  const date = $('agendaDate').value || isoDay();
  const { appointments } = await api(`/api/admin/appointments?date=${date}`);
  const box = $('agendaList');
  if (!appointments.length) { box.innerHTML = '<p style="color:var(--muted)">Nenhum agendamento neste dia.</p>'; return; }
  box.innerHTML = `<table><thead><tr><th>Hora</th><th>Cliente</th><th>Serviço</th><th>Barbeiro</th><th>Status</th><th>Sinal</th><th>Ações</th></tr></thead><tbody>
    ${appointments.map((a) => `<tr>
      <td><strong>${a.time}</strong></td>
      <td>${a.client_name}<br><small style="color:var(--muted)">${a.code}</small></td>
      <td>${a.service_name}<br><small style="color:var(--muted)">${brl(a.price_cents)}</small></td>
      <td>${a.barber_name}</td>
      <td><span class="badge ${a.status}">${a.status}</span></td>
      <td>${a.deposit_status === 'pending' ? '<span class="badge pending">pendente</span>' : a.deposit_status === 'paid' ? '<span class="badge paid">pago</span>' : '—'}</td>
      <td><div class="actions">
        ${a.status === 'agendado' || a.status === 'confirmado' ? `
          ${a.deposit_status === 'pending' ? `<button class="btn small" onclick="actDeposit(${a.id})">Sinal pago</button>` : ''}
          <button class="btn small" onclick="actCheckout(${a.id})">Concluir</button>
          <button class="btn small secondary" onclick="actStatus(${a.id},'faltou')">Faltou</button>
          <button class="btn small danger" onclick="actStatus(${a.id},'cancelado')">Cancelar</button>` : ''}
        <button class="btn small secondary" onclick="actWhats(${a.id},'confirm')">WhatsApp</button>
        <button class="btn small secondary" onclick="actWhats(${a.id},'reminder')">Lembrete</button>
      </div></td></tr>`).join('')}
  </tbody></table>`;
}
window.actStatus = async (id, status) => {
  try {
    const r = await api(`/api/admin/appointments/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) });
    if (r.waitlistPromotion) msg(`Vaga aberta! ${r.waitlistPromotion.name} está na lista de espera — avise pelo WhatsApp.`, true);
    else msg('Status atualizado.', true);
    loadAgenda();
  } catch (e) { msg(e.message); }
};
window.actDeposit = async (id) => {
  try { await api(`/api/admin/appointments/${id}/deposit-paid`, { method: 'POST' }); msg('Sinal confirmado e horário garantido.', true); loadAgenda(); }
  catch (e) { msg(e.message); }
};
window.actCheckout = async (id) => {
  const method = prompt('Forma de pagamento: pix, dinheiro ou cartao', 'pix');
  if (!method) return;
  try {
    const r = await api(`/api/admin/appointments/${id}/checkout`, { method: 'POST', body: JSON.stringify({ method }) });
    msg(`Concluído! Recebido: ${brl(r.payment.amount_cents)} • Comissão do barbeiro: ${brl(r.payment.commission_cents)} • Pontos do cliente: ${r.pointsNow}`, true);
    loadAgenda();
  } catch (e) { msg(e.message); }
};
window.actWhats = async (id, kind) => {
  try { const r = await api(`/api/admin/appointments/${id}/whatsapp?kind=${kind}`); window.open(r.url, '_blank'); }
  catch (e) { msg(e.message); }
};

// ---------- Serviços ----------
async function loadServices() {
  const { services } = await api('/api/admin/services');
  servicesCache = services;
  $('servicesList').innerHTML = `<table><thead><tr><th>Serviço</th><th>Duração</th><th>Preço</th><th>Sinal</th><th>Ativo</th><th></th></tr></thead><tbody>
    ${services.map((s) => `<tr><td>${s.name}</td><td>${s.duration_min} min</td><td>${brl(s.price_cents)}</td><td>${s.deposit_pct}%</td><td>${s.active ? 'sim' : 'não'}</td>
    <td><div class="actions"><button class="btn small" onclick="editService(${s.id})">Editar</button><button class="btn small danger" onclick="delService(${s.id})">Desativar</button></div></td></tr>`).join('')}
  </tbody></table>`;
}
window.editService = (id) => {
  const s = servicesCache.find((x) => x.id === id);
  if (!s) return;
  $('svcId').value = s.id; $('svcName').value = s.name; $('svcDuration').value = s.duration_min;
  $('svcPrice').value = (s.price_cents / 100).toFixed(2); $('svcDeposit').value = s.deposit_pct;
  $('serviceFormTitle').textContent = 'Editar serviço';
};
window.delService = async (id) => {
  if (!confirm('Desativar este serviço?')) return;
  try { await api(`/api/admin/services/${id}`, { method: 'DELETE' }); msg('Serviço desativado.', true); loadServices(); } catch (e) { msg(e.message); }
};
async function saveService() {
  const id = $('svcId').value;
  const body = {
    name: $('svcName').value, durationMin: Number($('svcDuration').value),
    priceCents: Math.round(Number($('svcPrice').value) * 100), depositPct: Number($('svcDeposit').value || 0), active: true,
  };
  try {
    if (id) await api(`/api/admin/services/${id}`, { method: 'PUT', body: JSON.stringify(body) });
    else await api('/api/admin/services', { method: 'POST', body: JSON.stringify(body) });
    $('svcId').value = ''; $('svcName').value = ''; $('serviceFormTitle').textContent = 'Novo serviço';
    msg('Serviço salvo.', true); loadServices();
  } catch (e) { msg(e.message); }
}

// ---------- Barbeiros ----------
const minToTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
async function loadBarbers() {
  const { barbers } = await api('/api/admin/barbers');
  barbersCache = barbers;
  $('barbersList').innerHTML = `<table><thead><tr><th>Barbeiro</th><th>Comissão</th><th>Ativo</th><th>Dias</th><th></th></tr></thead><tbody>
    ${barbers.map((b) => `<tr><td>${b.name}</td><td>${b.commission_pct}%</td><td>${b.active ? 'sim' : 'não'}</td>
    <td>${b.hours.map((h) => WEEKDAYS[h.weekday].slice(0, 3)).join(', ') || '—'}</td>
    <td><button class="btn small danger" onclick="delBarber(${b.id})">Desativar</button></td></tr>`).join('')}
  </tbody></table>`;
  const opts = barbers.filter((b) => b.active).map((b) => `<option value="${b.id}">${b.name}</option>`).join('');
  $('hoursBarber').innerHTML = opts;
  $('blockBarber').innerHTML = opts;
  renderHoursEditor();
  loadBlocks();
}
window.delBarber = async (id) => {
  if (!confirm('Desativar este barbeiro?')) return;
  try { await api(`/api/admin/barbers/${id}`, { method: 'DELETE' }); msg('Barbeiro desativado.', true); loadBarbers(); } catch (e) { msg(e.message); }
};
function renderHoursEditor() {
  const id = Number($('hoursBarber').value);
  const barber = barbersCache.find((b) => b.id === id);
  const byDay = {};
  if (barber) for (const h of barber.hours) byDay[h.weekday] = h;
  $('hoursEditor').innerHTML = WEEKDAYS.map((name, d) => {
    const h = byDay[d];
    return `<div class="row" style="align-items:center;margin-top:8px">
      <label style="flex:0 0 90px;margin:0"><input type="checkbox" id="hd_on_${d}" style="width:auto" ${h ? 'checked' : ''}> ${name}</label>
      <div><input type="time" id="hd_start_${d}" value="${h ? minToTime(h.start_min) : '09:00'}"></div>
      <div><input type="time" id="hd_end_${d}" value="${h ? minToTime(h.end_min) : '19:00'}"></div>
      <div><input type="time" id="hd_ls_${d}" value="${h && h.lunch_start_min !== null ? minToTime(h.lunch_start_min) : '12:00'}"></div>
      <div><input type="time" id="hd_le_${d}" value="${h && h.lunch_end_min !== null ? minToTime(h.lunch_end_min) : '13:00'}"></div>
    </div>`;
  }).join('') + '<p style="color:var(--muted);font-size:12px;margin-top:6px">Colunas: trabalha • das • até • almoço das • almoço até (deixe o almoço igual nos dois campos para ignorar).</p>';
}
async function saveBarber() {
  try {
    await api('/api/admin/barbers', { method: 'POST', body: JSON.stringify({ name: $('barName').value, commissionPct: Number($('barCommission').value || 50) }) });
    $('barName').value = '';
    msg('Barbeiro adicionado. Defina os horários dele abaixo.', true); loadBarbers();
  } catch (e) { msg(e.message); }
}
async function saveHours() {
  const id = Number($('hoursBarber').value);
  const hours = [];
  for (let d = 0; d < 7; d++) {
    if (!$('hd_on_' + d).checked) continue;
    const ls = $('hd_ls_' + d).value; const le = $('hd_le_' + d).value;
    hours.push({ weekday: d, start: $('hd_start_' + d).value, end: $('hd_end_' + d).value, lunchStart: ls !== le ? ls : '', lunchEnd: ls !== le ? le : '' });
  }
  try { await api(`/api/admin/barbers/${id}/hours`, { method: 'PUT', body: JSON.stringify({ hours }) }); msg('Horários salvos.', true); loadBarbers(); }
  catch (e) { msg(e.message); }
}
async function loadBlocks() {
  const id = Number($('blockBarber').value);
  if (!id) { $('blocksList').innerHTML = ''; return; }
  const { blocks } = await api(`/api/admin/barbers/${id}/blocks`);
  $('blocksList').innerHTML = blocks.length ? `<table><thead><tr><th>Data</th><th>Horário</th><th>Motivo</th><th></th></tr></thead><tbody>
    ${blocks.map((b) => `<tr><td>${b.date}</td><td>${b.start_min === null ? 'dia inteiro' : `${minToTime(b.start_min)}–${minToTime(b.end_min)}`}</td><td>${b.reason || ''}</td>
    <td><button class="btn small danger" onclick="delBlock(${b.id})">Remover</button></td></tr>`).join('')}</tbody></table>` : '<p style="color:var(--muted)">Sem bloqueios.</p>';
}
window.delBlock = async (id) => {
  try { await api(`/api/admin/blocks/${id}`, { method: 'DELETE' }); msg('Bloqueio removido.', true); loadBlocks(); } catch (e) { msg(e.message); }
};
async function saveBlock() {
  const id = Number($('blockBarber').value);
  const fullDay = $('blockFullDay').checked;
  try {
    await api(`/api/admin/barbers/${id}/blocks`, {
      method: 'POST',
      body: JSON.stringify({ date: $('blockDate').value, reason: $('blockReason').value, fullDay, start: $('blockStart').value, end: $('blockEnd').value }),
    });
    msg('Bloqueio adicionado.', true); loadBlocks();
  } catch (e) { msg(e.message); }
}

// ---------- Clientes ----------
async function loadClients() {
  const { clients } = await api('/api/admin/clients');
  $('clientsList').innerHTML = `<table><thead><tr><th>Cliente</th><th>WhatsApp</th><th>Pontos</th><th>Corte grátis?</th><th>Faltas</th><th>Visitas</th><th></th></tr></thead><tbody>
    ${clients.map((c) => `<tr><td>${c.name}</td><td>${c.phone}</td><td>${c.points}</td><td>${c.points >= 10 ? '<span class="badge concluido">SIM 🎉</span>' : 'não'}</td><td>${c.no_shows}</td><td>${c.visits}</td>
    <td><button class="btn small" onclick="showHistory(${c.id}, '${c.name.replace(/'/g, '')}')">Histórico</button></td></tr>`).join('')}
  </tbody></table>`;
}
window.showHistory = async (id, name) => {
  const { history } = await api(`/api/admin/clients/${id}/history`);
  $('clientHistoryPanel').classList.remove('hidden');
  $('clientHistoryTitle').textContent = `Histórico — ${name}`;
  $('clientHistory').innerHTML = history.length ? `<table><thead><tr><th>Data</th><th>Serviço</th><th>Barbeiro</th><th>Status</th></tr></thead><tbody>
    ${history.map((h) => `<tr><td>${h.date}</td><td>${h.service_name}</td><td>${h.barber_name}</td><td><span class="badge ${h.status}">${h.status}</span></td></tr>`).join('')}</tbody></table>`
    : '<p style="color:var(--muted)">Nenhum atendimento ainda.</p>';
};

// ---------- Planos & assinaturas ----------
async function loadPlans() {
  const { plans } = await api('/api/admin/plans');
  $('plansList').innerHTML = `<table><thead><tr><th>Plano</th><th>Preço/mês</th><th>Cortes/mês</th><th>Ativo</th><th></th></tr></thead><tbody>
    ${plans.map((p) => `<tr><td>${p.name}</td><td>${brl(p.price_cents)}</td><td>${p.cuts_per_month}</td><td>${p.active ? 'sim' : 'não'}</td>
    <td><button class="btn small danger" onclick="delPlan(${p.id})">Desativar</button></td></tr>`).join('')}</tbody></table>`;
  $('subPlan').innerHTML = plans.filter((p) => p.active).map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  loadSubs();
}
window.delPlan = async (id) => {
  if (!confirm('Desativar este plano?')) return;
  try { await api(`/api/admin/plans/${id}`, { method: 'DELETE' }); msg('Plano desativado.', true); loadPlans(); } catch (e) { msg(e.message); }
};
async function savePlan() {
  try {
    await api('/api/admin/plans', { method: 'POST', body: JSON.stringify({ name: $('planName').value, priceCents: Math.round(Number($('planPrice').value) * 100), cutsPerMonth: Number($('planCuts').value) }) });
    msg('Plano salvo.', true); loadPlans();
  } catch (e) { msg(e.message); }
}
async function loadSubs() {
  const month = $('subMonth').value || isoDay().slice(0, 7);
  const { subscriptions } = await api(`/api/admin/subscriptions?month=${month}`);
  $('subsList').innerHTML = subscriptions.length ? `<table><thead><tr><th>Cliente</th><th>Plano</th><th>Créditos</th></tr></thead><tbody>
    ${subscriptions.map((s) => `<tr><td>${s.client_name}</td><td>${s.plan_name}</td><td>${s.credits_used}/${s.credits_total} usados (${s.credits_total - s.credits_used} restantes)</td></tr>`).join('')}</tbody></table>`
    : '<p style="color:var(--muted)">Sem assinaturas neste mês.</p>';
}
async function saveSub() {
  try {
    await api('/api/admin/subscriptions', {
      method: 'POST',
      body: JSON.stringify({ name: $('subName').value, phone: $('subPhone').value, planId: Number($('subPlan').value), month: $('subMonth').value || undefined }),
    });
    msg('Assinatura criada.', true); loadSubs(); loadClients();
  } catch (e) { msg(e.message); }
}

// ---------- Lista de espera ----------
async function loadWaitlist() {
  const { entries } = await api('/api/admin/waitlist');
  const svcName = (id) => (servicesCache.find((s) => s.id === id) || {}).name || `#${id}`;
  $('waitlistList').innerHTML = entries.length ? `<table><thead><tr><th>Cliente</th><th>WhatsApp</th><th>Serviço</th><th>Data</th><th>Status</th><th></th></tr></thead><tbody>
    ${entries.map((e) => `<tr><td>${e.client_name}</td><td>${e.phone}</td><td>${svcName(e.service_id)}</td><td>${e.date}</td><td>${e.status}</td>
    <td><div class="actions">
      <button class="btn small secondary" onclick="window.open('https://wa.me/${e.phone}','_blank')">Chamar</button>
      <button class="btn small" onclick="waitStatus(${e.id},'booked')">Agendou</button>
      <button class="btn small danger" onclick="waitStatus(${e.id},'expired')">Expirar</button>
    </div></td></tr>`).join('')}</tbody></table>` : '<p style="color:var(--muted)">Lista de espera vazia.</p>';
}
window.waitStatus = async (id, status) => {
  try { await api(`/api/admin/waitlist/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }); loadWaitlist(); } catch (e) { msg(e.message); }
};

// ---------- Relatórios ----------
async function loadReports() {
  const date = $('reportDate').value || isoDay();
  const r = await api(`/api/admin/reports?date=${date}`);
  $('reportStats').innerHTML = [
    ['Faturamento do dia', brl(r.day.revenue_cents)],
    ['Faturamento do mês', brl(r.month.revenue_cents)],
    ['Atendimentos hoje', String(r.day.appointments_completed)],
    ['Atendimentos no mês', String(r.month.appointments_completed)],
    ['Ticket médio (mês)', brl(r.month.avg_ticket_cents)],
    ['Taxa de falta (mês)', `${r.no_show_rate_pct}%`],
    ['Receita de assinaturas (mês)', brl(r.subscriptions_revenue_cents)],
  ].map(([k, v]) => `<div class="stat"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');
  $('reportBarbers').innerHTML = `<table><thead><tr><th>Barbeiro</th><th>Atendimentos</th><th>Faturamento</th><th>Comissão</th></tr></thead><tbody>
    ${r.barbers.map((b) => `<tr><td>${b.barber_name}</td><td>${b.completed}</td><td>${brl(b.revenue_cents)}</td><td>${brl(b.commission_cents)}</td></tr>`).join('')}</tbody></table>`;
}

// ---------- Config ----------
async function loadSettings() {
  const s = await api('/api/admin/settings');
  $('cfgShopName').value = s.shop_name; $('cfgShopCity').value = s.shop_city; $('cfgPixKey').value = s.pix_key;
}
async function saveSettings() {
  try {
    await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ shop_name: $('cfgShopName').value, shop_city: $('cfgShopCity').value, pix_key: $('cfgPixKey').value }) });
    msg('Configurações salvas.', true);
  } catch (e) { msg(e.message); }
}
async function savePassword() {
  try {
    await api('/api/admin/password', { method: 'POST', body: JSON.stringify({ currentPassword: $('pwdCurrent').value, newPassword: $('pwdNew').value }) });
    msg('Senha trocada.', true);
  } catch (e) { msg(e.message); }
}

async function refreshAll() {
  await loadAgenda();
  await loadServices();
  await loadBarbers();
  await loadClients();
  await loadPlans();
  await loadWaitlist();
  await loadReports();
  await loadSettings();
}

document.addEventListener('DOMContentLoaded', () => {
  $('agendaDate').value = isoDay();
  $('reportDate').value = isoDay();
  $('blockDate').value = isoDay();
  $('subMonth').value = isoDay().slice(0, 7);
  $('loginBtn').onclick = login;
  $('passwordInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
  $('logoutBtn').onclick = logout;
  $('agendaReload').onclick = loadAgenda;
  $('reportReload').onclick = loadReports;
  $('svcSave').onclick = saveService;
  $('barSave').onclick = saveBarber;
  $('hoursSave').onclick = saveHours;
  $('hoursBarber').onchange = renderHoursEditor;
  $('blockBarber').onchange = loadBlocks;
  $('blockFullDay').onchange = () => $('blockTimes').classList.toggle('hidden', $('blockFullDay').checked);
  $('blockTimes').classList.add('hidden');
  $('blockSave').onclick = saveBlock;
  $('planSave').onclick = savePlan;
  $('subSave').onclick = saveSub;
  $('subMonth').onchange = loadSubs;
  $('cfgSave').onclick = saveSettings;
  $('pwdSave').onclick = savePassword;
  document.querySelectorAll('#tabs button[data-tab]').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('#tabs button[data-tab]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.tabpage').forEach((p) => p.classList.add('hidden'));
      $('tab-' + btn.dataset.tab).classList.remove('hidden');
    };
  });
  if (token) showApp();
});

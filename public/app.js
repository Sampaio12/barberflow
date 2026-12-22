// Página pública de agendamento do BarberFlow.
const $ = (id) => document.getElementById(id);
const state = { serviceId: null, barberId: 'any', date: null, time: null, slots: [] };

const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

async function api(path, options = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado. Tente de novo.');
  return data;
}

function showMsg(el, text, ok = false) {
  el.textContent = text;
  el.className = 'msg ' + (ok ? 'ok' : 'err');
}
function hideMsg(el) { el.className = 'msg'; el.textContent = ''; }

async function loadShop() {
  try {
    const shop = await api('/api/shop');
    if (shop.name) $('shopName').innerHTML = shop.name.replace(/ /g, '&nbsp;');
    document.title = `Agende seu horário — ${shop.name}`;
  } catch { /* mantém padrão */ }
}

async function loadServices() {
  const { services } = await api('/api/services');
  const grid = $('servicesGrid');
  grid.innerHTML = '';
  for (const s of services) {
    const div = document.createElement('div');
    div.className = 'card' + (state.serviceId === s.id ? ' selected' : '');
    div.innerHTML = `<div class="name">${s.name}</div>
      <div class="meta">${s.duration_min} min${s.deposit_pct > 0 ? ` • sinal de ${s.deposit_pct}%` : ''}</div>
      <div class="price">${brl(s.price_cents)}</div>`;
    div.onclick = () => { state.serviceId = s.id; state.time = null; loadServices(); loadSlots(); };
    grid.appendChild(div);
  }
}

async function loadBarbers() {
  const { barbers } = await api('/api/barbers');
  const grid = $('barbersGrid');
  grid.innerHTML = '';
  const mk = (id, name, meta) => {
    const div = document.createElement('div');
    div.className = 'card' + (String(state.barberId) === String(id) ? ' selected' : '');
    div.innerHTML = `<div class="name">${name}</div><div class="meta">${meta}</div>`;
    div.onclick = () => { state.barberId = id; state.time = null; loadBarbers(); loadSlots(); };
    grid.appendChild(div);
  };
  mk('any', 'Qualquer um', 'Primeiro horário livre');
  for (const b of barbers) mk(b.id, b.name, 'Escolher este barbeiro');
}

async function loadSlots() {
  const box = $('slotsBox');
  box.innerHTML = '';
  state.slots = [];
  $('noSlots').classList.add('hidden');
  $('waitlistBtn').classList.add('hidden');
  if (!state.serviceId || !state.date) return;
  const data = await api(`/api/availability?serviceId=${state.serviceId}&barberId=${state.barberId}&date=${state.date}`);
  state.slots = data.slots;
  if (data.slots.length === 0) {
    $('noSlots').classList.remove('hidden');
    $('waitlistBtn').classList.remove('hidden');
    return;
  }
  for (const slot of data.slots) {
    const btn = document.createElement('button');
    btn.className = 'slot' + (state.time === slot.time ? ' selected' : '');
    btn.textContent = slot.time;
    btn.onclick = () => { state.time = slot.time; loadSlotsView(); };
    box.appendChild(btn);
  }
}
function loadSlotsView() {
  document.querySelectorAll('#slotsBox .slot').forEach((el) => {
    el.classList.toggle('selected', el.textContent === state.time);
  });
}

async function book() {
  const msg = $('bookMsg');
  hideMsg(msg);
  try {
    if (!state.serviceId) throw new Error('Escolha um serviço.');
    if (!state.date) throw new Error('Escolha o dia.');
    if (!state.time) throw new Error('Escolha um horário livre.');
    const data = await api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        serviceId: state.serviceId,
        barberId: state.barberId,
        date: state.date,
        time: state.time,
        name: $('nameInput').value,
        phone: $('phoneInput').value,
        redeemFreeCut: $('freeCutInput').checked,
      }),
    });
    const a = data.appointment;
    const when = new Date(`${a.date}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    let html = `<div class="success">
      <p>✅ Horário reservado!</p>
      <div class="code">${a.code}</div>
      <p>${a.service_name} com ${a.barber_name}<br>${when} às ${a.time}</p>`;
    if (data.usedSubscription) html += `<p style="color:var(--ok)">Agendado com crédito da sua assinatura.</p>`;
    if (data.usedFreeCut) html += `<p style="color:var(--ok)">Corte grátis da fidelidade aplicado!</p>`;
    if (data.pixPayload) {
      html += `<div class="pixbox"><p><strong>Sinal para garantir o horário:</strong> pague o Pix copia-e-cola abaixo e envie o comprovante no WhatsApp da barbearia.</p>
        <textarea id="pixText" rows="4" readonly>${data.pixPayload}</textarea>
        <button class="btn small" style="margin-top:8px" onclick="navigator.clipboard.writeText(document.getElementById('pixText').value);this.textContent='Copiado!'">Copiar código Pix</button></div>`;
    }
    html += `<p style="margin-top:12px"><a href="${data.whatsappConfirmUrl}" target="_blank" rel="noopener">Confirmar no WhatsApp da barbearia</a></p></div>`;
    $('successBox').innerHTML = html;
    state.time = null;
    loadSlots();
  } catch (err) {
    showMsg(msg, err.message);
  }
}

async function joinWaitlist() {
  const msg = $('bookMsg');
  hideMsg(msg);
  try {
    if (!state.serviceId || !state.date) throw new Error('Escolha o serviço e o dia.');
    await api('/api/waitlist', {
      method: 'POST',
      body: JSON.stringify({
        serviceId: state.serviceId,
        barberId: state.barberId,
        date: state.date,
        time: state.time || null,
        name: $('nameInput').value,
        phone: $('phoneInput').value,
      }),
    });
    showMsg(msg, 'Você entrou na lista de espera! Se abrir uma vaga neste dia, a barbearia te chama no WhatsApp.', true);
  } catch (err) {
    showMsg(msg, err.message);
  }
}

// ---------- Consulta / remarcar / cancelar ----------
let lookedUp = null;

async function lookup() {
  const msg = $('lookupMsg');
  hideMsg(msg);
  $('lookupResult').innerHTML = '';
  lookedUp = null;
  try {
    const data = await api('/api/bookings/lookup', {
      method: 'POST',
      body: JSON.stringify({ code: $('lookupCode').value, phone: $('lookupPhone').value }),
    });
    lookedUp = data.appointment;
    const a = lookedUp;
    const when = new Date(`${a.date}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    $('lookupResult').innerHTML = `<div class="panel">
      <p><strong>${a.service_name}</strong> com ${a.barber_name}</p>
      <p>${when} às ${a.time} — <span class="badge ${a.status}">${a.status}</span></p>
      ${a.deposit_status === 'pending' ? `<p style="margin-top:6px">Sinal: <span class="badge pending">aguardando pagamento</span></p>` : ''}
      ${a.status === 'agendado' || a.status === 'confirmado' ? `
      <h2 style="font-size:16px">Remarcar</h2>
      <div class="row">
        <div><label>Novo dia</label><input type="date" id="rsDate"></div>
        <div><label>Novo horário</label><select id="rsTime"></select></div>
      </div>
      <button class="btn small" id="rsBtn" style="margin-top:10px">Remarcar para este horário</button>
      <button class="btn danger small" id="cancelBtn" style="margin-top:10px">Cancelar agendamento</button>` : ''}
    </div>`;
    if ($('rsDate')) {
      $('rsDate').value = a.date;
      const fillTimes = async () => {
        const d = await api(`/api/availability?serviceId=${a.service_id}&barberId=${a.barber_id}&date=${$('rsDate').value}`);
        $('rsTime').innerHTML = d.slots.map((s) => `<option value="${s.time}">${s.time}</option>`).join('');
      };
      $('rsDate').onchange = fillTimes;
      await fillTimes();
      $('rsBtn').onclick = async () => {
        try {
          const r = await api('/api/bookings/reschedule', {
            method: 'POST',
            body: JSON.stringify({ code: a.code, phone: $('lookupPhone').value, date: $('rsDate').value, time: $('rsTime').value }),
          });
          showMsg(msg, `Remarcado para ${r.appointment.date} às ${r.appointment.time}.`, true);
          lookup();
        } catch (e) { showMsg(msg, e.message); }
      };
      $('cancelBtn').onclick = async () => {
        if (!confirm('Cancelar este agendamento?')) return;
        try {
          await api('/api/bookings/cancel', {
            method: 'POST',
            body: JSON.stringify({ code: a.code, phone: $('lookupPhone').value }),
          });
          showMsg(msg, 'Agendamento cancelado.', true);
          lookup();
        } catch (e) { showMsg(msg, e.message); }
      };
    }
  } catch (err) {
    showMsg(msg, err.message);
  }
}

async function loadPlans() {
  try {
    const { plans } = await api('/api/plans');
    $('plansGrid').innerHTML = plans.map((p) => `<div class="card" style="cursor:default">
      <div class="name">${p.name}</div>
      <div class="meta">${p.cuts_per_month} cortes por mês</div>
      <div class="price">${brl(p.price_cents)}/mês</div></div>`).join('');
  } catch { /* sem planos */ }
}

document.addEventListener('DOMContentLoaded', async () => {
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  $('dateInput').min = iso;
  $('dateInput').value = iso;
  state.date = iso;
  $('dateInput').onchange = () => { state.date = $('dateInput').value; state.time = null; loadSlots(); };
  $('bookBtn').onclick = book;
  $('waitlistBtn').onclick = joinWaitlist;
  $('lookupBtn').onclick = lookup;
  await loadShop();
  await loadServices();
  await loadBarbers();
  await loadPlans();
});

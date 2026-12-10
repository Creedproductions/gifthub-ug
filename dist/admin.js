(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
  const money = (n) => `UGX ${Number(n || 0).toLocaleString('en-UG')}`;
  const label = (s) => String(s || '').replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-UG', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const ago = (iso) => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  const waNumber = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('256') ? d : d.startsWith('0') ? `256${d.slice(1)}` : d; };
  const waLink = (phone, text) => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;
  const METHODS = ['MTN Mobile Money', 'Airtel Money', 'Bank transfer', 'Cash on delivery', 'Cash in store', 'Other'];
  const state = { orders: [], counts: {}, filter: 'open', q: '', selected: null, detail: null };
  let toastTimer;
  const toast = (m) => { const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2400); };
  const api = async (path, init = {}) => {
    const r = await fetch(path, { cache: 'no-store', ...init, headers: { ...(init.body && typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}), ...(init.headers || {}) } });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) { showLogin(); throw new Error('Signed out. Please sign in again.'); }
    if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
    return data;
  };
  const patch = (body) => api('/api/admin/orders', { method: 'PATCH', body: JSON.stringify(body) });

  document.documentElement.dataset.theme = localStorage.getItem('gifthub-ug-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  $('themeBtn').addEventListener('click', () => { const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = next; localStorage.setItem('gifthub-ug-theme', next); });

  function showLogin(message) { $('loginCard').hidden = false; $('desk').hidden = true; $('adminNav').hidden = true; if (message) { $('loginMsg').className = 'msg error'; $('loginMsg').textContent = message; } }
  async function showDesk() { $('loginCard').hidden = true; $('desk').hidden = false; $('adminNav').hidden = false; await loadList(); }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget, msg = $('loginMsg'); msg.className = 'msg'; msg.textContent = 'Signing in…';
    try {
      const r = await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: new FormData(form).get('password') }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Sign-in failed.');
      form.reset(); msg.textContent = ''; showDesk();
    } catch (err) { msg.className = 'msg error'; msg.textContent = err.message; }
  });
  $('logoutBtn').addEventListener('click', async () => { await fetch('/api/admin/logout', { method: 'POST' }); state.selected = null; $('detail').innerHTML = ''; showLogin(); });
  $('refreshBtn').addEventListener('click', () => { loadList(); if (state.selected) loadDetail(state.selected); });
  $('searchBox').addEventListener('input', (e) => { state.q = e.target.value.trim(); clearTimeout(state.qTimer); state.qTimer = setTimeout(loadList, 250); });

  async function loadList() {
    try {
      const params = new URLSearchParams();
      if (state.filter) params.set('status', state.filter);
      if (state.q) params.set('q', state.q);
      const data = await api(`/api/admin/orders?${params}`);
      state.orders = data.orders; state.counts = data.counts; state.statuses = data.statuses;
      renderList();
    } catch (err) { if (!$('loginCard').hidden) return; toast(err.message); }
  }
  function renderList() {
    const open = ['pending_confirmation', 'confirmed_pending_payment', 'payment_approved', 'out_for_delivery'].reduce((s, k) => s + (state.counts[k] || 0), 0);
    const all = Object.values(state.counts).reduce((s, n) => s + n, 0);
    const chips = [['open', 'Open', open], ['', 'All', all], ...(state.statuses || []).map((s) => [s, label(s), state.counts[s] || 0])];
    $('chips').innerHTML = chips.map(([k, name, n]) => `<button type="button" data-filter="${esc(k)}" class="${state.filter === k ? 'active' : ''}">${esc(name)}<b>${n}</b></button>`).join('');
    $('chips').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { state.filter = b.dataset.filter; loadList(); }));
    $('orderList').innerHTML = state.orders.length ? state.orders.map((o) => {
      const flag = o.status === 'pending_confirmation' ? 'Needs confirmation' : o.status === 'confirmed_pending_payment' && o.hasPaymentProof && !o.payment_approved_at ? 'Proof to review' : o.status === 'confirmed_pending_payment' && !o.payment_details_sent_at ? 'Send payment details' : o.status === 'payment_approved' ? 'Ready to prepare' : '';
      return `<button type="button" data-order="${esc(o.order_number)}" class="${state.selected === o.order_number ? 'active' : ''}"><div class="row"><b>${esc(o.order_number)}</b><span class="status-badge ${esc(o.status)}">${esc(label(o.status))}</span></div><div class="row"><span>${esc(o.customer_name)} → ${esc(o.recipient_name)}</span><span>${money(o.final_total)}</span></div><small>${esc(o.delivery_zone)} · ${esc(o.delivery_date)} · ${o.items.length} line${o.items.length === 1 ? '' : 's'} · updated ${esc(ago(o.updated_at))}</small>${flag ? `<small class="flag">● ${flag}</small>` : ''}</button>`;
    }).join('') : '<p class="muted" style="padding:20px;text-align:center">No orders match.</p>';
    $('orderList').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { state.selected = b.dataset.order; renderList(); loadDetail(b.dataset.order); }));
    $('listMeta').textContent = `${state.orders.length} shown · ${all} total`;
  }

  async function loadDetail(orderNumber) {
    try { const data = await api(`/api/admin/order?order=${encodeURIComponent(orderNumber)}`); state.detail = data.order; renderDetail(); } catch (err) { toast(err.message); }
  }
  async function act(body, okMessage) {
    try { const data = await patch({ orderNumber: state.detail.order_number, ...body }); state.detail = data.order; renderDetail(); loadList(); if (okMessage) toast(okMessage); return true; }
    catch (err) { toast(err.message); return false; }
  }
  const formData = (form) => Object.fromEntries(new FormData(form).entries());

  function templates(o) {
    const origin = location.origin, track = `${origin}${o.trackingPath}`;
    const items = o.items.map((i) => `• ${i.name} (${i.package}${i.choice ? `, ${i.choice}` : ''}) × ${i.quantity}`).join('\n');
    const pay = o.payment_method ? `${o.payment_method}${o.payment_account_number ? `\n${o.payment_account_name ? `${o.payment_account_name} · ` : ''}${o.payment_account_number}` : ''}\nReference: ${o.payment_reference || o.order_number}${o.payment_instructions_note ? `\n${o.payment_instructions_note}` : ''}` : '';
    return {
      confirmed: `Hello ${o.customer_name}, this is Gift Store UG. Your order ${o.order_number} is confirmed:\n${items}\nGifts: ${money(o.confirmed_items_total)}\nDelivery (${o.delivery_zone}): ${money(o.delivery_fee)}\nTOTAL: ${money(o.final_total)}${o.delivery_eta ? `\nDelivery: ${o.delivery_date}, ${o.delivery_eta}` : `\nDelivery date: ${o.delivery_date}`}\n\nPayment details follow in the next message. Track your order here: ${track}`,
      payment: `Gift Store UG · payment for ${o.order_number} (${money(o.final_total)})\n${pay}\n\nAfter paying, attach the confirmation on your order page: ${track}\nWe never ask for your PIN, OTP or password.`,
      approved: `Thank you ${o.customer_name}! Payment of ${money(o.payment_approved_amount || o.final_total)} for ${o.order_number} is approved and we are preparing the gift for ${o.delivery_date}. Your receipt ${o.receipt_number || ''}: ${origin}${o.receiptPath}`,
      dispatched: `Gift Store UG: the gift for ${o.recipient_name} (${o.order_number}) is on its way to ${o.delivery_address}, ${o.delivery_zone}. ${o.surprise ? 'We will reach you, not the recipient, as requested.' : 'Our rider may call the recipient on arrival.'} Track: ${track}`,
      cancelled: `Hello ${o.customer_name}, Gift Store UG here. Unfortunately order ${o.order_number} has been cancelled: ${o.cancellation_reason || ''}. Reply here and we will help you find an alternative.`,
    };
  }

  function renderDetail() {
    const o = state.detail; if (!o) return;
    const t = templates(o);
    const canConfirm = ['pending_confirmation', 'confirmed_pending_payment'].includes(o.status);
    const canPayDetails = o.status === 'confirmed_pending_payment';
    const canApprove = !o.payment_approved_at && ['confirmed_pending_payment', 'out_for_delivery', 'delivered'].includes(o.status);
    const codReady = o.status === 'confirmed_pending_payment' && o.cash_on_delivery_approved;
    const canDispatch = o.status === 'payment_approved' || codReady;
    const canDeliver = ['payment_approved', 'out_for_delivery'].includes(o.status) || codReady;
    const canCancel = !['cancelled', 'delivered'].includes(o.status);
    const wa = (text, name, cls = 'btn-outline') => `<a class="btn ${cls} small" target="_blank" rel="noopener" href="${esc(waLink(o.customer_phone, text))}">${name}</a>`;
    const next = o.status === 'pending_confirmation' ? 'Step 1 · Check the items, set the delivery fee and confirm the total.'
      : o.status === 'confirmed_pending_payment' && !o.payment_details_sent_at ? 'Step 2 · Send the customer the payment details.'
      : o.status === 'confirmed_pending_payment' && o.hasPaymentProof && !o.payment_approved_at ? 'Step 3 · A payment confirmation is waiting for review.'
      : o.status === 'confirmed_pending_payment' && o.cash_on_delivery_approved ? 'Cash on delivery · dispatch when ready, then record the cash and issue the receipt.'
      : o.status === 'confirmed_pending_payment' ? 'Waiting for the customer to pay.'
      : o.status === 'payment_approved' ? 'Step 4 · Prepare the gift and mark it dispatched.'
      : o.status === 'out_for_delivery' ? 'Step 5 · Mark delivered once handed over.'
      : o.status === 'delivered' && !o.receipt_number ? 'Delivered on cash: record the cash received to issue the receipt.' : '';

    $('detail').innerHTML = `
      <div class="order-card">
        <div class="detail-head"><div><span class="ref-pill">${esc(o.order_number)}</span> <span class="status-badge ${esc(o.status)}">${esc(label(o.status))}</span><h2>${esc(o.customer_name)} → ${esc(o.recipient_name)}${o.surprise ? ' <span class="status-badge" title="Surprise: contact the sender, not the recipient">surprise</span>' : ''}</h2><div class="muted" style="font-size:.86rem">Placed ${esc(when(o.created_at))} · prefers ${esc(o.payment_preference)} · updated ${esc(ago(o.updated_at))}</div></div>
          <div class="actions" style="margin:0"><button class="btn btn-outline small" type="button" id="copyTrack">Copy order link</button>${wa(`Hello ${o.customer_name}, Gift Store UG here about your order ${o.order_number}. `, 'WhatsApp customer')}${o.receiptPath ? `<a class="btn btn-outline small" target="_blank" rel="noopener" href="${esc(o.receiptPath)}">Receipt ↗</a>` : ''}<a class="btn btn-outline small" target="_blank" rel="noopener" href="${esc(o.trackingPath)}">Customer view ↗</a></div></div>
        ${next ? `<div class="notice info" style="margin-top:16px"><p><b style="display:inline">Next:</b> ${esc(next)}</p></div>` : ''}
        ${o.status === 'cancelled' ? `<div class="notice bad" style="margin-top:16px"><b>Cancelled by ${esc(o.cancelled_by)} · ${esc(when(o.cancelled_at))}</b><p>${esc(o.cancellation_reason)}</p></div>` : ''}
      </div>
      <div class="detail-grid" style="margin-top:16px">
        <section class="order-card"><h3>Gifts</h3><div class="line-items">${o.items.map((i) => `<div class="line-item"><div><b>${esc(i.name)} × ${i.quantity}</b><span>${esc(i.package)} · ${esc(i.choice)}</span>${i.message ? `<q>“${esc(i.message)}”</q>` : ''}</div><strong>${money(i.unitPrice * i.quantity)}</strong></div>`).join('')}</div>
          <div class="sum"><div><span>Estimated at checkout</span><span>${money(o.items_total)}</span></div><div><span>Confirmed gifts</span><span>${money(o.confirmed_items_total)}</span></div><div><span>Delivery · ${esc(o.delivery_zone)}${o.delivery_fee_confirmed ? '' : ' <small>(quote needed)</small>'}</span><span>${money(o.delivery_fee)}</span></div><div class="grand"><span>Final total</span><span>${money(o.final_total)}</span></div></div></section>
        <section class="order-card"><h3>Delivery & contacts</h3><dl class="kv"><dt>Sender</dt><dd>${esc(o.customer_name)}<br><a href="tel:${esc(o.customer_phone)}">${esc(o.customer_phone)}</a>${o.customer_email ? `<br>${esc(o.customer_email)}` : ''}</dd><dt>Recipient</dt><dd>${esc(o.recipient_name)}<br><a href="tel:${esc(o.recipient_phone)}">${esc(o.recipient_phone)}</a></dd><dt>Address</dt><dd>${esc(o.delivery_address)}<br>${esc(o.delivery_zone)}</dd><dt>Date</dt><dd>${esc(o.delivery_date)}${o.delivery_eta ? ` · ${esc(o.delivery_eta)}` : ''}</dd>${o.delivery_notes ? `<dt>Notes</dt><dd>${esc(o.delivery_notes)}</dd>` : ''}<dt>Surprise</dt><dd>${o.surprise ? '<b>Yes</b>, contact the sender only' : 'No'}</dd>${o.internal_note ? `<dt>Internal</dt><dd class="muted">${esc(o.internal_note)}</dd>` : ''}</dl></section>
      </div>
      <div class="step-list" style="margin-top:16px">
        ${canConfirm ? `<details class="action" ${o.status === 'pending_confirmation' ? 'open' : ''}><summary>1 · ${o.status === 'pending_confirmation' ? 'Confirm order & total' : 'Revise confirmed total'}</summary><div><form class="form-grid" id="confirmForm"><div class="three"><label>Confirmed gifts total (UGX)<input name="confirmedItemsTotal" type="number" min="0" step="1" value="${o.confirmed_items_total || o.items_total}" required></label><label>Delivery fee (UGX)<input name="deliveryFee" type="number" min="0" step="1" value="${o.delivery_fee}" required></label><label>Delivery window <small>shown to customer</small><input name="deliveryEta" value="${esc(o.delivery_eta || '')}" placeholder="e.g. 2–5pm"></label></div><label>Note to customer <small>optional, shown on their order page</small><input name="adminNote" value="${esc(o.admin_note || '')}" maxlength="600" placeholder="e.g. Red velvet is available, we swapped the ribbon colour."></label><div class="actions"><button class="btn btn-green small" type="submit">${o.status === 'pending_confirmation' ? 'Confirm order' : 'Save revised total'}</button>${o.status === 'confirmed_pending_payment' ? wa(t.confirmed, 'WhatsApp confirmation') : ''}</div></form></div></details>` : ''}
        ${canPayDetails ? `<details class="action" ${o.payment_details_sent_at ? '' : 'open'}><summary>2 · Payment details ${o.payment_details_sent_at ? `<small class="muted">· recorded ${esc(when(o.payment_details_sent_at))}</small>` : ''}</summary><div><p class="muted" style="font-size:.86rem">Record which method and account the customer should use. The details appear on the customer's order page immediately; use the WhatsApp button to send them as well.</p><form class="form-grid" id="payDetailsForm"><div class="three"><label>Method<select name="paymentMethod" required>${METHODS.map((m) => `<option${(o.payment_method || (o.payment_preference.includes('MTN') ? 'MTN Mobile Money' : o.payment_preference.includes('Airtel') ? 'Airtel Money' : o.payment_preference.includes('Bank') ? 'Bank transfer' : o.payment_preference.includes('cash') ? 'Cash on delivery' : '')) === m ? ' selected' : ''}>${m}</option>`).join('')}</select></label><label>Account / registered name<input name="accountName" value="${esc(o.payment_account_name || '')}" placeholder="Name shown on the number"></label><label>Number / account<input name="accountNumber" value="${esc(o.payment_account_number || '')}" placeholder="07xx xxx xxx or bank account"></label></div><div class="two"><label>Reference the customer must use<input name="reference" value="${esc(o.payment_reference || o.order_number)}" required></label><label>Where you shared it<select name="channel"><option value="order_page"${o.payment_details_channel === 'order_page' ? ' selected' : ''}>Order page only</option><option value="whatsapp"${o.payment_details_channel === 'whatsapp' ? ' selected' : ''}>WhatsApp</option><option value="both"${!o.payment_details_channel || o.payment_details_channel === 'both' ? ' selected' : ''}>Order page + WhatsApp</option></select></label></div><label>Instructions <small>optional</small><input name="instructionsNote" value="${esc(o.payment_instructions_note || '')}" maxlength="600" placeholder="e.g. Pay before 6pm so we can bake tonight."></label><div class="actions"><button class="btn btn-green small" type="submit">${o.payment_details_sent_at ? 'Update payment details' : 'Save payment details'}</button>${o.payment_details_sent_at ? wa(t.payment, 'WhatsApp payment details', 'btn-orange') : ''}</div></form></div></details>` : ''}
        ${canApprove ? `<details class="action" ${o.hasPaymentProof || codReady ? 'open' : ''}><summary>3 · ${o.cash_on_delivery_approved ? 'Record cash received & issue receipt' : 'Review payment & issue receipt'}</summary><div>${o.hasPaymentProof ? `<div class="notice good"><b>Customer submitted a payment confirmation · ${esc(when(o.payment_proof_uploaded_at))}</b><p>${esc(o.payment_submission_method || '')} · reference <span class="mono">${esc(o.payment_submission_reference || '')}</span> · <a class="proof-link" target="_blank" rel="noopener" href="/api/admin/payment-proof?order=${encodeURIComponent(o.order_number)}">Open ${esc(o.payment_proof_name || 'proof')} ↗</a></p></div>` : `<p class="muted" style="font-size:.86rem">${o.cash_on_delivery_approved ? 'Once the rider hands over the cash, record it here.' : 'No confirmation uploaded yet. If the customer sent it on WhatsApp, verify it there and record it here.'}</p>`}<form class="form-grid" id="approveForm" style="margin-top:12px"><div class="three"><label>Method verified<select name="approvedMethod">${METHODS.map((m) => `<option${(o.payment_submission_method || o.payment_method || '') === m ? ' selected' : ''}>${m}</option>`).join('')}</select></label><label>Transaction ID / reference<input name="approvedReference" value="${esc(o.payment_submission_reference || '')}" required minlength="3" placeholder="From the MoMo / bank statement"></label><label>Amount received (UGX)<input name="approvedAmount" type="number" min="1" step="1" value="${o.final_total}" required></label></div><div class="actions"><button class="btn btn-green small" type="submit">Approve payment & issue receipt</button></div><p class="muted" style="font-size:.78rem;margin:8px 0 0">Approval locks the totals and creates a GSU-R receipt the customer can open and print.</p></form></div></details>` : ''}
        ${o.payment_approved_at ? `<div class="notice good"><b>Payment approved · ${esc(when(o.payment_approved_at))} · receipt ${esc(o.receipt_number)}</b><p>${esc(o.payment_approved_method)} · ref <span class="mono">${esc(o.payment_approved_reference)}</span> · ${money(o.payment_approved_amount)}${o.hasPaymentProof ? ` · <a target="_blank" rel="noopener" href="/api/admin/payment-proof?order=${encodeURIComponent(o.order_number)}">proof ↗</a>` : ''}</p><div class="actions">${wa(t.approved, 'WhatsApp receipt link')}</div></div>` : ''}
        ${canDispatch || canDeliver ? `<details class="action" open><summary>4 · Delivery</summary><div><form class="form-grid" id="deliveryForm"><label>Update for the customer <small>optional</small><input name="adminNote" maxlength="600" placeholder="e.g. Rider Joseph, 0700 000 000, arriving by 4pm"></label><div class="actions">${canDispatch ? '<button class="btn btn-orange small" type="button" data-act="dispatch">Mark out for delivery</button>' : ''}${canDeliver ? '<button class="btn btn-green small" type="button" data-act="deliver">Mark delivered</button>' : ''}${o.status === 'out_for_delivery' ? wa(t.dispatched, 'WhatsApp dispatch update') : ''}</div></form></div></details>` : ''}
        <details class="action"><summary>Notes</summary><div><form class="form-grid" id="noteForm"><label>Note shown to the customer<textarea name="adminNote" rows="2" maxlength="600">${esc(o.admin_note || '')}</textarea></label><label>Internal note <small>never shown to the customer</small><textarea name="internalNote" rows="2" maxlength="1000">${esc(o.internal_note || '')}</textarea></label><div class="actions"><button class="btn btn-outline small" type="submit">Save notes</button></div></form></div></details>
        ${canCancel ? `<details class="action"><summary>Cancel order</summary><div><form class="form-grid" id="cancelForm"><label>Reason <small>shown to the customer</small><input name="reason" required minlength="3" maxlength="300" placeholder="e.g. Flowers unavailable for that date; refund sent."></label><div class="actions"><button class="btn btn-danger small" type="submit">Cancel this order</button>${o.status === 'cancelled' ? '' : ''}</div></form></div></details>` : ''}
        ${o.status === 'cancelled' ? `<div class="actions">${wa(t.cancelled, 'WhatsApp cancellation')}</div>` : ''}
        <details class="action"><summary>Timeline <small class="muted">· ${o.events.length}</small></summary><div><ul class="timeline">${o.events.map((e) => `<li><div><b>${esc(label(e.type))}</b> <span class="muted">· ${esc(e.actor)}</span>${e.detail ? `<div>${esc(e.detail)}</div>` : ''}<time>${esc(when(e.createdAt))}</time></div></li>`).join('')}</ul></div></details>
      </div>`;

    $('copyTrack').addEventListener('click', async () => { try { await navigator.clipboard.writeText(`${location.origin}${o.trackingPath}`); toast('Order link copied'); } catch { prompt('Order link', `${location.origin}${o.trackingPath}`); } });
    $('confirmForm')?.addEventListener('submit', async (e) => { e.preventDefault(); await act({ action: 'confirm', ...formData(e.currentTarget) }, o.status === 'pending_confirmation' ? 'Order confirmed. Now send the payment details.' : 'Total revised.'); });
    $('payDetailsForm')?.addEventListener('submit', async (e) => { e.preventDefault(); await act({ action: 'payment_details', ...formData(e.currentTarget) }, 'Payment details saved and visible to the customer.'); });
    $('approveForm')?.addEventListener('submit', async (e) => { e.preventDefault(); if (!confirm('Approve this payment and issue the receipt? Totals will be locked.')) return; await act({ action: 'approve_payment', ...formData(e.currentTarget) }, 'Payment approved and receipt issued.'); });
    $('deliveryForm')?.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => { await act({ action: b.dataset.act, ...formData($('deliveryForm')) }, b.dataset.act === 'deliver' ? 'Marked delivered.' : 'Marked out for delivery.'); }));
    $('noteForm')?.addEventListener('submit', async (e) => { e.preventDefault(); await act({ action: 'note', ...formData(e.currentTarget) }, 'Notes saved.'); });
    $('cancelForm')?.addEventListener('submit', async (e) => { e.preventDefault(); if (!confirm('Cancel this order? The customer will see the reason.')) return; await act({ action: 'cancel', ...formData(e.currentTarget) }, 'Order cancelled.'); });
  }

  (async () => {
    try {
      const r = await fetch('/api/admin/session', { cache: 'no-store' });
      const s = await r.json();
      if (!s.configured) return showLogin('The admin desk is not configured yet: set the ADMIN_PASSWORD and ADMIN_SESSION_SECRET secrets (see DEPLOYMENT.md).');
      if (s.signedIn) showDesk(); else showLogin();
    } catch { showLogin('The order service is not reachable.'); }
  })();
  setInterval(() => { if (!$('desk').hidden) loadList(); }, 60000);
})();

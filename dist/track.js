(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
  const money = (n) => `UGX ${Number(n || 0).toLocaleString('en-UG')}`;
  const label = (s) => String(s || '').replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-UG', { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const WHATSAPP = '256771956299';
  const STEPS = [['pending_confirmation', 'Order placed'], ['confirmed_pending_payment', 'Confirmed'], ['payment_approved', 'Payment approved'], ['out_for_delivery', 'Out for delivery'], ['delivered', 'Delivered']];
  const token = new URLSearchParams(location.search).get('token') || '';
  const recent = () => { try { return JSON.parse(localStorage.getItem('gifthub-ug-orders') || '[]'); } catch { return []; } };

  function showLookup() {
    $('lookup').hidden = false; $('orderView').hidden = true;
    const orders = recent();
    if (orders.length) { $('recentOrders').hidden = false; $('recentLinks').innerHTML = orders.slice(0, 8).map((o) => `<a href="track?token=${encodeURIComponent(o.token)}">${esc(o.orderNumber)}</a>`).join(''); }
    $('lookupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = new FormData(e.currentTarget), msg = $('lookupMsg');
      msg.className = 'msg'; msg.textContent = 'Checking…';
      try {
        const r = await fetch('/api/order/lookup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orderNumber: d.get('orderNumber'), phone: d.get('phone') }) });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || 'Order not found.');
        location.href = data.trackingPath;
      } catch (err) { msg.className = 'msg error'; msg.textContent = err.message; }
    });
  }

  let timer = null;
  async function load(silent) {
    try {
      const r = await fetch(`/api/order?token=${encodeURIComponent(token)}`, { cache: 'no-store' });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Order not found.');
      render(data.order);
    } catch (err) {
      if (!silent) { $('lookup').hidden = false; $('orderView').hidden = true; $('lookupMsg').className = 'msg error'; $('lookupMsg').textContent = err.message; }
    }
  }

  function render(o) {
    $('lookup').hidden = true; $('orderView').hidden = false;
    const idx = STEPS.findIndex(([s]) => s === o.status);
    const cancelled = o.status === 'cancelled';
    const canCancel = ['pending_confirmation', 'confirmed_pending_payment'].includes(o.status) && !o.paymentSubmission && !o.paymentApprovedAt;
    const canPay = o.status === 'confirmed_pending_payment' && !o.cashOnDeliveryApproved;
    const pd = o.paymentDetails;
    const banner = cancelled
      ? `<div class="notice bad"><b>This order was cancelled.</b><p>${esc(o.cancellationReason || 'Cancelled')}${o.cancelledBy === 'admin' ? ' · by Gift Store UG' : ''}. Questions? <a href="https://wa.me/${WHATSAPP}?text=${encodeURIComponent(`Hello Gift Store UG, about my cancelled order ${o.orderNumber}…`)}">Message us on WhatsApp</a>.</p></div>`
      : o.status === 'pending_confirmation'
        ? `<div class="notice warn"><b>We are confirming your order.</b><p>Our team is checking availability, delivery and your final total${o.deliveryFeeConfirmed ? '' : ' (your area needs a delivery quote)'}. You will see the confirmed total here, and payment details will follow. Please do not pay yet.</p></div>`
        : o.status === 'confirmed_pending_payment' && o.cashOnDeliveryApproved
          ? `<div class="notice info"><b>Cash on delivery approved.</b><p>Have ${money(o.finalTotal)} ready for the rider. We will update this page when the gift is on its way.</p></div>`
          : o.status === 'confirmed_pending_payment' && !pd
            ? `<div class="notice info"><b>Your order is confirmed: ${money(o.finalTotal)}.</b><p>Payment details are on their way. They will appear here and on WhatsApp. Pay only to the details shown on this page or sent from +256 771 956 299.</p></div>`
            : o.status === 'confirmed_pending_payment' && o.paymentSubmission
              ? `<div class="notice info"><b>Payment confirmation received.</b><p>We are verifying your ${esc(o.paymentSubmission.method || 'payment')} (ref ${esc(o.paymentSubmission.reference)}). You will get a receipt here once approved.</p></div>`
              : o.status === 'confirmed_pending_payment'
                ? `<div class="notice good"><b>Your order is confirmed: pay ${money(o.finalTotal)}.</b><p>Use the payment details below, then attach your confirmation so we can approve it.</p></div>`
                : o.status === 'payment_approved'
                  ? `<div class="notice good"><b>Payment approved. Thank you!</b><p>Your gift is being prepared for ${esc(o.deliveryDate)}. ${o.receiptPath ? `<a href="${esc(o.receiptPath)}">Open your receipt</a>.` : ''}</p></div>`
                  : o.status === 'out_for_delivery'
                    ? `<div class="notice good"><b>Your gift is on its way.</b><p>${o.surprise ? 'We will contact you, not the recipient, as agreed.' : 'Our rider may call the recipient to coordinate hand-over.'}</p></div>`
                    : `<div class="notice good"><b>Delivered${o.deliveredAt ? ` on ${esc(when(o.deliveredAt))}` : ''}.</b><p>Thank you for choosing Gift Store UG. ${o.receiptPath ? `<a href="${esc(o.receiptPath)}">Open your receipt</a>.` : ''}</p></div>`;

    const paymentBox = pd ? `<section class="order-card pay-box" id="paymentDetails"><span class="eyebrow">Pay with ${esc(pd.method)}</span><div class="big">${money(o.finalTotal)}</div>${pd.accountNumber ? `<div><span class="eyebrow">${esc(pd.method.includes('Bank') ? 'Account' : 'Number')}</span><code>${esc(pd.accountNumber)}</code>${pd.accountName ? `<div class="muted" style="margin-top:4px">${esc(pd.accountName)}</div>` : ''}</div>` : ''}<div><span class="eyebrow">Payment reference</span><code>${esc(pd.reference)}</code></div>${pd.note ? `<p class="muted" style="margin:0;font-size:.9rem">${esc(pd.note)}</p>` : ''}<p class="muted" style="margin:0;font-size:.8rem">Gift Store UG never asks for your PIN, OTP or password. Sent ${esc(when(pd.sentAt))}.</p></section>` : '';

    const proofForm = canPay && pd ? `<section class="order-card"><h2>${o.paymentSubmission ? 'Sent a new payment?' : 'Attach your payment confirmation'}</h2><form class="form-grid" id="proofForm"><div class="two"><label>Paid with<select name="method">${['MTN Mobile Money', 'Airtel Money', 'Bank transfer', 'Other'].map((m) => `<option${m === pd.method ? ' selected' : ''}>${m}</option>`).join('')}</select></label><label>Transaction ID / reference<input name="reference" required minlength="3" placeholder="From your confirmation SMS"></label></div><label>Screenshot or PDF <small>JPG, PNG, WebP or PDF, up to 8MB</small><input name="proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required></label><button class="btn btn-green" type="submit">Send for approval</button><p class="msg" id="proofMsg" role="alert"></p></form></section>` : '';

    $('orderView').innerHTML = `
      <div class="detail-head"><div><p class="kicker">Your order</p><h1 style="margin-bottom:6px">${esc(o.recipientName)}’s gift${o.surprise ? ' · surprise' : ''}</h1><div class="link-row" style="align-items:center"><span class="ref-pill">${esc(o.orderNumber)}</span><span class="status-badge ${esc(o.status)}">${esc(label(o.status))}</span></div></div><div class="actions" style="margin:0"><a class="btn btn-outline small" href="https://wa.me/${WHATSAPP}?text=${encodeURIComponent(`Hello Gift Store UG, about my order ${o.orderNumber}: `)}" target="_blank" rel="noopener">WhatsApp us</a>${o.receiptPath ? `<a class="btn btn-green small" href="${esc(o.receiptPath)}">Receipt</a>` : ''}</div></div>
      ${cancelled ? '' : `<div class="steps">${STEPS.map(([s, name], i) => `<div class="${i < idx ? 'done' : i === idx ? 'done current' : ''}"><i>${i < idx ? '✓' : i + 1}</i>${name}</div>`).join('')}</div>`}
      <div class="order-grid">
        <div>
          ${banner}
          ${o.adminNote ? `<div class="notice"><b>Note from Gift Store UG</b><p>${esc(o.adminNote)}</p></div>` : ''}
          ${paymentBox}
          ${proofForm}
          <section class="order-card"><h2>Gifts</h2><div class="line-items">${o.items.map((i) => `<div class="line-item"><div><b>${esc(i.name)} × ${i.quantity}</b><span>${esc(i.package)} · ${esc(i.choice)}</span>${i.message ? `<q>“${esc(i.message)}”</q>` : ''}</div><strong>${money(i.unitPrice * i.quantity)}</strong></div>`).join('')}</div>
            <div class="sum"><div><span>Gifts</span><span>${money(o.status === 'pending_confirmation' ? o.itemsTotal : o.confirmedItemsTotal)}</span></div><div><span>Delivery · ${esc(o.deliveryZone)}</span><span>${o.deliveryFeeConfirmed ? money(o.deliveryFee) : 'To be confirmed'}</span></div><div class="grand"><span>${o.status === 'pending_confirmation' ? 'Estimated total' : 'Total'}</span><span>${money(o.finalTotal)}${o.deliveryFeeConfirmed ? '' : ' + delivery'}</span></div>${o.status === 'pending_confirmation' ? '<small>Final total confirmed by our team before you pay.</small>' : ''}</div></section>
        </div>
        <div>
          <section class="order-card"><h2>Delivery</h2><dl class="kv"><dt>To</dt><dd>${esc(o.recipientName)} · ${esc(o.recipientPhone)}</dd><dt>Address</dt><dd>${esc(o.deliveryAddress)}, ${esc(o.deliveryZone)}</dd><dt>Date</dt><dd>${esc(o.deliveryDate)}${o.deliveryEta ? ` · ${esc(o.deliveryEta)}` : ''}</dd>${o.deliveryNotes ? `<dt>Notes</dt><dd>${esc(o.deliveryNotes)}</dd>` : ''}<dt>Surprise</dt><dd>${o.surprise ? 'Yes, contact the sender first' : 'No, the recipient may be contacted'}</dd><dt>From</dt><dd>${esc(o.customerName)} · ${esc(o.customerPhone)}</dd><dt>Preferred payment</dt><dd>${esc(o.paymentPreference)}</dd><dt>Placed</dt><dd>${esc(when(o.createdAt))}</dd></dl></section>
          ${canCancel ? `<section class="order-card"><h3>Need to cancel?</h3><p class="muted" style="font-size:.9rem">You can cancel online until payment starts.</p><form class="form-grid" id="cancelForm"><label>Reason <small>optional</small><input name="reason" maxlength="300" placeholder="e.g. wrong date"></label><button class="btn btn-danger small" type="submit">Cancel this order</button><p class="msg" id="cancelMsg" role="alert"></p></form></section>` : ''}
          <p class="muted" style="font-size:.8rem">This page is private to this link. Updates every 15 seconds · last change ${esc(when(o.updatedAt))}.</p>
        </div>
      </div>`;
    $('proofForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.currentTarget, msg = $('proofMsg'), btn = form.querySelector('button');
      const body = new FormData(form); body.set('token', token);
      msg.className = 'msg'; msg.textContent = 'Uploading…'; btn.disabled = true;
      try {
        const r = await fetch('/api/order/payment-proof', { method: 'POST', body });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || 'Upload failed.');
        msg.className = 'msg ok'; msg.textContent = 'Received. We will approve it shortly.'; load(true);
      } catch (err) { msg.className = 'msg error'; msg.textContent = err.message; } finally { btn.disabled = false; }
    });
    $('cancelForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!confirm('Cancel this order?')) return;
      const msg = $('cancelMsg');
      try {
        const r = await fetch('/api/order/cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, reason: new FormData(e.currentTarget).get('reason') }) });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || 'Could not cancel.');
        render(data.order);
      } catch (err) { msg.className = 'msg error'; msg.textContent = err.message; }
    });
    const saved = recent();
    if (!saved.some((x) => x.token === token)) { saved.unshift({ orderNumber: o.orderNumber, token, at: Date.now() }); localStorage.setItem('gifthub-ug-orders', JSON.stringify(saved.slice(0, 10))); }
    clearTimeout(timer);
    if (!['delivered', 'cancelled'].includes(o.status)) timer = setTimeout(() => load(true), 15000);
  }

  if (/^[a-f0-9]{64}$/.test(token)) load(false); else showLookup();
})();

(() => {
  const esc = (v) => String(v ?? '').replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
  const money = (n) => `UGX ${Number(n || 0).toLocaleString('en-UG')}`;
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-UG', { dateStyle: 'long', timeStyle: 'short' }) : '');
  const token = new URLSearchParams(location.search).get('token') || '';
  const box = document.getElementById('receipt');
  if (/^[a-f0-9]{64}$/.test(token)) document.getElementById('backToOrder').href = `track?token=${encodeURIComponent(token)}`;
  (async () => {
    try {
      const r = await fetch(`/api/receipt?token=${encodeURIComponent(token)}`, { cache: 'no-store' });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Receipt not found.');
      const x = data.receipt;
      document.title = `Receipt ${x.receiptNumber} | Gift Store UG`;
      box.innerHTML = `
        <div class="receipt-head"><div><div class="receipt-brand"><img src="assets/gift-store-icon-192.png" alt=""><span>Gift Store <em>UG</em></span></div><p class="muted" style="margin:10px 0 0;font-size:.85rem">Liberty Tower, Shop L3A-04, Kampala Road, Kampala<br>+256 771 956 299 · info@creedmotions.store</p></div><div class="receipt-meta"><span class="eyebrow">Official receipt</span><b>${esc(x.receiptNumber)}</b><div>Issued ${esc(when(x.issuedAt))}</div><div>Order ${esc(x.orderNumber)}</div><div class="paid-stamp">PAID</div></div></div>
        <div class="receipt-cols"><div><span class="eyebrow">Received from</span><b>${esc(x.customerName)}</b><br>${esc(x.customerPhone)}${x.customerEmail ? `<br>${esc(x.customerEmail)}` : ''}</div><div><span class="eyebrow">Delivered to</span><b>${esc(x.recipientName)}</b><br>${esc(x.deliveryAddress)}, ${esc(x.deliveryZone)}<br>Delivery date ${esc(x.deliveryDate)}</div></div>
        <table><thead><tr><th>Gift</th><th>Qty</th><th>Amount</th></tr></thead><tbody>${x.items.map((i) => `<tr><td><b>${esc(i.name)}</b><br><span class="muted">${esc(i.package)} · ${esc(i.choice)}</span></td><td>${i.quantity}</td><td>${money(i.unitPrice * i.quantity)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td colspan="2">Gifts (confirmed)</td><td>${money(x.confirmedItemsTotal)}</td></tr><tr><td colspan="2">Delivery · ${esc(x.deliveryZone)}</td><td>${money(x.deliveryFee)}</td></tr><tr><td colspan="2">Total paid</td><td>${money(x.paymentAmount)}</td></tr></tfoot></table>
        <div class="receipt-cols" style="margin-top:22px"><div><span class="eyebrow">Payment</span>${esc(x.paymentMethod)}<br>Reference <span class="mono">${esc(x.paymentReference)}</span><br>Approved ${esc(when(x.paymentApprovedAt))}</div><div><span class="eyebrow">Status</span>${esc(String(x.status).replaceAll('_', ' '))}${x.deliveredAt ? `<br>Delivered ${esc(when(x.deliveredAt))}` : ''}</div></div>
        <p class="receipt-foot">Thank you for choosing Gift Store UG. Flowers, cakes and personalised items are prepared to order; see our refund policy at giftstoreug.creedmotions.store/refund-policy. This receipt was generated from order ${esc(x.orderNumber)} and can be verified by contacting us with the receipt number.</p>`;
    } catch (err) {
      box.innerHTML = `<div class="notice bad"><b>Receipt unavailable</b><p>${esc(err.message)}</p></div>`;
    }
  })();
})();

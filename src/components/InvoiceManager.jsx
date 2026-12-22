import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

function currentMonth() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  return { monthStr: `${y}-${m}-01`, dueStr: `${y}-${m}-07` }
}

export default function InvoiceManager({ propertyId }) {
  const [invoices, setInvoices] = useState([])
  const [tenants, setTenants] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => { if (propertyId) { loadInvoices(); loadTenants() } }, [propertyId])

  async function loadInvoices() {
    setLoading(true)
    const { data } = await supabase
      .from('invoices')
      .select('*, tenants(full_name, phone)')
      .eq('property_id', propertyId)
      .order('billing_month', { ascending: false })
    setInvoices(data || [])
    setLoading(false)
  }

  async function loadTenants() {
    const { data } = await supabase
      .from('tenants')
      .select('*, rooms(base_rent)')
      .eq('property_id', propertyId)
      .eq('status', 'active')
    setTenants(data || [])
  }

  // Charges saved for this month that are not yet linked to an invoice
  async function loadUnlinkedCharges(monthStr) {
    const { data } = await supabase
      .from('extra_charges')
      .select('id, tenant_id, amount')
      .eq('property_id', propertyId)
      .eq('billing_month', monthStr)
      .is('invoice_id', null)
    return data || []
  }

  async function generateInvoices() {
    setBusy(true)
    setMsg('')
    const { monthStr, dueStr } = currentMonth()

    // Tenants who already have an invoice this month are skipped
    const { data: existing } = await supabase
      .from('invoices')
      .select('tenant_id')
      .eq('property_id', propertyId)
      .eq('billing_month', monthStr)
    const alreadyBilled = new Set((existing || []).map(i => i.tenant_id))

    const unlinked = await loadUnlinkedCharges(monthStr)

    let created = 0
    let skipped = 0
    for (const t of tenants) {
      if (alreadyBilled.has(t.id)) { skipped++; continue }

      const baseRent = t.rooms?.base_rent || 0
      const mine = unlinked.filter(c => c.tenant_id === t.id)
      const chargeTotal = mine.reduce((s, c) => s + c.amount, 0)

      const { data: inv, error } = await supabase.from('invoices').insert({
        tenant_id: t.id,
        property_id: propertyId,
        billing_month: monthStr,
        base_rent: baseRent,
        food_charges: 0,
        electricity: 0,
        other_charges: chargeTotal,
        discount: 0,
        total_amount: baseRent + chargeTotal,
        status: 'pending',
        due_date: dueStr,
      }).select().single()
      if (error || !inv) continue

      if (mine.length > 0) {
        await supabase.from('extra_charges')
          .update({ invoice_id: inv.id })
          .in('id', mine.map(c => c.id))
      }
      created++
    }

    setMsg(`✓ Generated ${created} invoice${created !== 1 ? 's' : ''}${skipped ? `, skipped ${skipped} already billed this month` : ''}`)
    setBusy(false)
    loadInvoices()
  }

  async function applyCharges() {
    setBusy(true)
    setMsg('')
    const { monthStr } = currentMonth()
    const unlinked = await loadUnlinkedCharges(monthStr)

    const { data: monthInvoices } = await supabase
      .from('invoices')
      .select('id, tenant_id, other_charges, total_amount, status')
      .eq('property_id', propertyId)
      .eq('billing_month', monthStr)

    let applied = 0
    for (const inv of monthInvoices || []) {
      const mine = unlinked.filter(c => c.tenant_id === inv.tenant_id)
      if (mine.length === 0) continue
      const sum = mine.reduce((s, c) => s + c.amount, 0)

      // If the invoice was already paid, the new charges are still owed, so it goes back to pending
      const update = {
        other_charges: (inv.other_charges || 0) + sum,
        total_amount: inv.total_amount + sum,
      }
      if (inv.status === 'paid') update.status = 'pending'

      const { error } = await supabase.from('invoices').update(update).eq('id', inv.id)
      if (error) continue

      await supabase.from('extra_charges')
        .update({ invoice_id: inv.id })
        .in('id', mine.map(c => c.id))
      applied++
    }

    setMsg(applied > 0
      ? `✓ Added charges to ${applied} invoice${applied !== 1 ? 's' : ''}`
      : 'No unlinked charges to add')
    setBusy(false)
    loadInvoices()
  }

  async function markPending(inv) {
    const name = inv.tenants?.full_name
    if (!confirm(`Mark ${name}'s invoice as pending? Only do this if the full amount was not received.`)) return
    setBusy(true)
    setMsg('')
    const { error } = await supabase
      .from('invoices')
      .update({ status: 'pending', paid_at: null })
      .eq('id', inv.id)
    setMsg(error ? `Could not update: ${error.message}` : `✓ ${name}'s invoice is now pending`)
    setBusy(false)
    loadInvoices()
  }

  const statusColors = {
    pending: { bg: '#FAEEDA', color: '#854F0B' },
    paid: { bg: '#EAF3DE', color: '#27500A' },
    overdue: { bg: '#FCEBEB', color: '#791F1F' },
    waived: { bg: '#F1EFE8', color: '#666' },
  }

  return (
    <div>
      <div style={styles.headerRow}>
        <div>
          <h3 style={styles.title}>Invoices</h3>
          {msg && <p style={{ fontSize: 13, color: '#1D9E75', margin: '2px 0 0' }}>{msg}</p>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={applyCharges} disabled={busy || invoices.length === 0} style={styles.secondaryBtnSmall}>
            Apply charges
          </button>
          <button onClick={generateInvoices} disabled={busy || tenants.length === 0} style={styles.primaryBtnSmall}>
            {busy ? 'Working...' : '+ Generate this month'}
          </button>
        </div>
      </div>

      {loading ? <p style={{ color: '#666', fontSize: 14 }}>Loading...</p> :
        invoices.length === 0 ? <p style={{ color: '#666', fontSize: 14 }}>No invoices yet. Click "Generate this month" to create invoices for all active tenants.</p> : (
        <div style={styles.list}>
          {invoices.map(inv => {
            const sc = statusColors[inv.status] || statusColors.pending
            return (
              <div key={inv.id} style={styles.row}>
                <div style={{ flex: 1 }}>
                  <p style={styles.name}>{inv.tenants?.full_name}</p>
                  <p style={styles.sub}>
                    {new Date(inv.billing_month).toLocaleString('en-IN', { month: 'long', year: 'numeric' })} · Due {new Date(inv.due_date).toLocaleDateString('en-IN')}
                    {inv.other_charges > 0 && ` · incl. ₹${inv.other_charges.toLocaleString('en-IN')} charges`}
                  </p>
                  {inv.status === 'paid' && inv.paid_at && (
                    <p style={styles.paidOn}>
                      Paid on {new Date(inv.paid_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </p>
                  )}
                </div>
                <span style={{ fontSize: 14, fontWeight: 500 }}>₹{inv.total_amount.toLocaleString('en-IN')}</span>
                <span style={{ ...styles.badge, background: sc.bg, color: sc.color }}>{inv.status}</span>
                {inv.status === 'paid' && (
                  <button onClick={() => markPending(inv)} disabled={busy} style={styles.markPendingBtn}>
                    Mark pending
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

const styles = {
  headerRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 },
  title: { fontSize: 16, fontWeight: 600, margin: 0 },
  primaryBtnSmall: { padding: '7px 14px', fontSize: 13, fontWeight: 500, borderRadius: 8, border: 'none', background: '#1D9E75', color: 'white', cursor: 'pointer' },
  secondaryBtnSmall: { padding: '7px 14px', fontSize: 13, fontWeight: 500, borderRadius: 8, border: '1px solid #ddd', background: 'white', color: '#333', cursor: 'pointer' },
  list: { background: 'white', borderRadius: 10, overflow: 'hidden' },
  row: { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderBottom: '1px solid #f0f0f0' },
  name: { margin: 0, fontSize: 14, fontWeight: 500 },
  sub: { margin: '2px 0 0', fontSize: 12, color: '#666' },
  paidOn: { margin: '2px 0 0', fontSize: 12, color: '#27500A' },
  badge: { fontSize: 11, padding: '3px 8px', borderRadius: 99, fontWeight: 500, textTransform: 'capitalize' },
  markPendingBtn: { fontSize: 12, padding: '5px 10px', borderRadius: 8, border: '1px solid #F5C77E', background: '#FFF8EB', color: '#854F0B', cursor: 'pointer', whiteSpace: 'nowrap' },
}
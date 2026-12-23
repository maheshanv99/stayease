import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

function currentMonth() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  return { monthStr: `${y}-${m}-01`, dueStr: `${y}-${m}-07` }
}

const rupees = n => `₹${Number(n || 0).toLocaleString('en-IN')}`
const monthLabel = s => new Date(s).toLocaleString('en-IN', { month: 'short', year: 'numeric' })
const dateLabel = s => new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })

export default function InvoiceManager({ propertyId }) {
  const [invoices, setInvoices] = useState([])
  const [tenants, setTenants] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const [search, setSearch] = useState('')
  const [monthFilter, setMonthFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')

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

  // Monthly meal plan price per tenant (0 if no plan)
  async function loadFoodCharges(tenantIds) {
    const map = {}
    if (tenantIds.length === 0) return { map, error: null }
    const { data, error } = await supabase
      .from('tenant_food_subs')
      .select('tenant_id, food_plans(monthly_price)')
      .in('tenant_id', tenantIds)
    if (error) return { map, error }
    for (const s of data || []) {
      map[s.tenant_id] = Number(s.food_plans?.monthly_price || 0)
    }
    return { map, error: null }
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

    const { map: foodMap, error: foodErr } = await loadFoodCharges(tenants.map(t => t.id))
    if (foodErr) {
      setMsg('Could not read meal plans: ' + foodErr.message)
      setBusy(false)
      return
    }

    let created = 0
    let skipped = 0
    let withFood = 0
    for (const t of tenants) {
      if (alreadyBilled.has(t.id)) { skipped++; continue }

      const baseRent = Number(t.custom_rent ?? t.rooms?.base_rent ?? 0)
      const foodCharges = foodMap[t.id] || 0
      if (foodCharges > 0) withFood++
      const mine = unlinked.filter(c => c.tenant_id === t.id)
      const chargeTotal = mine.reduce((s, c) => s + Number(c.amount || 0), 0)

      const { data: inv, error } = await supabase.from('invoices').insert({
        tenant_id: t.id,
        property_id: propertyId,
        billing_month: monthStr,
        base_rent: baseRent,
        food_charges: foodCharges,
        electricity: 0,
        other_charges: chargeTotal,
        discount: 0,
        total_amount: baseRent + foodCharges + chargeTotal,
        amount_paid: 0,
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

    const parts = [`Generated ${created} invoice${created !== 1 ? 's' : ''}`]
    if (withFood) parts.push(`${withFood} with meal charges`)
    if (skipped) parts.push(`skipped ${skipped} already billed this month`)
    setMsg('✓ ' + parts.join(', '))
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
      .select('id, tenant_id, other_charges, total_amount, amount_paid')
      .eq('property_id', propertyId)
      .eq('billing_month', monthStr)

    let applied = 0
    for (const inv of monthInvoices || []) {
      const mine = unlinked.filter(c => c.tenant_id === inv.tenant_id)
      if (mine.length === 0) continue
      const sum = mine.reduce((s, c) => s + Number(c.amount || 0), 0)
      const newTotal = Number(inv.total_amount) + sum
      const paidSoFar = Number(inv.amount_paid || 0)

      const { error } = await supabase.from('invoices').update({
        other_charges: Number(inv.other_charges || 0) + sum,
        total_amount: newTotal,
        status: paidSoFar >= newTotal ? 'paid' : 'pending',
      }).eq('id', inv.id)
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

  // Filters
  const months = [...new Set(invoices.map(i => i.billing_month))].sort().reverse()
  const filtered = invoices.filter(inv => {
    if (monthFilter !== 'all' && inv.billing_month !== monthFilter) return false
    if (statusFilter !== 'all' && inv.status !== statusFilter) return false
    if (search && !(inv.tenants?.full_name || '').toLowerCase().includes(search.toLowerCase())) return false
    return true
  })

  // Totals for the rows currently shown
  const totals = filtered.reduce((t, inv) => {
    const paid = Number(inv.amount_paid || 0)
    t.billed += Number(inv.total_amount || 0)
    t.paid += paid
    t.balance += Math.max(0, Number(inv.total_amount || 0) - paid)
    return t
  }, { billed: 0, paid: 0, balance: 0 })

  const statusStyle = {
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
          {msg && <p style={styles.msg}>{msg}</p>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={applyCharges} disabled={busy || invoices.length === 0} style={styles.secondaryBtn}>
            Apply charges
          </button>
          <button onClick={generateInvoices} disabled={busy || tenants.length === 0} style={styles.primaryBtn}>
            {busy ? 'Working...' : '+ Generate this month'}
          </button>
        </div>
      </div>

      {/* Filters */}
      <div style={styles.filterBar}>
        <input
          placeholder="Search tenant name"
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={styles.search}
        />
        <select value={monthFilter} onChange={e => setMonthFilter(e.target.value)} style={styles.select}>
          <option value="all">All months</option>
          {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} style={styles.select}>
          <option value="all">All statuses</option>
          <option value="pending">Pending</option>
          <option value="paid">Paid</option>
          <option value="overdue">Overdue</option>
          <option value="waived">Waived</option>
        </select>
        <span style={styles.count}>Showing {filtered.length} of {invoices.length}</span>
      </div>

      {/* Totals for the rows shown */}
      <div style={styles.summary}>
        <div style={styles.summaryItem}><span style={styles.summaryLabel}>Billed</span><span style={styles.summaryVal}>{rupees(totals.billed)}</span></div>
        <div style={styles.summaryItem}><span style={styles.summaryLabel}>Collected</span><span style={{ ...styles.summaryVal, color: '#27500A' }}>{rupees(totals.paid)}</span></div>
        <div style={styles.summaryItem}><span style={styles.summaryLabel}>Balance due</span><span style={{ ...styles.summaryVal, color: totals.balance > 0 ? '#B45309' : '#111827' }}>{rupees(totals.balance)}</span></div>
      </div>

      {loading ? <p style={styles.muted}>Loading...</p> :
        invoices.length === 0 ? <p style={styles.muted}>No invoices yet. Click "Generate this month" to create invoices for all active tenants.</p> :
        filtered.length === 0 ? <p style={styles.muted}>No invoices match these filters.</p> : (
        <div style={styles.tableWrap}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Tenant</th>
                <th style={styles.th}>Month</th>
                <th style={styles.th}>Due</th>
                <th style={{ ...styles.th, textAlign: 'right' }}>Rent</th>
                <th style={{ ...styles.th, textAlign: 'right' }}>Food</th>
                <th style={{ ...styles.th, textAlign: 'right' }}>Charges</th>
                <th style={{ ...styles.th, textAlign: 'right' }}>Total</th>
                <th style={{ ...styles.th, textAlign: 'right' }}>Paid</th>
                <th style={{ ...styles.th, textAlign: 'right' }}>Balance</th>
                <th style={styles.th}>Status</th>
                <th style={styles.th}>Paid on</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(inv => {
                const paid = Number(inv.amount_paid || 0)
                const balance = Math.max(0, Number(inv.total_amount) - paid)
                const sc = statusStyle[inv.status] || statusStyle.pending
                return (
                  <tr key={inv.id} style={styles.tr}>
                    <td style={{ ...styles.td, fontWeight: 500 }}>{inv.tenants?.full_name}</td>
                    <td style={styles.td}>{monthLabel(inv.billing_month)}</td>
                    <td style={styles.td}>{dateLabel(inv.due_date)}</td>
                    <td style={{ ...styles.td, textAlign: 'right' }}>{rupees(inv.base_rent)}</td>
                    <td style={{ ...styles.td, textAlign: 'right' }}>{rupees(inv.food_charges)}</td>
                    <td style={{ ...styles.td, textAlign: 'right' }}>{rupees(inv.other_charges)}</td>
                    <td style={{ ...styles.td, textAlign: 'right', fontWeight: 600 }}>{rupees(inv.total_amount)}</td>
                    <td style={{ ...styles.td, textAlign: 'right' }}>{rupees(paid)}</td>
                    <td style={{ ...styles.td, textAlign: 'right', color: balance > 0 ? '#B45309' : '#6B7280', fontWeight: balance > 0 ? 600 : 400 }}>{rupees(balance)}</td>
                    <td style={styles.td}>
                      <span style={{ ...styles.badge, background: sc.bg, color: sc.color }}>{inv.status}</span>
                    </td>
                    <td style={{ ...styles.td, color: '#6B7280' }}>
                      {inv.status === 'paid' && inv.paid_at ? dateLabel(inv.paid_at) : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

const styles = {
  headerRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14, flexWrap: 'wrap', gap: 10 },
  title: { fontSize: 18, fontWeight: 600, margin: 0, color: '#111827' },
  msg: { fontSize: 13, color: '#1D9E75', margin: '4px 0 0' },
  primaryBtn: { padding: '9px 16px', fontSize: 13, fontWeight: 600, borderRadius: 10, border: 'none', background: '#1D9E75', color: 'white', cursor: 'pointer' },
  secondaryBtn: { padding: '9px 16px', fontSize: 13, fontWeight: 500, borderRadius: 10, border: '1px solid #D1D5DB', background: 'white', color: '#374151', cursor: 'pointer' },
  filterBar: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 },
  search: { padding: '9px 12px', fontSize: 13, borderRadius: 10, border: '1px solid #D1D5DB', minWidth: 220, outline: 'none' },
  select: { padding: '9px 12px', fontSize: 13, borderRadius: 10, border: '1px solid #D1D5DB', background: 'white' },
  count: { fontSize: 12, color: '#6B7280', marginLeft: 'auto' },
  summary: { display: 'flex', gap: 12, marginBottom: 12, flexWrap: 'wrap' },
  summaryItem: { background: 'white', border: '1px solid #E5E7EB', borderRadius: 12, padding: '10px 16px', display: 'flex', flexDirection: 'column', gap: 2, minWidth: 150 },
  summaryLabel: { fontSize: 11, color: '#6B7280', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600 },
  summaryVal: { fontSize: 18, fontWeight: 700, color: '#111827' },
  muted: { color: '#6B7280', fontSize: 14 },
  tableWrap: { background: 'white', border: '1px solid #E5E7EB', borderRadius: 12, overflowX: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 980 },
  th: { textAlign: 'left', padding: '10px 12px', background: '#F9FAFB', color: '#6B7280', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, borderBottom: '1px solid #E5E7EB', position: 'sticky', top: 0, whiteSpace: 'nowrap' },
  tr: { borderBottom: '1px solid #F3F4F6' },
  td: { padding: '10px 12px', color: '#111827', whiteSpace: 'nowrap' },
  badge: { fontSize: 11, padding: '3px 9px', borderRadius: 99, fontWeight: 600, textTransform: 'capitalize' },
}
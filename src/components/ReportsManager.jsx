import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'

const TABS = [
  { key: 'summary', label: 'Summary' },
  { key: 'rent', label: 'Rent' },
  { key: 'payments', label: 'Payments' },
  { key: 'maintenance', label: 'Maintenance' },
  { key: 'charges', label: 'Charges' },
  { key: 'overdue', label: 'Overdue' },
]

const BADGE = {
  paid: { bg: '#EAF3DE', color: '#27500A' },
  success: { bg: '#EAF3DE', color: '#27500A' },
  pending: { bg: '#FAEEDA', color: '#854F0B' },
  overdue: { bg: '#FCEBEB', color: '#791F1F' },
  failed: { bg: '#FCEBEB', color: '#791F1F' },
  refunded: { bg: '#F1EFE8', color: '#555' },
  waived: { bg: '#F1EFE8', color: '#555' },
}

const pad = n => String(n).padStart(2, '0')
const toDateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayStr = () => toDateStr(new Date())
const rupees = n => `₹${Number(n || 0).toLocaleString('en-IN')}`
const dateLabel = s => s
  ? new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  : '—'
const dateTimeLabel = s => s
  ? new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—'
const monthLabel = s => s ? new Date(s + 'T00:00:00').toLocaleString('en-IN', { month: 'short', year: 'numeric' }) : '—'
const balanceOf = i => Math.max(0, Number(i.total_amount || 0) - Number(i.amount_paid || 0))
const daysLate = due => Math.max(0, Math.floor((new Date(todayStr() + 'T00:00:00') - new Date(due + 'T00:00:00')) / 86400000))
const sum = (arr, f) => arr.reduce((s, x) => s + Number(f(x) || 0), 0)

function computeRange({ mode, month, year, customFrom, customTo }) {
  if (mode === 'yearly') return { start: `${year}-01-01`, end: `${year}-12-31`, label: `Year ${year}` }
  if (mode === 'custom') return { start: customFrom, end: customTo, label: `${dateLabel(customFrom)} to ${dateLabel(customTo)}` }
  const [y, m] = month.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return {
    start: `${month}-01`,
    end: `${month}-${pad(last)}`,
    label: new Date(y, m - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' }),
  }
}

function summaryRows(stats) {
  return [
    { label: 'Rent billed', value: stats.billed },
    { label: 'Collected (rent + charges)', value: stats.collected },
    { label: 'Refunded', value: stats.refunded },
    { label: 'Still due', value: stats.balance },
    { label: 'Extra charges billed', value: stats.extra },
    { label: 'Maintenance cost', value: stats.maintenanceCost },
    { label: 'Net (collected minus maintenance)', value: stats.net },
    { label: 'Advance from new tenants', value: stats.advance },
  ]
}

const ACTIONS_COLUMN = { label: 'Actions', actions: true, value: () => '' }
const REFUND_COLUMN = { label: 'Refund', refund: true, value: () => '' }

function buildTable(tab, report, search, statusFilter) {
  if (!report) return { columns: [], rows: [] }
  const q = search.trim().toLowerCase()
  const byText = text => !q || (text || '').toLowerCase().includes(q)

  if (tab === 'summary') {
    return {
      columns: [
        { label: 'Item', value: r => r.label },
        { label: 'Amount', value: r => r.value, money: true },
      ],
      rows: summaryRows(report.stats),
    }
  }

  if (tab === 'rent') {
    const rows = report.invoices
      .filter(i => (statusFilter === 'all' || i.status === statusFilter) && byText(i.tenants?.full_name))
      .sort((a, b) => (a.tenants?.full_name || '').localeCompare(b.tenants?.full_name || ''))
    return {
      columns: [
        { label: 'Tenant', value: i => i.tenants?.full_name || '', bold: true },
        { label: 'Room', value: i => i.tenants?.rooms?.room_number || '' },
        { label: 'Month', value: i => monthLabel(i.billing_month) },
        { label: 'Due', value: i => dateLabel(i.due_date) },
        { label: 'Total', value: i => Number(i.total_amount || 0), money: true },
        { label: 'Paid', value: i => Number(i.amount_paid || 0), money: true },
        { label: 'Balance', value: balanceOf, money: true, highlight: true },
        { label: 'Status', value: i => i.status, badge: true },
        ACTIONS_COLUMN,
      ],
      rows,
    }
  }

  if (tab === 'payments') {
    const rows = report.payments
      .filter(p => (statusFilter === 'all' || p.status === statusFilter) && byText(p.tenants?.full_name))
      .sort((a, b) => new Date(b.paid_at) - new Date(a.paid_at))
    return {
      columns: [
        { label: 'Date', value: p => dateTimeLabel(p.paid_at) },
        { label: 'Tenant', value: p => p.tenants?.full_name || '', bold: true },
        { label: 'Month', value: p => monthLabel(p.invoices?.billing_month) },
        { label: 'Mode', value: p => (p.payment_mode || '').toUpperCase() },
        { label: 'Reference', value: p => p.razorpay_payment_id || 'Cash' },
        { label: 'Amount', value: p => Number(p.amount || 0), money: true },
        { label: 'Status', value: p => p.status, badge: true },
        REFUND_COLUMN,
      ],
      rows,
    }
  }

  if (tab === 'maintenance') {
    const rows = report.maintenance
      .filter(m => byText(m.title))
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    return {
      columns: [
        { label: 'Raised', value: m => dateLabel(m.created_at) },
        { label: 'Issue', value: m => m.title || '', bold: true },
        { label: 'Category', value: m => m.category || 'other' },
        { label: 'Status', value: m => (m.status || '').replace('_', ' ') },
        { label: 'Cost', value: m => Number(m.cost_spent || 0), money: true },
      ],
      rows,
    }
  }

  if (tab === 'charges') {
    const rows = report.extras
      .filter(c => byText(c.tenants?.full_name))
      .sort((a, b) => (a.tenants?.full_name || '').localeCompare(b.tenants?.full_name || ''))
    return {
      columns: [
        { label: 'Month', value: c => monthLabel(c.billing_month) },
        { label: 'Tenant', value: c => c.tenants?.full_name || '', bold: true },
        { label: 'Charge', value: c => c.label || '' },
        { label: 'Notes', value: c => c.notes || '' },
        { label: 'Amount', value: c => Number(c.amount || 0), money: true },
      ],
      rows,
    }
  }

  // overdue: invoices in this period with money still owed past the due date
  const rows = report.invoices
    .filter(i => balanceOf(i) > 0 && i.due_date < report.today && byText(i.tenants?.full_name))
    .sort((a, b) => balanceOf(b) - balanceOf(a))
  return {
    columns: [
      { label: 'Tenant', value: i => i.tenants?.full_name || '', bold: true },
      { label: 'Room', value: i => i.tenants?.rooms?.room_number || '' },
      { label: 'Month', value: i => monthLabel(i.billing_month) },
      { label: 'Due', value: i => dateLabel(i.due_date) },
      { label: 'Days late', value: i => daysLate(i.due_date) },
      { label: 'Balance', value: balanceOf, money: true, highlight: true },
      ACTIONS_COLUMN,
    ],
    rows,
  }
}

function exportCsv(columns, rows, filename) {
  const cols = columns.filter(c => !c.actions && !c.refund)
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = [
    cols.map(c => esc(c.label)).join(','),
    ...rows.map(r => cols.map(c => esc(c.value(r))).join(',')),
  ]
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export default function ReportsManager({ propertyId }) {
  const [mode, setMode] = useState('monthly')
  const [month, setMonth] = useState(() => todayStr().slice(0, 7))
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date()
    return toDateStr(new Date(d.getFullYear(), d.getMonth(), 1))
  })
  const [customTo, setCustomTo] = useState(() => todayStr())

  const [tab, setTab] = useState('summary')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')

  const [propertyName, setPropertyName] = useState('')
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionMsg, setActionMsg] = useState('')
  const [refunding, setRefunding] = useState(null)
  const [refundReason, setRefundReason] = useState('')

  const yearOptions = [0, 1, 2, 3].map(i => new Date().getFullYear() - i)
  const range = useMemo(
    () => computeRange({ mode, month, year, customFrom, customTo }),
    [mode, month, year, customFrom, customTo]
  )

  useEffect(() => { if (propertyId) loadPropertyName() }, [propertyId])
  useEffect(() => { if (propertyId) loadReport(range.start, range.end) }, [propertyId, range.start, range.end])

  async function loadPropertyName() {
    const { data } = await supabase.from('pg_properties').select('name').eq('id', propertyId).single()
    setPropertyName(data?.name || '')
  }

  async function loadReport(start, end) {
    setLoading(true)
    setError('')
    const startIso = new Date(start + 'T00:00:00').toISOString()
    const endIso = new Date(end + 'T23:59:59.999').toISOString()

    const [invRes, payRes, extRes, mtRes, joinRes, activeRes, roomRes] = await Promise.all([
      supabase.from('invoices').select('*, tenants(full_name, phone, rooms(room_number))')
        .eq('property_id', propertyId).gte('billing_month', start).lte('billing_month', end),
      supabase.from('payments').select('*, tenants(full_name, phone), invoices(billing_month, total_amount, amount_paid)')
        .eq('property_id', propertyId).gte('paid_at', startIso).lte('paid_at', endIso),
      supabase.from('extra_charges').select('*, tenants(full_name)')
        .eq('property_id', propertyId).gte('billing_month', start).lte('billing_month', end),
      supabase.from('maintenance_requests').select('*')
        .eq('property_id', propertyId).gte('created_at', startIso).lte('created_at', endIso),
      supabase.from('tenants').select('id, full_name, advance_amount, move_in_date, rooms(room_number)')
        .eq('property_id', propertyId).gte('move_in_date', start).lte('move_in_date', end),
      supabase.from('tenants').select('id').eq('property_id', propertyId).eq('status', 'active'),
      supabase.from('rooms').select('total_beds').eq('property_id', propertyId),
    ])

    const failed = [invRes, payRes, extRes, mtRes, joinRes].find(r => r.error)
    if (failed) setError(failed.error.message)

    const invoices = invRes.data || []
    const payments = payRes.data || []
    const extras = extRes.data || []
    const maintenance = mtRes.data || []
    const joined = joinRes.data || []
    const totalBeds = sum(roomRes.data || [], r => r.total_beds)
    const occupied = (activeRes.data || []).length
    const successPayments = payments.filter(p => p.status === 'success')

    const stats = {
      billed: sum(invoices, i => i.total_amount),
      collected: sum(successPayments, p => p.amount),
      refunded: sum(payments.filter(p => p.status === 'refunded'), p => p.amount),
      balance: sum(invoices, balanceOf),
      extra: sum(extras, c => c.amount),
      maintenanceCost: sum(maintenance, m => m.cost_spent),
      advance: sum(joined, t => t.advance_amount),
      occupied,
      totalBeds,
    }
    stats.net = stats.collected - stats.maintenanceCost

    setReport({ invoices, payments, successCount: successPayments.length, extras, maintenance, joined, stats, today: todayStr() })
    setLoading(false)
  }

  function handleRemind(inv) {
    const phone = (inv.tenants?.phone || '').replace(/\D/g, '').slice(-10)
    if (phone.length !== 10) {
      setActionMsg(`No valid phone number saved for ${inv.tenants?.full_name || 'this tenant'}`)
      return
    }
    const text = `Hi ${inv.tenants?.full_name || ''}, your rent of ${rupees(balanceOf(inv))} for ${monthLabel(inv.billing_month)} was due ${dateLabel(inv.due_date)}. Please pay through StayEase. Thank you.`
    window.open(`https://wa.me/91${phone}?text=${encodeURIComponent(text)}`, '_blank')
  }

  async function handleCashPaid(inv) {
    const balance = balanceOf(inv)
    const input = window.prompt(
      `Cash received from ${inv.tenants?.full_name}? Balance due is ₹${balance}. Enter the amount:`,
      String(balance)
    )
    if (input === null) return
    const amt = Math.round(Number(input) * 100) / 100
    if (!(amt > 0) || amt > balance + 0.001) {
      setActionMsg(`Enter an amount between ₹1 and ₹${balance}`)
      return
    }

    setBusy(true)
    setActionMsg('')
    const paidAt = new Date().toISOString()
    const newPaid = Math.round((Number(inv.amount_paid || 0) + amt) * 100) / 100
    const fullyPaid = newPaid >= Number(inv.total_amount) - 0.001

    const { error: pErr } = await supabase.from('payments').insert({
      invoice_id: inv.id,
      tenant_id: inv.tenant_id,
      property_id: inv.property_id,
      amount: amt,
      payment_mode: 'cash',
      status: 'success',
      paid_at: paidAt,
    })
    if (pErr) {
      setActionMsg('Could not record payment: ' + pErr.message)
      setBusy(false)
      return
    }

    const update = { amount_paid: newPaid, status: fullyPaid ? 'paid' : 'pending' }
    if (fullyPaid) update.paid_at = paidAt
    const { error: uErr } = await supabase.from('invoices').update(update).eq('id', inv.id)
    if (uErr) {
      setActionMsg('Payment saved, but the invoice could not be updated: ' + uErr.message)
      setBusy(false)
      return
    }

    setActionMsg(`✓ ${rupees(amt)} cash recorded for ${inv.tenants?.full_name}`)
    setBusy(false)
    loadReport(range.start, range.end)
  }

  async function handleRefund(p) {
    if (!p.razorpay_payment_id) {
      // Cash payment: mark refunded and reduce the invoice balance here
      if (!window.confirm(`Mark this cash payment of ${rupees(p.amount)} as refunded?`)) return
      setBusy(true)
      setActionMsg('')
      const { error: pErr } = await supabase.from('payments').update({ status: 'refunded' }).eq('id', p.id)
      if (pErr) {
        setActionMsg('Could not mark as refunded: ' + pErr.message)
        setBusy(false)
        return
      }
      const total = Number(p.invoices?.total_amount || 0)
      const newPaid = Math.max(0, Math.round((Number(p.invoices?.amount_paid || 0) - Number(p.amount)) * 100) / 100)
      const fullyPaid = newPaid >= total - 0.001
      const update = { amount_paid: newPaid, status: fullyPaid ? 'paid' : 'pending' }
      if (!fullyPaid) update.paid_at = null
      const { error: uErr } = await supabase.from('invoices').update(update).eq('id', p.invoice_id)
      if (uErr) {
        setActionMsg('Payment marked refunded, but the invoice could not be updated: ' + uErr.message)
        setBusy(false)
        return
      }
      setActionMsg(`✓ Cash payment of ${rupees(p.amount)} marked as refunded`)
      setBusy(false)
      loadReport(range.start, range.end)
      return
    }

    setRefunding(p)
    setRefundReason('')
  }

  async function confirmRefund() {
    if (!refunding) return
    setBusy(true)
    setActionMsg('')
    const { data, error: fnErr } = await supabase.functions.invoke('process-refund', {
      body: {
        paymentId: refunding.id,
        razorpayPaymentId: refunding.razorpay_payment_id,
        amount: refunding.amount,
        reason: refundReason || 'Refund by admin',
      },
    })
    if (fnErr || data?.error) {
      setActionMsg(`❌ ${fnErr?.message || data?.error}`)
    } else {
      setActionMsg(`✓ Refund of ${rupees(refunding.amount)} processed for ${refunding.tenants?.full_name}`)
    }
    setRefunding(null)
    setBusy(false)
    loadReport(range.start, range.end)
  }

  const table = useMemo(
    () => buildTable(tab, report, search, statusFilter),
    [tab, report, search, statusFilter]
  )

  function handleExport() {
    if (!report) return
    exportCsv(table.columns, table.rows, `stayease-${tab}-${range.start}-to-${range.end}.csv`)
  }

  function renderCell(col, row) {
    if (col.actions) {
      if (balanceOf(row) <= 0) return '—'
      return (
        <div style={{ display: 'flex', gap: 6 }}>
          <button disabled={busy} onClick={() => handleRemind(row)} style={styles.remindBtn}>📣 Remind</button>
          <button disabled={busy} onClick={() => handleCashPaid(row)} style={styles.cashBtn}>✓ Cash</button>
        </div>
      )
    }
    if (col.refund) {
      if (row.status !== 'success') return '—'
      return (
        <button disabled={busy} onClick={() => handleRefund(row)} style={styles.refundBtn}>↩ Refund</button>
      )
    }
    const v = col.value(row)
    if (col.money) return rupees(v)
    if (col.badge) {
      const b = BADGE[v] || { bg: '#F3F4F6', color: '#444' }
      return <span style={{ ...styles.badge, background: b.bg, color: b.color }}>{v}</span>
    }
    return v
  }

  const stats = report?.stats
  const overdueCount = report ? report.invoices.filter(i => balanceOf(i) > 0 && i.due_date < report.today).length : 0
  const occupancyPct = stats && stats.totalBeds > 0 ? Math.round((stats.occupied / stats.totalBeds) * 100) : 0
  const bars = stats ? [
    { label: 'Collected', value: stats.collected, color: '#1D9E75' },
    { label: 'Still due', value: stats.balance, color: '#EF9F27' },
    { label: 'Maintenance', value: stats.maintenanceCost, color: '#D85A30' },
  ] : []
  const maxBar = Math.max(1, ...bars.map(b => b.value))

  const filterOptions = tab === 'rent'
    ? [['all', 'All statuses'], ['paid', 'Paid'], ['pending', 'Pending'], ['overdue', 'Overdue']]
    : tab === 'payments'
      ? [['all', 'All payments'], ['success', 'Success'], ['refunded', 'Refunded'], ['failed', 'Failed']]
      : null

  return (
    <div>
      <div style={styles.header}>
        <h3 style={styles.title}>Reports</h3>
        <p style={styles.subtitle}>{propertyName || 'Your PG'}</p>
      </div>

      {/* Period filters */}
      <div style={styles.filterCard}>
        <div style={styles.segment}>
          {[['monthly', 'Month'], ['yearly', 'Year'], ['custom', 'Custom dates']].map(([k, label]) => (
            <button key={k} onClick={() => setMode(k)}
              style={{ ...styles.segBtn, ...(mode === k ? styles.segBtnActive : {}) }}>
              {label}
            </button>
          ))}
        </div>

        {mode === 'monthly' && (
          <input type="month" value={month}
            onChange={e => { if (e.target.value) setMonth(e.target.value) }} style={styles.input} />
        )}

        {mode === 'yearly' && (
          <select value={year} onChange={e => setYear(Number(e.target.value))} style={styles.input}>
            {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        )}

        {mode === 'custom' && (
          <>
            <input type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)} style={styles.input} />
            <span style={styles.muted}>to</span>
            <input type="date" value={customTo} onChange={e => setCustomTo(e.target.value)} style={styles.input} />
          </>
        )}

        <button onClick={handleExport} disabled={!report} style={styles.exportBtn}>⬇ Export CSV</button>
      </div>

      <p style={styles.rangeLabel}>{range.label}</p>

      {/* Tabs */}
      <div style={styles.tabs}>
        {TABS.map(t => (
          <button key={t.key} onClick={() => { setTab(t.key); setSearch(''); setStatusFilter('all'); setActionMsg('') }}
            style={{ ...styles.tab, ...(tab === t.key ? styles.tabActive : {}) }}>
            {t.label}
          </button>
        ))}
      </div>

      {error && <p style={styles.error}>Could not load everything: {error}</p>}
      {actionMsg && <p style={styles.actionMsg}>{actionMsg}</p>}

      {loading ? <p style={styles.muted}>Loading report…</p> : !report ? null : (
        <>
          {tab === 'summary' && (
            <>
              <div style={styles.cards}>
                {[
                  { label: 'Rent billed', value: rupees(stats.billed), sub: `${report.invoices.length} invoices` },
                  { label: 'Collected', value: rupees(stats.collected), sub: `${report.successCount} payments`, color: '#27500A' },
                  { label: 'Refunded', value: rupees(stats.refunded), sub: 'Money returned', color: stats.refunded > 0 ? '#791F1F' : undefined },
                  { label: 'Still due', value: rupees(stats.balance), sub: `${overdueCount} overdue`, color: stats.balance > 0 ? '#B45309' : undefined },
                  { label: 'Extra charges', value: rupees(stats.extra), sub: `${report.extras.length} charges` },
                  { label: 'Maintenance cost', value: rupees(stats.maintenanceCost), sub: `${report.maintenance.length} requests`, color: '#791F1F' },
                  { label: 'Net', value: rupees(stats.net), sub: 'Collected minus maintenance', color: stats.net >= 0 ? '#27500A' : '#791F1F' },
                  { label: 'Advance received', value: rupees(stats.advance), sub: `${report.joined.length} new tenants` },
                  { label: 'Occupancy now', value: `${occupancyPct}%`, sub: `${stats.occupied} of ${stats.totalBeds} beds` },
                ].map(c => (
                  <div key={c.label} style={styles.card}>
                    <p style={styles.cardLabel}>{c.label}</p>
                    <p style={{ ...styles.cardVal, color: c.color || '#111827' }}>{c.value}</p>
                    <p style={styles.cardSub}>{c.sub}</p>
                  </div>
                ))}
              </div>

              <div style={styles.panel}>
                <p style={styles.panelTitle}>Where the money went</p>
                {bars.map(b => (
                  <div key={b.label} style={styles.barRow}>
                    <span style={styles.barLabel}>{b.label}</span>
                    <div style={styles.barTrack}>
                      <div style={{ width: `${(b.value / maxBar) * 100}%`, height: '100%', background: b.color, borderRadius: 6 }} />
                    </div>
                    <span style={styles.barVal}>{rupees(b.value)}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'payments' && (
            <div style={styles.cards}>
              {[
                { label: 'Total collected', value: rupees(stats.collected), color: '#27500A' },
                { label: 'Total refunded', value: rupees(stats.refunded), color: '#791F1F' },
                { label: 'Net collected', value: rupees(stats.collected - stats.refunded) },
              ].map(c => (
                <div key={c.label} style={styles.card}>
                  <p style={styles.cardLabel}>{c.label}</p>
                  <p style={{ ...styles.cardVal, color: c.color || '#111827' }}>{c.value}</p>
                </div>
              ))}
            </div>
          )}

          {tab !== 'summary' && (
            <>
              <div style={styles.toolbar}>
                <input
                  placeholder={tab === 'maintenance' ? 'Search by issue' : 'Search by tenant name'}
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  style={styles.search}
                />
                {filterOptions && (
                  <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} style={styles.input}>
                    {filterOptions.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                  </select>
                )}
                <span style={styles.count}>{table.rows.length} row{table.rows.length !== 1 ? 's' : ''}</span>
              </div>

              {table.rows.length === 0 ? (
                <p style={styles.muted}>Nothing matches these filters.</p>
              ) : (
                <div style={styles.tableWrap}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        {table.columns.map(c => (
                          <th key={c.label} style={{ ...styles.th, textAlign: c.money ? 'right' : 'left' }}>{c.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {table.rows.map((r, idx) => (
                        <tr key={r.id || idx} style={styles.tr}>
                          {table.columns.map(c => (
                            <td key={c.label} style={{
                              ...styles.td,
                              textAlign: c.money ? 'right' : 'left',
                              fontWeight: c.bold ? 600 : 400,
                              color: c.highlight && Number(c.value(r)) > 0 ? '#B45309' : '#111827',
                            }}>
                              {renderCell(c, r)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* Refund confirmation (Razorpay payments) */}
      {refunding && (
        <div style={styles.overlay} onClick={() => setRefunding(null)}>
          <div style={styles.modal} onClick={e => e.stopPropagation()}>
            <h3 style={{ marginTop: 0, color: '#111827' }}>Process refund</h3>
            <p style={{ fontSize: 13, color: '#6B7280', margin: '0 0 16px' }}>
              Refunding <strong>{rupees(refunding.amount)}</strong> to <strong>{refunding.tenants?.full_name}</strong>
            </p>
            <div style={{ marginBottom: 12 }}>
              <label style={styles.label}>Reason (optional)</label>
              <input style={styles.modalInput} placeholder="e.g. Tenant vacated early"
                value={refundReason} onChange={e => setRefundReason(e.target.value)} />
            </div>
            <div style={styles.warningBox}>
              ⚠️ This refunds {rupees(refunding.amount)} to the tenant's original payment method and marks the invoice as pending.
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button onClick={() => setRefunding(null)} style={styles.secondaryBtn}>Cancel</button>
              <button onClick={confirmRefund} disabled={busy} style={styles.confirmRefundBtn}>
                Confirm refund {rupees(refunding.amount)}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const styles = {
  header: { marginBottom: 12 },
  title: { fontSize: 18, fontWeight: 600, margin: 0, color: '#111827' },
  subtitle: { fontSize: 13, color: '#6B7280', margin: '2px 0 0' },
  filterCard: { background: '#fff', border: '1px solid #E5E7EB', borderRadius: 14, padding: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 12 },
  segment: { display: 'inline-flex', background: '#F3F4F6', borderRadius: 10, padding: 3 },
  segBtn: { padding: '7px 14px', fontSize: 13, border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', color: '#4B5563', fontWeight: 500 },
  segBtnActive: { background: '#fff', color: '#111827', boxShadow: '0 1px 2px rgba(0,0,0,0.08)' },
  input: { padding: '8px 12px', fontSize: 13, borderRadius: 10, border: '1px solid #D1D5DB', background: '#fff' },
  exportBtn: { marginLeft: 'auto', padding: '8px 14px', fontSize: 13, fontWeight: 500, borderRadius: 10, border: '1px solid #D1D5DB', background: '#fff', color: '#374151', cursor: 'pointer' },
  rangeLabel: { fontSize: 15, fontWeight: 600, color: '#111827', margin: '0 0 12px' },
  tabs: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 },
  tab: { padding: '8px 14px', fontSize: 13, borderRadius: 999, border: '1px solid #E5E7EB', background: '#fff', cursor: 'pointer', color: '#4B5563', fontWeight: 500 },
  tabActive: { background: '#0F6E56', color: '#fff', border: '1px solid #0F6E56' },
  toolbar: { display: 'flex', gap: 10, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' },
  search: { padding: '8px 12px', fontSize: 13, borderRadius: 10, border: '1px solid #D1D5DB', minWidth: 240, outline: 'none' },
  count: { fontSize: 12, color: '#6B7280', marginLeft: 'auto' },
  cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 12, marginBottom: 14 },
  card: { background: '#fff', border: '1px solid #E5E7EB', borderRadius: 14, padding: '14px 16px' },
  cardLabel: { fontSize: 11, color: '#6B7280', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, margin: 0 },
  cardVal: { fontSize: 20, fontWeight: 700, margin: '6px 0 0' },
  cardSub: { fontSize: 12, color: '#6B7280', margin: '4px 0 0' },
  panel: { background: '#fff', border: '1px solid #E5E7EB', borderRadius: 14, padding: 16, marginBottom: 14 },
  panelTitle: { fontSize: 14, fontWeight: 600, margin: '0 0 12px', color: '#111827' },
  barRow: { display: 'grid', gridTemplateColumns: '120px 1fr 110px', gap: 12, alignItems: 'center', marginBottom: 10 },
  barLabel: { fontSize: 13, color: '#374151' },
  barTrack: { height: 12, background: '#F3F4F6', borderRadius: 6, overflow: 'hidden' },
  barVal: { fontSize: 13, fontWeight: 600, textAlign: 'right' },
  tableWrap: { background: '#fff', border: '1px solid #E5E7EB', borderRadius: 14, overflowX: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 640 },
  th: { textAlign: 'left', padding: '10px 12px', background: '#F9FAFB', color: '#6B7280', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, borderBottom: '1px solid #E5E7EB', whiteSpace: 'nowrap' },
  tr: { borderBottom: '1px solid #F3F4F6' },
  td: { padding: '10px 12px', whiteSpace: 'nowrap' },
  badge: { fontSize: 11, padding: '3px 9px', borderRadius: 99, fontWeight: 600, textTransform: 'capitalize' },
  remindBtn: { padding: '6px 10px', fontSize: 12, fontWeight: 500, borderRadius: 8, border: '1px solid #A7F3D0', background: '#ECFDF5', color: '#065F46', cursor: 'pointer' },
  cashBtn: { padding: '6px 10px', fontSize: 12, fontWeight: 500, borderRadius: 8, border: '1px solid #D1D5DB', background: '#fff', color: '#374151', cursor: 'pointer' },
  refundBtn: { padding: '6px 10px', fontSize: 12, fontWeight: 500, borderRadius: 8, border: '1px solid #F5C77E', background: '#FFF8EB', color: '#854F0B', cursor: 'pointer' },
  actionMsg: { fontSize: 13, color: '#065F46', margin: '0 0 12px' },
  muted: { color: '#6B7280', fontSize: 14 },
  error: { color: '#B91C1C', fontSize: 13, margin: '0 0 12px' },
  overlay: { position: 'fixed', inset: 0, background: 'rgba(17, 24, 39, 0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 16 },
  modal: { background: '#fff', borderRadius: 16, padding: 24, width: 400, maxWidth: '100%', boxShadow: '0 20px 40px rgba(0, 0, 0, 0.15)' },
  label: { fontSize: 12, color: '#6B7280', display: 'block', marginBottom: 4 },
  modalInput: { padding: '9px 12px', fontSize: 14, borderRadius: 10, border: '1px solid #D1D5DB', width: '100%', boxSizing: 'border-box' },
  warningBox: { background: '#FAEEDA', borderRadius: 10, padding: '10px 12px', fontSize: 13, color: '#854F0B' },
  secondaryBtn: { padding: '10px 18px', fontSize: 14, borderRadius: 10, border: '1px solid #D1D5DB', background: '#fff', color: '#374151', cursor: 'pointer', flex: 1 },
  confirmRefundBtn: { padding: '10px 18px', fontSize: 14, fontWeight: 600, borderRadius: 10, border: 'none', background: '#D85A30', color: '#fff', cursor: 'pointer', flex: 1 },
}
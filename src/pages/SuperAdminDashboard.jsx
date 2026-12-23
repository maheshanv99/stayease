import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import BroadcastPanel from '../components/BroadcastPanel'
import { validateOwner, getFunctionError } from '../lib/validateOwner'
import { openWhatsApp, loginShareText, OWNER_TEMPLATES } from '../lib/whatsapp'

const PLANS = [
  { key: 'basic',    label: 'Basic',    price: 499,  rooms: 20 },
  { key: 'standard', label: 'Standard', price: 899,  rooms: 50 },
  { key: 'premium',  label: 'Premium',  price: 1199, rooms: 999 },
]

const STATUS_COLORS = {
  active:   { bg: '#EAF3DE', color: '#27500A' },
  inactive: { bg: '#FCEBEB', color: '#791F1F' },
  trial:    { bg: '#FAEEDA', color: '#854F0B' },
}

const PAY_COLORS = {
  success:  { bg: '#EAF3DE', color: '#27500A' },
  refunded: { bg: '#F1EFE8', color: '#555' },
  failed:   { bg: '#FCEBEB', color: '#791F1F' },
}

const APP_URL = window.location.origin

const EDIT_FIELDS = [
  ['fullName', 'Full name'],
  ['email',    'Email (this is their login)'],
  ['phone',    'Phone'],
  ['pgName',   'PG name'],
  ['address',  'Address'],
]

const REPORT_VIEWS = [
  { key: 'subscriptions', label: 'Subscriptions' },
  { key: 'payments',      label: 'Rent payments' },
]

const pad = n => String(n).padStart(2, '0')
const toDateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayStr = () => toDateStr(new Date())
const rupees = n => `₹${Number(n || 0).toLocaleString('en-IN')}`
const dateTimeLabel = s => s
  ? new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—'
const monthLabel = s => s ? new Date(s + 'T00:00:00').toLocaleString('en-IN', { month: 'short', year: 'numeric' }) : '—'

function computeRange({ mode, month, year, customFrom, customTo }) {
  if (mode === 'yearly') return { start: `${year}-01-01`, end: `${year}-12-31` }
  if (mode === 'custom') return { start: customFrom, end: customTo }
  const [y, m] = month.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return { start: `${month}-01`, end: `${month}-${pad(last)}` }
}

function exportCsv(rows, filename) {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = [
    ['Date', 'Tenant', 'PG', 'Month', 'Mode', 'Reference', 'Amount', 'Status'].map(esc).join(','),
    ...rows.map(r => [r.date, r.tenant, r.pg, r.month, r.mode, r.reference, r.amount, r.status].map(esc).join(',')),
  ]
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export default function SuperAdminDashboard() {
  const { profile, signOut } = useAuth()

  const [owners, setOwners]             = useState([])
  const [loading, setLoading]           = useState(true)
  const [activeTab, setActiveTab]       = useState('owners')
  const [showAddOwner, setShowAddOwner] = useState(false)
  const [editOwner, setEditOwner]       = useState(null)
  const [msg, setMsg]                   = useState('')
  const [credentials, setCredentials]   = useState(null)
  const [editDetails, setEditDetails]   = useState(null)

  // Reports tab
  const [reportView, setReportView]     = useState('subscriptions')
  const [periodMode, setPeriodMode]     = useState('monthly')
  const [month, setMonth]               = useState(() => todayStr().slice(0, 7))
  const [year, setYear]                 = useState(() => new Date().getFullYear())
  const [customFrom, setCustomFrom]     = useState(() => {
    const d = new Date()
    return toDateStr(new Date(d.getFullYear(), d.getMonth(), 1))
  })
  const [customTo, setCustomTo]         = useState(() => todayStr())
  const [payments, setPayments]         = useState([])
  const [payLoading, setPayLoading]     = useState(false)
  const [payError, setPayError]         = useState('')
  const [payStatus, setPayStatus]       = useState('all')
  const [paySearch, setPaySearch]       = useState('')

  // Add owner form
  const [fName, setFName]             = useState('')
  const [fEmail, setFEmail]           = useState('')
  const [fPhone, setFPhone]           = useState('')
  const [fPlan, setFPlan]             = useState('basic')
  const [fPGName, setFPGName]         = useState('')
  const [fAddress, setFAddress]       = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [saving, setSaving]           = useState(false)

  const yearOptions = [0, 1, 2, 3].map(i => new Date().getFullYear() - i)
  const range = useMemo(
    () => computeRange({ mode: periodMode, month, year, customFrom, customTo }),
    [periodMode, month, year, customFrom, customTo]
  )

  useEffect(() => { loadOwners() }, [])

  useEffect(() => {
    if (activeTab === 'reports' && reportView === 'payments') loadPayments()
  }, [activeTab, reportView, range.start, range.end])

  async function loadOwners() {
    setLoading(true)

    const { data: ownerProfiles } = await supabase
      .from('profiles')
      .select('*')
      .eq('role', 'owner')
      .order('created_at', { ascending: false })

    if (!ownerProfiles) { setLoading(false); return }

    const enriched = await Promise.all(ownerProfiles.map(async owner => {
      const { data: properties } = await supabase
        .from('pg_properties')
        .select('id, name, address, is_active')
        .eq('owner_id', owner.id)

      const propertyIds = (properties || []).map(p => p.id)
      let tenantCount = 0
      let roomCount = 0

      if (propertyIds.length > 0) {
        const { count: tc } = await supabase
          .from('tenants')
          .select('*', { count: 'exact', head: true })
          .in('property_id', propertyIds)
          .eq('status', 'active')

        const { count: rc } = await supabase
          .from('rooms')
          .select('*', { count: 'exact', head: true })
          .in('property_id', propertyIds)

        tenantCount = tc || 0
        roomCount   = rc || 0
      }

      return { ...owner, properties: properties || [], tenantCount, roomCount }
    }))

    setOwners(enriched)
    setLoading(false)
  }

  async function loadPayments() {
    setPayLoading(true)
    setPayError('')
    const startIso = new Date(range.start + 'T00:00:00').toISOString()
    const endIso = new Date(range.end + 'T23:59:59.999').toISOString()
    const { data, error } = await supabase
      .from('payments')
      .select('*, tenants(full_name), invoices(billing_month)')
      .gte('paid_at', startIso)
      .lte('paid_at', endIso)
      .order('paid_at', { ascending: false })
    if (error) setPayError(error.message)
    setPayments(data || [])
    setPayLoading(false)
  }

  function showMsg(text) {
    setMsg(text)
    setTimeout(() => setMsg(''), 3000)
  }

  function resetAddForm() {
    setFName(''); setFEmail(''); setFPhone('')
    setFPlan('basic'); setFPGName(''); setFAddress('')
    setFieldErrors({})
  }

  async function handleAddOwner(e) {
    e.preventDefault()
    setMsg('')

    const errs = validateOwner({
      fullName: fName, email: fEmail, phone: fPhone,
      plan: fPlan, pgName: fPGName,
    })
    setFieldErrors(errs)
    if (Object.keys(errs).length > 0) return

    const payload = {
      email: fEmail.trim(),
      fullName: fName.trim(),
      phone: fPhone.replace(/\D/g, ''),
      plan: fPlan,
      pgName: fPGName.trim(),
      address: fAddress.trim(),
    }

    setSaving(true)
    try {
      let { data, error } = await supabase.functions.invoke('create-owner', { body: payload })

      // Old login from a deleted owner: ask before reusing it
      if (!error && data?.needsReactivation) {
        const ok = confirm(`${data.message}\n\nEmail: ${payload.email}\n\nReactivate this owner?`)
        if (!ok) return

        const retry = await supabase.functions.invoke('create-owner', {
          body: { ...payload, reactivate: true },
        })
        data = retry.data
        error = retry.error
      }

      if (error || data?.error) {
        setMsg(`❌ ${await getFunctionError(error, data)}`)
        return
      }

      setCredentials({
        email: payload.email,
        password: data.tempPassword,
        pgName: payload.pgName,
        name: payload.fullName,
        phone: payload.phone,
      })
      resetAddForm()
      setShowAddOwner(false)
      loadOwners()
    } catch (err) {
      setMsg(`❌ ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  function openEditDetails(owner) {
    const pg = owner.properties?.[0] || {}
    setEditDetails({
      owner,
      propertyId: pg.id || null,
      form: {
        fullName: owner.full_name || '',
        email:    owner.email || '',
        phone:    owner.phone || '',
        pgName:   pg.name || '',
        address:  pg.address || '',
      },
      errors: {},
      serverError: '',
      saving: false,
    })
  }

  async function saveEditDetails(e) {
    e.preventDefault()
    const { owner, propertyId, form } = editDetails

    const errs = validateOwner({ ...form, plan: owner.subscription_plan })
    if (Object.keys(errs).length > 0) {
      setEditDetails(d => ({ ...d, errors: errs, serverError: '' }))
      return
    }

    setEditDetails(d => ({ ...d, saving: true, errors: {}, serverError: '' }))

    const { data, error } = await supabase.functions.invoke('update-owner', {
      body: { ownerId: owner.id, propertyId, ...form },
    })

    if (error || data?.error) {
      const serverError = await getFunctionError(error, data)
      setEditDetails(d => ({ ...d, saving: false, errors: data?.errors || {}, serverError }))
      return
    }

    setEditDetails(null)
    showMsg(`✓ ${form.fullName} updated`)
    loadOwners()
  }

  async function deleteOwner(owner) {
    if (!confirm(`Delete ${owner.full_name} and their PG? This cannot be undone.`)) return

    const { data, error } = await supabase.functions.invoke('delete-owner', {
      body: { ownerId: owner.id },
    })

    if (error || data?.error) {
      alert(await getFunctionError(error, data))
      return
    }
    showMsg(`✓ ${owner.full_name} deleted`)
    loadOwners()
  }

  async function toggleStatus(owner) {
    const newStatus = owner.subscription_status === 'active' ? 'inactive' : 'active'
    await supabase.from('profiles')
      .update({ subscription_status: newStatus })
      .eq('id', owner.id)
    showMsg(`✓ ${owner.full_name} ${newStatus === 'active' ? 'activated' : 'deactivated'}`)
    loadOwners()
  }

  async function updatePlan(owner, planKey) {
    const p = PLANS.find(x => x.key === planKey)
    await supabase.from('profiles').update({
      subscription_plan: planKey,
      max_rooms: p.rooms,
    }).eq('id', owner.id)
    setEditOwner(null)
    showMsg(`✓ ${owner.full_name} plan updated to ${p.label}`)
    loadOwners()
  }

  async function updateSubEnd(owner, date) {
    await supabase.from('profiles').update({ subscription_end: date }).eq('id', owner.id)
    showMsg('✓ Subscription end date updated')
    loadOwners()
  }

  async function updateCustomPrice(owner, rawValue) {
    const val = rawValue === '' ? null : parseInt(rawValue, 10)
    await supabase.from('profiles').update({ custom_price: val }).eq('id', owner.id)
    showMsg(val != null ? `✓ Custom price set to ₹${val}/mo` : '✓ Custom price cleared')
    loadOwners()
  }

  function effectivePrice(owner) {
    if (owner.custom_price != null) return owner.custom_price
    return PLANS.find(p => p.key === owner.subscription_plan)?.price || 499
  }

  const totalOwners  = owners.length
  const activeOwners = owners.filter(o => o.subscription_status === 'active').length
  const totalRevenue = owners
    .filter(o => o.subscription_status === 'active')
    .reduce((s, o) => s + effectivePrice(o), 0)
  const totalTenants = owners.reduce((s, o) => s + o.tenantCount, 0)
  const totalPGs     = owners.reduce((s, o) => s + o.properties.length, 0)

  // Map property id -> PG name, for the payments list
  const pgNameById = useMemo(() => {
    const map = {}
    owners.forEach(o => o.properties.forEach(p => { map[p.id] = p.name }))
    return map
  }, [owners])

  // Active owners only, for group messages
  const ownerRecipients = owners
    .filter(o => o.subscription_status === 'active')
    .map(o => ({
      id: o.id,
      name: o.full_name,
      phone: o.phone,
      pg: o.properties?.[0]?.name || '',
    }))

  const paymentRows = useMemo(() => {
    const q = paySearch.trim().toLowerCase()
    return payments
      .map(p => ({
        id: p.id,
        date: dateTimeLabel(p.paid_at),
        tenant: p.tenants?.full_name || '',
        pg: pgNameById[p.property_id] || '',
        month: monthLabel(p.invoices?.billing_month),
        mode: (p.payment_mode || '').toUpperCase(),
        reference: p.razorpay_payment_id || 'Cash',
        amount: Number(p.amount || 0),
        status: p.status,
      }))
      .filter(r => (payStatus === 'all' || r.status === payStatus)
        && (!q || r.tenant.toLowerCase().includes(q) || r.pg.toLowerCase().includes(q)))
  }, [payments, payStatus, paySearch, pgNameById])

  const payCollected = payments.filter(p => p.status === 'success').reduce((s, p) => s + Number(p.amount || 0), 0)
  const payRefunded  = payments.filter(p => p.status === 'refunded').reduce((s, p) => s + Number(p.amount || 0), 0)

  const fieldErr = key => fieldErrors[key]
    ? <p style={styles.fieldError}>{fieldErrors[key]}</p>
    : null

  const TAB_LABELS = {
    owners:    '👤 Owners',
    reports:   '📊 Reports',
    broadcast: '📣 Communicate',
  }

  return (
    <div style={styles.page}>
      <div style={styles.topbar}>
        <div>
          <h2 style={styles.logo}>🏠 StayEase</h2>
          <span style={styles.adminBadge}>Super Admin</span>
        </div>
        <div style={styles.topbarRight}>
          <span style={styles.userName}>{profile?.full_name}</span>
          <button onClick={signOut} style={styles.logoutBtn}>Log out</button>
        </div>
      </div>

      {/* Stats */}
      <div style={styles.statsStrip}>
        <div style={styles.statCard}>
          <p style={styles.statLabel}>Total PG owners</p>
          <p style={styles.statVal}>{totalOwners}</p>
          <p style={styles.statSub}>{activeOwners} active</p>
        </div>
        <div style={styles.statCard}>
          <p style={styles.statLabel}>Total PGs</p>
          <p style={styles.statVal}>{totalPGs}</p>
        </div>
        <div style={styles.statCard}>
          <p style={styles.statLabel}>Total tenants</p>
          <p style={styles.statVal}>{totalTenants}</p>
        </div>
        <div style={{ ...styles.statCard, background: '#EAF3DE' }}>
          <p style={styles.statLabel}>Monthly revenue</p>
          <p style={{ ...styles.statVal, color: '#27500A' }}>₹{totalRevenue.toLocaleString('en-IN')}</p>
          <p style={styles.statSub}>from active subscriptions</p>
        </div>
        <div style={{ ...styles.statCard, background: '#E6F1FB' }}>
          <p style={styles.statLabel}>Yearly revenue</p>
          <p style={{ ...styles.statVal, color: '#185FA5' }}>₹{(totalRevenue * 12).toLocaleString('en-IN')}</p>
          <p style={styles.statSub}>projected</p>
        </div>
      </div>

      {/* Tabs */}
      <div style={styles.tabBar}>
        {Object.keys(TAB_LABELS).map(t => (
          <button key={t} onClick={() => setActiveTab(t)}
            style={{ ...styles.tabBtn, ...(activeTab === t ? styles.tabBtnActive : {}) }}>
            {TAB_LABELS[t]}
          </button>
        ))}
        <button onClick={() => setShowAddOwner(true)} style={styles.addBtn}>+ Add PG owner</button>
      </div>

      {msg && !showAddOwner && <div style={styles.msgBar}>{msg}</div>}

      <div style={styles.content}>

        {/* Communicate */}
        {activeTab === 'broadcast' && (
          <BroadcastPanel
            title="Message PG owners"
            recipients={ownerRecipients}
            templates={OWNER_TEMPLATES}
            pgName="StayEase"
            groupScope="super_admin"
          />
        )}

        {/* Owners */}
        {activeTab === 'owners' && (
          loading ? <p style={{ color: '#666' }}>Loading...</p> :
          owners.length === 0 ? <p style={{ color: '#666' }}>No PG owners yet. Add your first one!</p> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {owners.map(owner => {
                const plan   = PLANS.find(p => p.key === owner.subscription_plan) || PLANS[0]
                const sc     = STATUS_COLORS[owner.subscription_status] || STATUS_COLORS.active
                const isEdit = editOwner === owner.id
                const subEnd = owner.subscription_end ? new Date(owner.subscription_end) : null
                const expiringSoon = subEnd && (subEnd - new Date()) < 7 * 24 * 60 * 60 * 1000

                return (
                  <div key={owner.id}
                    style={{ ...styles.ownerCard, ...(owner.subscription_status === 'inactive' ? styles.ownerCardInactive : {}) }}>
                    <div style={styles.ownerCardTop}>
                      <div style={styles.ownerAvatar}>
                        {owner.full_name?.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                      </div>

                      <div style={{ flex: 1 }}>
                        <div style={styles.ownerNameRow}>
                          <span style={styles.ownerName}>{owner.full_name}</span>
                          <span style={{ ...styles.badge, background: sc.bg, color: sc.color }}>
                            {owner.subscription_status}
                          </span>
                          <span style={{ ...styles.badge, background: '#F1EFE8', color: '#444' }}>
                            {plan.label} · ₹{effectivePrice(owner)}/mo
                            {owner.custom_price != null && <span style={{ color: '#854F0B' }}> (custom)</span>}
                          </span>
                          {expiringSoon && (
                            <span style={{ ...styles.badge, background: '#FAEEDA', color: '#854F0B' }}>
                              ⚠️ Expires {subEnd.toLocaleDateString('en-IN')}
                            </span>
                          )}
                        </div>
                        <p style={styles.ownerSub}>
                          {owner.phone || 'No phone'} · {owner.properties.length} PG{owner.properties.length !== 1 ? 's' : ''} · {owner.roomCount} rooms · {owner.tenantCount} tenants
                        </p>
                        {owner.properties.length > 0 && (
                          <p style={styles.ownerPGs}>{owner.properties.map(p => p.name).join(' · ')}</p>
                        )}
                        {owner.subscription_end && (
                          <p style={{ ...styles.ownerSub, color: expiringSoon ? '#854F0B' : '#999' }}>
                            Subscription ends: {subEnd.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                          </p>
                        )}
                      </div>

                      <div style={styles.ownerActions}>
                        <button onClick={() => toggleStatus(owner)}
                          style={{ ...styles.actionBtn, ...(owner.subscription_status === 'active' ? styles.deactivateBtn : styles.activateBtn) }}>
                          {owner.subscription_status === 'active' ? '⏸ Deactivate' : '▶ Activate'}
                        </button>
                        <button onClick={() => openEditDetails(owner)} style={styles.actionBtn}>
                          📝 Edit details
                        </button>
                        <button onClick={() => setEditOwner(isEdit ? null : owner.id)} style={styles.actionBtn}>
                          ✏️ Edit plan
                        </button>
                        <button onClick={() => deleteOwner(owner)} style={{ ...styles.actionBtn, color: '#D85A30' }}>
                          🗑 Delete
                        </button>
                      </div>
                    </div>

                    {isEdit && (
                      <div style={styles.editPanel}>
                        <p style={styles.editPanelTitle}>Edit subscription</p>
                        <div style={styles.editPanelRow}>
                          <div style={{ flex: 2 }}>
                            <label style={styles.label}>Plan</label>
                            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                              {PLANS.map(p => (
                                <button key={p.key} type="button" onClick={() => updatePlan(owner, p.key)}
                                  style={{ ...styles.planBtn, ...(owner.subscription_plan === p.key ? styles.planBtnActive : {}) }}>
                                  {p.label}<br />
                                  <span style={{ fontSize: 11, fontWeight: 400 }}>
                                    ₹{p.price}/mo · {p.rooms === 999 ? 'Unlimited' : p.rooms} rooms
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>

                          <div style={{ flex: 1 }}>
                            <label style={styles.label}>Custom price (₹/mo)</label>
                            <input type="number" style={{ ...styles.input, marginTop: 4 }} min="0"
                              placeholder={`Default: ₹${plan.price}`}
                              defaultValue={owner.custom_price ?? ''}
                              onBlur={e => updateCustomPrice(owner, e.target.value)} />
                            <p style={{ fontSize: 11, color: '#999', margin: '4px 0 0' }}>
                              Leave blank to use plan default
                            </p>
                          </div>

                          <div style={{ flex: 1 }}>
                            <label style={styles.label}>Subscription end date</label>
                            <input type="date" style={{ ...styles.input, marginTop: 4 }}
                              defaultValue={owner.subscription_end || ''}
                              onBlur={e => e.target.value && updateSubEnd(owner, e.target.value)} />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )
        )}

        {/* Reports */}
        {activeTab === 'reports' && (
          <div>
            <div style={styles.subTabs}>
              {REPORT_VIEWS.map(v => (
                <button key={v.key} onClick={() => setReportView(v.key)}
                  style={{ ...styles.subTab, ...(reportView === v.key ? styles.subTabActive : {}) }}>
                  {v.label}
                </button>
              ))}
            </div>

            {reportView === 'subscriptions' && (
              <div>
                <p style={styles.noteText}>Current subscriptions. The date filter applies to rent payments only.</p>

                <div style={styles.revenueGrid}>
                  {PLANS.map(plan => {
                    const count   = owners.filter(o => o.subscription_plan === plan.key && o.subscription_status === 'active').length
                    const revenue = count * plan.price
                    return (
                      <div key={plan.key} style={styles.revenueCard}>
                        <p style={styles.revPlanName}>{plan.label}</p>
                        <p style={styles.revPrice}>₹{plan.price}/mo</p>
                        <p style={styles.revCount}>{count} subscriber{count !== 1 ? 's' : ''}</p>
                        <p style={styles.revTotal}>₹{revenue.toLocaleString('en-IN')}/mo</p>
                      </div>
                    )
                  })}
                </div>

                <div style={styles.revenueCard2}>
                  <div style={styles.revSummaryRow}>
                    <span style={styles.revSummaryLabel}>Monthly total</span>
                    <span style={styles.revSummaryVal}>₹{totalRevenue.toLocaleString('en-IN')}</span>
                  </div>
                  <div style={styles.revSummaryRow}>
                    <span style={styles.revSummaryLabel}>Yearly projected</span>
                    <span style={styles.revSummaryVal}>₹{(totalRevenue * 12).toLocaleString('en-IN')}</span>
                  </div>
                  <div style={{ ...styles.revSummaryRow, borderTop: '1px solid #eee', paddingTop: 10, marginTop: 4 }}>
                    <span style={styles.revSummaryLabel}>Active subscribers</span>
                    <span style={styles.revSummaryVal}>{activeOwners} of {totalOwners}</span>
                  </div>
                  <div style={styles.revSummaryRow}>
                    <span style={styles.revSummaryLabel}>Break even (6 subs @ Basic)</span>
                    <span style={{ ...styles.revSummaryVal, color: activeOwners >= 6 ? '#27500A' : '#854F0B' }}>
                      {activeOwners >= 6 ? '✅ Achieved' : `${6 - activeOwners} more needed`}
                    </span>
                  </div>
                </div>

                <h3 style={{ fontSize: 14, fontWeight: 600, margin: '20px 0 10px' }}>Per-owner breakdown</h3>
                <div style={styles.tableWrap}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>Owner</th>
                        <th style={styles.th}>Plan</th>
                        <th style={styles.th}>Status</th>
                        <th style={{ ...styles.th, textAlign: 'right' }}>Monthly</th>
                      </tr>
                    </thead>
                    <tbody>
                      {owners.map(o => {
                        const plan = PLANS.find(p => p.key === o.subscription_plan) || PLANS[0]
                        const sc   = STATUS_COLORS[o.subscription_status] || STATUS_COLORS.active
                        return (
                          <tr key={o.id}>
                            <td style={{ ...styles.td, fontWeight: 600 }}>{o.full_name}</td>
                            <td style={styles.td}>
                              {plan.label}
                              {o.custom_price != null && <span style={{ color: '#854F0B', fontSize: 11 }}> (custom)</span>}
                            </td>
                            <td style={styles.td}>
                              <span style={{ ...styles.badge, background: sc.bg, color: sc.color }}>{o.subscription_status}</span>
                            </td>
                            <td style={{ ...styles.td, textAlign: 'right', fontWeight: 500,
                              color: o.subscription_status === 'active' ? '#27500A' : '#999' }}>
                              {o.subscription_status === 'active' ? `₹${effectivePrice(o)}` : '—'}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {reportView === 'payments' && (
              <div>
                <div style={styles.filterRow}>
                  <div style={styles.segment}>
                    {[['monthly', 'Month'], ['yearly', 'Year'], ['custom', 'Custom dates']].map(([k, label]) => (
                      <button key={k} onClick={() => setPeriodMode(k)}
                        style={{ ...styles.segBtn, ...(periodMode === k ? styles.segBtnActive : {}) }}>
                        {label}
                      </button>
                    ))}
                  </div>
                  {periodMode === 'monthly' && (
                    <input type="month" value={month} style={styles.filterInput}
                      onChange={e => { if (e.target.value) setMonth(e.target.value) }} />
                  )}
                  {periodMode === 'yearly' && (
                    <select value={year} onChange={e => setYear(Number(e.target.value))} style={styles.filterInput}>
                      {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
                    </select>
                  )}
                  {periodMode === 'custom' && (
                    <>
                      <input type="date" value={customFrom} style={styles.filterInput}
                        onChange={e => setCustomFrom(e.target.value)} />
                      <span style={{ fontSize: 13, color: '#666' }}>to</span>
                      <input type="date" value={customTo} style={styles.filterInput}
                        onChange={e => setCustomTo(e.target.value)} />
                    </>
                  )}
                  <button onClick={() => exportCsv(paymentRows, `stayease-payments-${range.start}-to-${range.end}.csv`)}
                    disabled={paymentRows.length === 0} style={styles.exportBtn}>⬇ Export CSV</button>
                </div>

                <div style={styles.revenueGrid}>
                  <div style={styles.revenueCard}>
                    <p style={styles.revPlanName}>Total collected</p>
                    <p style={{ ...styles.revTotal, fontSize: 20, color: '#27500A' }}>{rupees(payCollected)}</p>
                  </div>
                  <div style={styles.revenueCard}>
                    <p style={styles.revPlanName}>Total refunded</p>
                    <p style={{ ...styles.revTotal, fontSize: 20, color: '#791F1F' }}>{rupees(payRefunded)}</p>
                  </div>
                  <div style={styles.revenueCard}>
                    <p style={styles.revPlanName}>Net collected</p>
                    <p style={{ ...styles.revTotal, fontSize: 20 }}>{rupees(payCollected - payRefunded)}</p>
                  </div>
                </div>

                <div style={styles.toolbar}>
                  <input placeholder="Search by tenant or PG" value={paySearch}
                    onChange={e => setPaySearch(e.target.value)} style={styles.searchInput} />
                  <select value={payStatus} onChange={e => setPayStatus(e.target.value)} style={styles.filterInput}>
                    <option value="all">All payments</option>
                    <option value="success">Success</option>
                    <option value="refunded">Refunded</option>
                    <option value="failed">Failed</option>
                  </select>
                  <span style={styles.countText}>{paymentRows.length} row{paymentRows.length !== 1 ? 's' : ''}</span>
                </div>

                {payError && <p style={styles.fieldError}>Could not load payments: {payError}</p>}

                {payLoading ? <p style={{ color: '#666', fontSize: 14 }}>Loading payments…</p> :
                  paymentRows.length === 0 ? <p style={{ color: '#666', fontSize: 14 }}>No payments in this period.</p> : (
                  <div style={styles.tableWrap}>
                    <table style={styles.table}>
                      <thead>
                        <tr>
                          {['Date', 'Tenant', 'PG', 'Month', 'Mode', 'Reference', 'Amount', 'Status'].map(h => (
                            <th key={h} style={{ ...styles.th, textAlign: h === 'Amount' ? 'right' : 'left' }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {paymentRows.map(r => {
                          const sc = PAY_COLORS[r.status] || PAY_COLORS.failed
                          return (
                            <tr key={r.id}>
                              <td style={styles.td}>{r.date}</td>
                              <td style={{ ...styles.td, fontWeight: 600 }}>{r.tenant}</td>
                              <td style={styles.td}>{r.pg}</td>
                              <td style={styles.td}>{r.month}</td>
                              <td style={styles.td}>{r.mode}</td>
                              <td style={styles.td}>{r.reference}</td>
                              <td style={{ ...styles.td, textAlign: 'right', fontWeight: 600 }}>{rupees(r.amount)}</td>
                              <td style={styles.td}>
                                <span style={{ ...styles.badge, background: sc.bg, color: sc.color }}>{r.status}</span>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add owner modal */}
      {showAddOwner && (
        <div style={styles.overlay} onClick={() => { setShowAddOwner(false); resetAddForm(); setMsg('') }}>
          <div style={styles.modal} onClick={e => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Add PG owner</h3>
            <p style={styles.modalSub}>Create the owner account and share the login details with them.</p>

            <form onSubmit={handleAddOwner} style={{ display: 'flex', flexDirection: 'column', gap: 10 }} noValidate>
              <div>
                <label style={styles.label}>Full name *</label>
                <input style={styles.input} placeholder="e.g. Ramesh Kumar"
                  value={fName} onChange={e => setFName(e.target.value)} />
                {fieldErr('fullName')}
              </div>

              <div>
                <label style={styles.label}>Email *</label>
                <input style={styles.input} type="email" placeholder="owner@example.com"
                  value={fEmail} onChange={e => setFEmail(e.target.value)} />
                {fieldErr('email')}
              </div>

              <div>
                <label style={styles.label}>Phone *</label>
                <input style={styles.input} inputMode="numeric" placeholder="9876543210" maxLength={13}
                  value={fPhone} onChange={e => setFPhone(e.target.value)} />
                {fieldErr('phone')}
              </div>

              <div style={styles.pgSection}>
                <p style={styles.pgSectionTitle}>🏠 PG details</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div>
                    <label style={styles.label}>PG name *</label>
                    <input style={styles.input} placeholder="e.g. Sunrise PG"
                      value={fPGName} onChange={e => setFPGName(e.target.value)} />
                    {fieldErr('pgName')}
                  </div>
                  <div>
                    <label style={styles.label}>Address</label>
                    <input style={styles.input} placeholder="e.g. Whitefield, Bengaluru"
                      value={fAddress} onChange={e => setFAddress(e.target.value)} />
                  </div>
                </div>
              </div>

              <div>
                <label style={styles.label}>Subscription plan</label>
                <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                  {PLANS.map(p => (
                    <button key={p.key} type="button" onClick={() => setFPlan(p.key)}
                      style={{ ...styles.planBtn, ...(fPlan === p.key ? styles.planBtnActive : {}) }}>
                      {p.label}<br />
                      <span style={{ fontSize: 11, fontWeight: 400 }}>₹{p.price}/mo</span>
                    </button>
                  ))}
                </div>
                {fieldErr('plan')}
              </div>

              <div style={styles.infoBox}>
                <p style={{ margin: 0, fontSize: 13, color: '#185FA5' }}>
                  🎁 New owners start with a 30-day trial. You can change their plan anytime.
                </p>
              </div>

              {msg && msg.startsWith('❌') && (
                <p style={{ fontSize: 13, color: '#D85A30', margin: 0, fontWeight: 500 }}>{msg}</p>
              )}

              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button type="button" onClick={() => { setShowAddOwner(false); resetAddForm(); setMsg('') }}
                  style={styles.secondaryBtn}>Cancel</button>
                <button type="submit" style={styles.primaryBtn} disabled={saving}>
                  {saving ? 'Creating…' : 'Create owner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit details modal */}
      {editDetails && (
        <div style={styles.overlay} onClick={() => setEditDetails(null)}>
          <div style={styles.modal} onClick={e => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Edit owner details</h3>
            <form onSubmit={saveEditDetails} style={{ display: 'flex', flexDirection: 'column', gap: 10 }} noValidate>
              {EDIT_FIELDS.map(([key, label]) => (
                <div key={key}>
                  <label style={styles.label}>{label}</label>
                  <input style={styles.input} value={editDetails.form[key]}
                    onChange={e => setEditDetails(d => ({ ...d, form: { ...d.form, [key]: e.target.value } }))} />
                  {editDetails.errors[key] && <p style={styles.fieldError}>{editDetails.errors[key]}</p>}
                </div>
              ))}
              {editDetails.serverError && <p style={styles.fieldError}>{editDetails.serverError}</p>}
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button type="button" onClick={() => setEditDetails(null)} style={styles.secondaryBtn}>Cancel</button>
                <button type="submit" style={styles.primaryBtn} disabled={editDetails.saving}>
                  {editDetails.saving ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Credentials popup */}
      {credentials && (
        <div style={styles.overlay}>
          <div style={styles.modal}>
            <div style={{ textAlign: 'center', marginBottom: 16 }}>
              <span style={{ fontSize: 36 }}>✅</span>
              <h3 style={{ margin: '8px 0 4px' }}>Owner account created!</h3>
              <p style={{ fontSize: 13, color: '#666', margin: 0 }}>{credentials.name} · {credentials.pgName}</p>
            </div>

            <div style={styles.credBox}>
              <p style={styles.credTitle}>Login credentials — share with owner</p>
              <div style={styles.credRow}>
                <span style={styles.credLabel}>App URL</span>
                <span style={styles.credVal}>{APP_URL}</span>
              </div>
              <div style={styles.credRow}>
                <span style={styles.credLabel}>Email</span>
                <span style={styles.credVal}>{credentials.email}</span>
              </div>
              <div style={styles.credRow}>
                <span style={styles.credLabel}>Password</span>
                <span style={{ ...styles.credVal, fontWeight: 700, fontSize: 18, color: '#1D9E75' }}>
                  {credentials.password}
                </span>
              </div>
            </div>

            <button
              onClick={() => openWhatsApp(credentials.phone, loginShareText({
                pgName: credentials.pgName,
                appUrl: APP_URL,
                email: credentials.email,
                password: credentials.password,
              }))}
              style={{ ...styles.primaryBtn, width: '100%', marginBottom: 8, background: '#25D366' }}>
              📱 Share on WhatsApp
            </button>

            <button
              onClick={() => {
                const text = loginShareText({
                  pgName: credentials.pgName,
                  appUrl: APP_URL,
                  email: credentials.email,
                  password: credentials.password,
                })
                navigator.clipboard.writeText(text)
                showMsg('✓ Credentials copied')
              }}
              style={{ ...styles.primaryBtn, width: '100%', marginBottom: 8 }}>
              📋 Copy credentials to clipboard
            </button>

            <p style={{ fontSize: 12, color: '#999', textAlign: 'center', margin: '0 0 12px' }}>
              Ask the owner to change the password after first login.
            </p>
            <button onClick={() => setCredentials(null)} style={{ ...styles.secondaryBtn, width: '100%' }}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

const styles = {
  page: { minHeight: '100vh', background: '#F1EFE8', fontFamily: 'system-ui, sans-serif' },
  topbar: { background: '#1A1A2E', padding: '14px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  logo: { margin: '0 0 2px', color: '#1D9E75', fontSize: 18 },
  adminBadge: { fontSize: 11, background: '#1D9E75', color: 'white', padding: '2px 8px', borderRadius: 99, fontWeight: 600 },
  topbarRight: { display: 'flex', alignItems: 'center', gap: 14 },
  userName: { fontSize: 13, color: '#aaa' },
  logoutBtn: { fontSize: 13, padding: '6px 12px', borderRadius: 6, border: '1px solid #444', background: 'transparent', color: '#aaa', cursor: 'pointer' },
  statsStrip: { display: 'flex', gap: 12, padding: '16px 24px', background: 'white', borderBottom: '1px solid #eee', flexWrap: 'wrap' },
  statCard: { background: '#F1EFE8', borderRadius: 10, padding: '12px 16px', minWidth: 140 },
  statLabel: { fontSize: 12, color: '#666', margin: '0 0 4px' },
  statVal: { fontSize: 22, fontWeight: 600, margin: 0 },
  statSub: { fontSize: 11, color: '#999', margin: '2px 0 0' },
  tabBar: { display: 'flex', gap: 4, padding: '10px 24px', background: 'white', borderBottom: '1px solid #eee', alignItems: 'center', flexWrap: 'wrap' },
  tabBtn: { padding: '7px 16px', fontSize: 13, borderRadius: 8, border: '1px solid transparent', background: 'none', cursor: 'pointer', color: '#555' },
  tabBtnActive: { background: '#1A1A2E', color: 'white', fontWeight: 500 },
  addBtn: { marginLeft: 'auto', padding: '8px 16px', fontSize: 13, fontWeight: 500, borderRadius: 8, border: 'none', background: '#1D9E75', color: 'white', cursor: 'pointer' },
  msgBar: { background: '#E1F5EE', color: '#0F6E56', fontSize: 13, fontWeight: 500, padding: '10px 24px' },
  content: { maxWidth: 1000, margin: '0 auto', padding: '24px' },
  subTabs: { display: 'flex', gap: 6, marginBottom: 14 },
  subTab: { padding: '7px 14px', fontSize: 13, borderRadius: 999, border: '1px solid #ddd', background: 'white', cursor: 'pointer', color: '#555' },
  subTabActive: { background: '#1D9E75', color: 'white', border: '1px solid #1D9E75' },
  noteText: { fontSize: 12, color: '#888', margin: '0 0 12px' },
  filterRow: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 },
  segment: { display: 'inline-flex', background: '#F1EFE8', borderRadius: 10, padding: 3 },
  segBtn: { padding: '7px 14px', fontSize: 13, border: 'none', background: 'transparent', borderRadius: 8, cursor: 'pointer', color: '#555' },
  segBtnActive: { background: 'white', color: '#111', boxShadow: '0 1px 2px rgba(0,0,0,0.08)' },
  filterInput: { padding: '8px 12px', fontSize: 13, borderRadius: 8, border: '1px solid #ddd', background: 'white' },
  exportBtn: { marginLeft: 'auto', padding: '8px 14px', fontSize: 13, fontWeight: 500, borderRadius: 8, border: '1px solid #ddd', background: 'white', color: '#333', cursor: 'pointer' },
  toolbar: { display: 'flex', gap: 10, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' },
  searchInput: { padding: '8px 12px', fontSize: 13, borderRadius: 8, border: '1px solid #ddd', minWidth: 240 },
  countText: { fontSize: 12, color: '#888', marginLeft: 'auto' },
  tableWrap: { background: 'white', borderRadius: 12, overflowX: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 640 },
  th: { textAlign: 'left', padding: '10px 12px', background: '#F8F7F4', color: '#666', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em', borderBottom: '1px solid #eee', whiteSpace: 'nowrap' },
  td: { padding: '10px 12px', borderBottom: '1px solid #f3f3f3', whiteSpace: 'nowrap' },
  ownerCard: { background: 'white', borderRadius: 12, padding: '16px 18px', border: '1px solid #eee' },
  ownerCardInactive: { opacity: 0.7, background: '#fafafa' },
  ownerCardTop: { display: 'flex', gap: 12, alignItems: 'flex-start' },
  ownerAvatar: { width: 42, height: 42, borderRadius: '50%', background: '#E1F5EE', color: '#0F6E56', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, fontWeight: 600, flexShrink: 0 },
  ownerNameRow: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 },
  ownerName: { fontSize: 15, fontWeight: 600 },
  ownerSub: { margin: '2px 0 0', fontSize: 12, color: '#666' },
  ownerPGs: { margin: '3px 0 0', fontSize: 12, color: '#185FA5', fontWeight: 500 },
  ownerActions: { display: 'flex', gap: 8, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' },
  actionBtn: { padding: '7px 12px', fontSize: 12, borderRadius: 8, border: '1px solid #ddd', background: 'white', cursor: 'pointer', whiteSpace: 'nowrap' },
  deactivateBtn: { background: '#FCEBEB', borderColor: '#F5C6C6', color: '#791F1F' },
  activateBtn: { background: '#EAF3DE', borderColor: '#A8D8A8', color: '#27500A' },
  editPanel: { background: '#F8F7F4', borderRadius: 10, padding: '14px 16px', marginTop: 14 },
  editPanelTitle: { fontSize: 13, fontWeight: 600, margin: '0 0 10px' },
  editPanelRow: { display: 'flex', gap: 20, flexWrap: 'wrap' },
  planBtn: { flex: 1, padding: '10px 8px', fontSize: 13, fontWeight: 500, borderRadius: 8, border: '2px solid #ddd', background: 'white', cursor: 'pointer', textAlign: 'center', lineHeight: 1.6 },
  planBtnActive: { borderColor: '#1D9E75', background: '#E1F5EE', color: '#0F6E56' },
  revenueGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12, marginBottom: 16 },
  revenueCard: { background: 'white', borderRadius: 12, padding: '16px 18px' },
  revPlanName: { fontSize: 13, fontWeight: 600, margin: '0 0 6px', color: '#444' },
  revPrice: { fontSize: 20, fontWeight: 700, margin: '0 0 4px', color: '#1D9E75' },
  revCount: { fontSize: 13, color: '#666', margin: '0 0 4px' },
  revTotal: { fontSize: 14, fontWeight: 600, margin: 0 },
  revenueCard2: { background: 'white', borderRadius: 12, padding: '16px 18px', marginBottom: 16 },
  revSummaryRow: { display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontSize: 14 },
  revSummaryLabel: { color: '#666' },
  revSummaryVal: { fontWeight: 600 },
  badge: { fontSize: 11, padding: '2px 8px', borderRadius: 99, fontWeight: 500 },
  overlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 },
  modal: { background: 'white', borderRadius: 12, padding: 24, width: 420, maxHeight: '85vh', overflowY: 'auto' },
  modalSub: { fontSize: 13, color: '#666', margin: '-8px 0 16px' },
  label: { fontSize: 12, color: '#666', display: 'block', marginBottom: 4 },
  input: { padding: '9px 12px', fontSize: 14, borderRadius: 8, border: '1px solid #ddd', width: '100%', boxSizing: 'border-box' },
  fieldError: { margin: '3px 0 0', fontSize: 12, color: '#D85A30' },
  infoBox: { background: '#E6F1FB', borderRadius: 8, padding: '10px 12px' },
  credBox: { background: '#F1EFE8', borderRadius: 10, padding: '14px 16px', marginBottom: 16 },
  credTitle: { fontSize: 12, fontWeight: 600, color: '#666', margin: '0 0 10px', textTransform: 'uppercase' },
  credRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid #ddd' },
  credLabel: { fontSize: 13, color: '#666' },
  credVal: { fontSize: 14, fontWeight: 500 },
  pgSection: { background: '#F8F7F4', borderRadius: 10, padding: '12px 14px' },
  pgSectionTitle: { margin: '0 0 8px', fontSize: 13, fontWeight: 600 },
  primaryBtn: { padding: '10px 18px', fontSize: 14, fontWeight: 500, borderRadius: 8, border: 'none', background: '#1D9E75', color: 'white', cursor: 'pointer', flex: 1 },
  secondaryBtn: { padding: '10px 18px', fontSize: 14, borderRadius: 8, border: '1px solid #ddd', background: 'white', cursor: 'pointer', flex: 1 },
}
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { getFunctionError } from '../lib/validateOwner'
import { openWhatsApp, loginShareText } from '../lib/whatsapp'

const APP_URL = window.location.origin

const HANDOVER_CHECKLIST = [
  { key: 'key_returned',  label: 'Key / access card returned' },
  { key: 'room_clean',    label: 'Room left clean' },
  { key: 'no_damage',     label: 'No damage to furniture / fixtures' },
  { key: 'ac_ok',         label: 'AC / fan working fine' },
  { key: 'mattress_ok',   label: 'Mattress / bedding returned' },
  { key: 'bathroom_ok',   label: 'Bathroom in good condition' },
]

function validatePhone(phone) {
  const cleaned = phone.replace(/\s/g, '')
  if (!/^[6-9]\d{9}$/.test(cleaned)) return 'Enter a valid 10-digit Indian mobile number (starting with 6-9)'
  return ''
}

function validateEmail(email) {
  if (!email) return ''
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email address'
  return ''
}

// Rent this tenant pays: their own rent if set, otherwise the room rent
function effectiveRent(t) {
  return Number(t.custom_rent ?? t.rooms?.base_rent ?? 0)
}

export default function TenantsManager({ propertyId, onTenantsChanged, pgName = 'StayEase' }) {
  const [tenants, setTenants]             = useState([])
  const [rooms, setRooms]                 = useState([])
  const [plans, setPlans]                 = useState([])
  const [loading, setLoading]             = useState(true)
  const [showAddTenant, setShowAddTenant] = useState(false)
  const [editTenant, setEditTenant]       = useState(null)
  const [vacateTenant, setVacateTenant]   = useState(null)
  const [vacateData, setVacateData]       = useState(null)
  const [credentials, setCredentials]     = useState(null) // { name, phone, email, password }

  // Add form
  const [fullName, setFullName]           = useState('')
  const [phone, setPhone]                 = useState('')
  const [email, setEmail]                 = useState('')
  const [selectedRoomId, setSelectedRoomId] = useState('')
  const [bedNumber, setBedNumber]         = useState(1)
  const [rentOverride, setRentOverride]   = useState('')
  const [moveInDate, setMoveInDate]       = useState(() => new Date().toISOString().slice(0, 10))
  const [advanceAmount, setAdvanceAmount] = useState('')
  const [advanceMonths, setAdvanceMonths] = useState(1)
  const [advanceNotes, setAdvanceNotes]   = useState('')
  const [mealPlanId, setMealPlanId]       = useState('')
  const [mealB, setMealB]                 = useState(false)
  const [mealL, setMealL]                 = useState(false)
  const [mealD, setMealD]                 = useState(false)
  const [error, setError]                 = useState('')
  const [saving, setSaving]               = useState(false)

  // Edit form
  const [eName, setEName]                 = useState('')
  const [ePhone, setEPhone]               = useState('')
  const [eEmail, setEEmail]               = useState('')
  const [eRoomId, setERoomId]             = useState('')
  const [eBed, setEBed]                   = useState(1)
  const [eRent, setERent]                 = useState('')
  const [eAdvance, setEAdvance]           = useState('')
  const [eAdvanceNotes, setEAdvanceNotes] = useState('')
  const [editSaving, setEditSaving]       = useState(false)
  const [editError, setEditError]         = useState('')

  // Vacate
  const [checklist, setChecklist]         = useState({})
  const [damageDeduction, setDamageDeduction] = useState(0)
  const [vacateNotes, setVacateNotes]     = useState('')
  const [moveOutDate, setMoveOutDate]     = useState(() => new Date().toISOString().slice(0, 10))
  const [vacateSaving, setVacateSaving]   = useState(false)

  useEffect(() => { if (propertyId) { loadTenants(); loadRooms(); loadPlans() } }, [propertyId])

  async function loadTenants() {
    setLoading(true)
    const { data } = await supabase
      .from('tenants')
      .select('*, rooms(room_number, sharing_type, base_rent, total_beds)')
      .eq('property_id', propertyId).eq('status', 'active')
      .order('created_at', { ascending: false })
    setTenants(data || [])
    setLoading(false)
  }

  async function loadRooms() {
    const { data } = await supabase.from('rooms').select('*')
      .eq('property_id', propertyId).order('room_number', { ascending: true })
    setRooms(data || [])
  }

  async function loadPlans() {
    const { data } = await supabase.from('food_plans').select('*')
      .eq('property_id', propertyId).order('name', { ascending: true })
    setPlans(data || [])
  }

  // Beds in a room that are free. excludeId ignores one tenant (used when editing them).
  function roomFreeBeds(room, excludeId) {
    if (!room) return []
    const taken = tenants
      .filter(t => t.room_id === room.id && t.id !== excludeId)
      .map(t => t.bed_number)
    return Array.from({ length: room.total_beds }, (_, i) => i + 1)
      .filter(n => !taken.includes(n))
  }

  function pickAddRoom(roomId) {
    setSelectedRoomId(roomId)
    const free = roomFreeBeds(rooms.find(r => r.id === roomId))
    setBedNumber(free[0] || 1)
  }

  function pickEditRoom(roomId) {
    setERoomId(roomId)
    const free = roomFreeBeds(rooms.find(r => r.id === roomId), editTenant?.id)
    setEBed(free[0] || 1)
  }

  // Creates the tenant's login on the server. Returns { password } or { error }.
  async function createLogin(t) {
    const { data, error } = await supabase.functions.invoke('create-tenant-login', {
      body: { tenantId: t.id, email: t.email, fullName: t.full_name, phone: t.phone },
    })
    if (error || data?.error) return { error: await getFunctionError(error, data) }
    return { password: data.tempPassword }
  }

  function handleAddFormSubmit(e) {
    e.preventDefault()
    setError('')

    const phoneErr = validatePhone(phone)
    if (phoneErr) { setError(phoneErr); return }

    const emailErr = validateEmail(email)
    if (emailErr) { setError(emailErr); return }

    const room = rooms.find(r => r.id === selectedRoomId)
    if (!roomFreeBeds(room).includes(bedNumber)) {
      setError('That bed is already taken. Pick a free bed.')
      return
    }

    if (rentOverride !== '' && !(parseInt(rentOverride) > 0)) {
      setError('Rent must be more than 0, or leave it blank to use the room rent.')
      return
    }

    if (mealPlanId && !(mealB || mealL || mealD)) {
      setError('Pick at least one meal (B, L or D) for the meal plan, or choose "No meal plan".')
      return
    }

    saveTenant()
  }

  async function saveTenant() {
    setSaving(true)
    const cleanPhone = phone.replace(/\s/g, '')

    const { data: tenantData, error: tenantError } = await supabase.from('tenants').insert({
      property_id: propertyId, room_id: selectedRoomId,
      bed_number: bedNumber, full_name: fullName,
      phone: cleanPhone,
      email: email || null, move_in_date: moveInDate,
      custom_rent: rentOverride !== '' ? parseInt(rentOverride) : null,
      advance_amount: parseInt(advanceAmount) || 0,
      advance_months: advanceMonths, advance_notes: advanceNotes || null,
      status: 'active',
    }).select().single()

    if (tenantError) { setError(tenantError.message); setSaving(false); return }

    // Save the meal plan if one was picked
    if (mealPlanId) {
      const { error: foodErr } = await supabase.from('tenant_food_subs').insert({
        tenant_id: tenantData.id,
        plan_id: mealPlanId,
        breakfast: mealB,
        lunch: mealL,
        dinner: mealD,
      })
      if (foodErr) {
        alert(`Tenant added, but the meal plan was not saved:\n\n${foodErr.message}\n\nSet it from the Meals tab.`)
      }
    }

    // Create the login only when an email is given
    let loginResult = null
    if (email) {
      loginResult = await createLogin({ id: tenantData.id, email, full_name: fullName, phone: cleanPhone })
    }

    resetAddForm()
    setSaving(false)
    setShowAddTenant(false)
    loadTenants()
    if (onTenantsChanged) onTenantsChanged()

    if (loginResult?.error) {
      alert(`Tenant added, but the login was not created:\n\n${loginResult.error}\n\nUse 🔑 Create login in the tenant list to try again.`)
    } else if (loginResult) {
      setCredentials({ name: fullName, phone: cleanPhone, email, password: loginResult.password })
    }
  }

  function resetAddForm() {
    setFullName(''); setPhone(''); setEmail(''); setSelectedRoomId('')
    setBedNumber(1); setRentOverride(''); setAdvanceAmount(''); setAdvanceMonths(1)
    setAdvanceNotes(''); setMealPlanId(''); setMealB(false); setMealL(false); setMealD(false)
    setError('')
  }

  async function makeLogin(t) {
    if (!t.email) {
      alert('Add an email to this tenant first (✏️ Edit), then create the login.')
      return
    }
    const r = await createLogin(t)
    if (r.error) { alert(`Could not create login:\n\n${r.error}`); return }
    setCredentials({ name: t.full_name, phone: t.phone, email: t.email, password: r.password })
    loadTenants()
    if (onTenantsChanged) onTenantsChanged()
  }

  function startEdit(tenant) {
    setEditTenant(tenant)
    setEName(tenant.full_name); setEPhone(tenant.phone)
    setEEmail(tenant.email || ''); setERoomId(tenant.room_id)
    setEBed(tenant.bed_number)
    setERent(tenant.custom_rent != null ? String(Number(tenant.custom_rent)) : '')
    setEAdvance(tenant.advance_amount || '')
    setEAdvanceNotes(tenant.advance_notes || '')
    setEditError('')
  }

  function handleEditFormSubmit(e) {
    e.preventDefault()
    setEditError('')

    const phoneErr = validatePhone(ePhone)
    if (phoneErr) { setEditError(phoneErr); return }

    const emailErr = validateEmail(eEmail)
    if (emailErr) { setEditError(emailErr); return }

    const room = rooms.find(r => r.id === eRoomId)
    if (!roomFreeBeds(room, editTenant.id).includes(eBed)) {
      setEditError('That bed is already taken. Pick a free bed.')
      return
    }

    if (eRent !== '' && !(parseInt(eRent) > 0)) {
      setEditError('Rent must be more than 0, or leave it blank to use the room rent.')
      return
    }

    saveEdit()
  }

  async function saveEdit() {
    setEditSaving(true)
    const update = {
      full_name: eName, phone: ePhone.replace(/\s/g, ''),
      room_id: eRoomId, bed_number: eBed,
      custom_rent: eRent !== '' ? parseInt(eRent) : null,
      advance_amount: parseInt(eAdvance) || 0,
      advance_notes: eAdvanceNotes || null,
    }
    // Only tenants without a login can have their email changed here
    if (!editTenant.user_id) update.email = eEmail || null

    const { error } = await supabase.from('tenants').update(update).eq('id', editTenant.id)
    if (error) { setEditError(error.message); setEditSaving(false); return }
    setEditSaving(false); setEditTenant(null)
    loadTenants(); if (onTenantsChanged) onTenantsChanged()
  }

  async function startVacate(tenant) {
    setVacateTenant(tenant); setChecklist({}); setDamageDeduction(0)
    setVacateNotes(''); setMoveOutDate(new Date().toISOString().slice(0, 10))
    const [{ data: pi }, { data: pc }, { data: om }] = await Promise.all([
      supabase.from('invoices').select('id,billing_month,total_amount,status').eq('tenant_id', tenant.id).in('status', ['pending','overdue']),
      supabase.from('extra_charges').select('id,label,amount').eq('tenant_id', tenant.id).is('invoice_id', null),
      supabase.from('maintenance_requests').select('id,title,status').eq('tenant_id', tenant.id).in('status', ['open','in_progress']),
    ])
    setVacateData({ pendingInvoices: pi||[], pendingCharges: pc||[], openMaintenance: om||[] })
  }

  function calcRefund(t) {
    const adv = t.advance_amount || 0
    const rent = (vacateData?.pendingInvoices||[]).reduce((s,i)=>s+i.total_amount,0)
    const chg  = (vacateData?.pendingCharges||[]).reduce((s,c)=>s+c.amount,0)
    return adv - rent - chg - (damageDeduction||0)
  }

  async function confirmVacate() {
    setVacateSaving(true)
    await supabase.from('tenants').update({
      status: 'vacated', move_out_date: moveOutDate,
      vacate_checklist: checklist, advance_refund: calcRefund(vacateTenant),
      vacate_notes: vacateNotes || null,
    }).eq('id', vacateTenant.id)
    setVacateSaving(false); setVacateTenant(null); setVacateData(null)
    loadTenants(); if (onTenantsChanged) onTenantsChanged()
  }

  const selectedRoom = rooms.find(r => r.id === selectedRoomId)
  const editRoom     = rooms.find(r => r.id === eRoomId)
  const addFreeBeds  = roomFreeBeds(selectedRoom)
  const editFreeBeds = roomFreeBeds(editRoom, editTenant?.id)
  const refund       = vacateTenant ? calcRefund(vacateTenant) : 0
  const pendingRentTotal    = (vacateData?.pendingInvoices||[]).reduce((s,i)=>s+i.total_amount,0)
  const pendingChargesTotal = (vacateData?.pendingCharges||[]).reduce((s,c)=>s+c.amount,0)

  const credText = credentials ? loginShareText({
    pgName,
    appUrl: APP_URL,
    email: credentials.email,
    password: credentials.password,
  }) : ''

  return (
    <div>
      <div style={styles.headerRow}>
        <h3 style={styles.sectionTitle}>Tenants</h3>
        <button onClick={() => { resetAddForm(); setShowAddTenant(true) }}
          style={styles.primaryBtnSmall} disabled={rooms.length === 0}>+ Add tenant</button>
      </div>
      {rooms.length === 0 && <p style={{ color: '#999', fontSize: 13 }}>Add a room first.</p>}

      {loading ? <p style={{ color: '#666', fontSize: 14 }}>Loading...</p> :
        tenants.length === 0 ? <p style={{ color: '#666', fontSize: 14 }}>No tenants yet.</p> : (
        <div style={styles.tenantList}>
          {tenants.map(t => (
            <div key={t.id} style={styles.tenantRow}>
              <div style={styles.avatar}>{t.full_name.split(' ').map(n=>n[0]).join('').slice(0,2).toUpperCase()}</div>
              <div style={{ flex: 1 }}>
                <p style={styles.tenantName}>{t.full_name}</p>
                <p style={styles.tenantSub}>
                  Room {t.rooms?.room_number} · Bed {t.bed_number} · ₹{effectiveRent(t).toLocaleString('en-IN')}/mo
                  {t.custom_rent != null && <span style={styles.customBadge}> · custom rent</span>}
                  {t.advance_amount > 0 && <span style={styles.advanceBadge}> · Advance ₹{t.advance_amount.toLocaleString('en-IN')}</span>}
                </p>
                <p style={styles.tenantSub}>
                  {t.phone}
                  {t.email
                    ? <> · {t.email}{!t.user_id && <span style={styles.unconfirmed}> · no login yet</span>}</>
                    : ' · No email'}
                </p>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }}>
                {t.user_id
                  ? <span style={styles.linkedBadge}>✓ Login active</span>
                  : <button onClick={() => makeLogin(t)} style={styles.inviteBtn}>🔑 Create login</button>}
                <button onClick={() => startEdit(t)} style={styles.editBtn}>✏️ Edit</button>
                <button onClick={() => startVacate(t)} style={styles.vacateBtn}>Vacate</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Login credentials popup */}
      {credentials && (
        <div style={styles.overlay}>
          <div style={styles.modal}>
            <div style={{ textAlign: 'center', marginBottom: 16 }}>
              <span style={{ fontSize: 36 }}>✅</span>
              <h3 style={{ margin: '8px 0 4px' }}>Tenant login created!</h3>
              <p style={{ fontSize: 13, color: '#666', margin: 0 }}>{credentials.name}</p>
            </div>

            <div style={styles.credBox}>
              <p style={styles.credTitle}>Login details — share with tenant</p>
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
                <span style={{ ...styles.credVal, fontWeight: 700, fontSize: 18, color: '#1D9E75' }}>{credentials.password}</span>
              </div>
            </div>

            <button onClick={() => openWhatsApp(credentials.phone, credText)}
              style={{ ...styles.primaryBtn, width: '100%', marginBottom: 8, background: '#25D366' }}>
              📱 Send on WhatsApp
            </button>
            <button onClick={() => { navigator.clipboard.writeText(credText); alert('Login details copied') }}
              style={{ ...styles.primaryBtn, width: '100%', marginBottom: 8 }}>
              📋 Copy login details
            </button>
            <p style={{ fontSize: 12, color: '#999', textAlign: 'center', margin: '0 0 12px' }}>
              Ask the tenant to change the password after first login.
            </p>
            <button onClick={() => setCredentials(null)} style={{ ...styles.secondaryBtn, width: '100%' }}>
              Done
            </button>
          </div>
        </div>
      )}

      {/* Add Tenant Modal */}
      {showAddTenant && (
        <div style={styles.overlay} onClick={() => { setShowAddTenant(false); resetAddForm() }}>
          <div style={styles.modal} onClick={e => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Add a tenant</h3>
            <form onSubmit={handleAddFormSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input style={styles.input} placeholder="Full name *" value={fullName} onChange={e=>setFullName(e.target.value)} required />

              <div>
                <input style={styles.input} placeholder="Phone * (10 digits, e.g. 9876543210)"
                  value={phone} onChange={e=>setPhone(e.target.value)} required maxLength={10} />
                <p style={styles.hint}>Must start with 6, 7, 8, or 9</p>
              </div>

              <div>
                <input style={styles.input} type="email"
                  placeholder="Email (their login ID)"
                  value={email} onChange={e=>setEmail(e.target.value)} />
                <p style={styles.hint}>
                  Used as the login. A password is shown after saving, to share on WhatsApp.
                </p>
              </div>

              <label style={styles.label}>Room *</label>
              <select style={styles.input} value={selectedRoomId}
                onChange={e => pickAddRoom(e.target.value)} required>
                <option value="">Select a room</option>
                {rooms.map(r => {
                  const free = roomFreeBeds(r)
                  return (
                    <option key={r.id} value={r.id} disabled={free.length === 0}>
                      {r.room_number} — {r.sharing_type} — ₹{r.base_rent.toLocaleString('en-IN')}/mo
                      {free.length === 0 ? ' (full)' : ` · ${free.length} bed${free.length > 1 ? 's' : ''} free`}
                    </option>
                  )
                })}
              </select>

              {selectedRoom && (
                <>
                  <label style={styles.label}>Bed number</label>
                  {addFreeBeds.length === 0
                    ? <p style={styles.hint}>No free beds in this room.</p>
                    : (
                      <select style={styles.input} value={bedNumber} onChange={e=>setBedNumber(parseInt(e.target.value))}>
                        {addFreeBeds.map(n => <option key={n} value={n}>Bed {n}</option>)}
                      </select>
                    )}
                </>
              )}

              <div>
                <label style={styles.label}>Monthly rent (₹) — optional</label>
                <input style={styles.input} type="number" min="0"
                  placeholder={selectedRoom ? `Room rent ₹${selectedRoom.base_rent.toLocaleString('en-IN')}` : 'Pick a room first'}
                  value={rentOverride} onChange={e=>setRentOverride(e.target.value)} />
                <p style={styles.hint}>Leave blank to use the room rent.</p>
              </div>

              <label style={styles.label}>Move-in date</label>
              <input style={styles.input} type="date" value={moveInDate} onChange={e=>setMoveInDate(e.target.value)} required />

              <div style={styles.advanceSection}>
                <p style={styles.advanceSectionTitle}>🍱 Meal plan (optional)</p>
                <select style={styles.input} value={mealPlanId} onChange={e=>setMealPlanId(e.target.value)}>
                  <option value="">No meal plan</option>
                  {plans.map(p => (
                    <option key={p.id} value={p.id}>{p.name} · ₹{Number(p.monthly_price || 0).toLocaleString('en-IN')}/mo</option>
                  ))}
                </select>
                {mealPlanId && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    {[['B', 'Breakfast', mealB, setMealB], ['L', 'Lunch', mealL, setMealL], ['D', 'Dinner', mealD, setMealD]].map(([k, label, on, set]) => (
                      <button key={k} type="button" onClick={() => set(!on)}
                        style={{ ...styles.mealBtn, ...(on ? styles.mealBtnActive : {}) }}>
                        {on ? '✓ ' : ''}{label}
                      </button>
                    ))}
                  </div>
                )}
                {plans.length === 0 && <p style={styles.hint}>No meal plans yet. Add them on the Meals tab.</p>}
              </div>

              <div style={styles.advanceSection}>
                <p style={styles.advanceSectionTitle}>💰 Advance deposit</p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <div style={{ flex: 2 }}>
                    <label style={styles.label}>Amount (₹)</label>
                    <input style={styles.input} type="number" placeholder="e.g. 12000" min="0"
                      value={advanceAmount} onChange={e=>setAdvanceAmount(e.target.value)} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={styles.label}>Months</label>
                    <select style={styles.input} value={advanceMonths} onChange={e=>setAdvanceMonths(parseInt(e.target.value))}>
                      {[1,2,3].map(n=><option key={n} value={n}>{n}mo</option>)}
                    </select>
                  </div>
                </div>
                <input style={styles.input} placeholder="Notes (optional)" value={advanceNotes} onChange={e=>setAdvanceNotes(e.target.value)} />
              </div>

              {error && <p style={{ color: '#D85A30', fontSize: 13, margin: 0 }}>{error}</p>}
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button type="button" onClick={() => { setShowAddTenant(false); resetAddForm() }} style={styles.secondaryBtn}>Cancel</button>
                <button type="submit" style={styles.primaryBtn} disabled={saving || (selectedRoom && addFreeBeds.length === 0)}>
                  {saving ? 'Saving...' : email ? 'Add & create login' : 'Add tenant'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Tenant Modal */}
      {editTenant && (
        <div style={styles.overlay} onClick={() => setEditTenant(null)}>
          <div style={styles.modal} onClick={e => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Edit — {editTenant.full_name}</h3>
            <form onSubmit={handleEditFormSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <label style={styles.label}>Full name *</label>
                <input style={styles.input} value={eName} onChange={e=>setEName(e.target.value)} required />
              </div>
              <div>
                <label style={styles.label}>Phone *</label>
                <input style={styles.input} value={ePhone} onChange={e=>setEPhone(e.target.value)} required maxLength={10} />
                <p style={styles.hint}>10 digits, starting with 6-9</p>
              </div>
              <div>
                <label style={styles.label}>Email (login ID)</label>
                <input style={styles.input} type="email" value={eEmail}
                  disabled={!!editTenant.user_id}
                  onChange={e=>setEEmail(e.target.value)} />
                {editTenant.user_id
                  ? <p style={styles.hintOk}>✓ Login active. The email can't be changed here.</p>
                  : <p style={styles.hint}>No login yet. Save an email, then use 🔑 Create login in the list.</p>}
              </div>
              <div>
                <label style={styles.label}>Room</label>
                <select style={styles.input} value={eRoomId} onChange={e => pickEditRoom(e.target.value)}>
                  {rooms.map(r => {
                    const free = roomFreeBeds(r, editTenant.id)
                    return (
                      <option key={r.id} value={r.id} disabled={free.length === 0 && r.id !== editTenant.room_id}>
                        {r.room_number} — {r.sharing_type} — ₹{r.base_rent.toLocaleString('en-IN')}/mo
                        {free.length === 0 ? ' (full)' : ` · ${free.length} bed${free.length > 1 ? 's' : ''} free`}
                      </option>
                    )
                  })}
                </select>
              </div>
              {editRoom && (
                <div>
                  <label style={styles.label}>Bed number</label>
                  <select style={styles.input} value={eBed} onChange={e=>setEBed(parseInt(e.target.value))}>
                    {editFreeBeds.map(n => <option key={n} value={n}>Bed {n}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label style={styles.label}>Monthly rent (₹)</label>
                <input style={styles.input} type="number" min="0"
                  placeholder={editRoom ? `Room rent ₹${editRoom.base_rent.toLocaleString('en-IN')} (leave blank)` : 'Leave blank to use room rent'}
                  value={eRent} onChange={e=>setERent(e.target.value)} />
                <p style={styles.hint}>Leave blank to use the room rent. Applies to invoices generated from now on.</p>
              </div>
              <div style={styles.advanceSection}>
                <p style={styles.advanceSectionTitle}>💰 Advance deposit</p>
                <input style={styles.input} type="number" placeholder="Amount (₹)" min="0" value={eAdvance} onChange={e=>setEAdvance(e.target.value)} />
                <input style={styles.input} placeholder="Notes (optional)" value={eAdvanceNotes} onChange={e=>setEAdvanceNotes(e.target.value)} />
              </div>
              {editError && <p style={{ color: '#D85A30', fontSize: 13 }}>{editError}</p>}
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button type="button" onClick={() => setEditTenant(null)} style={styles.secondaryBtn}>Cancel</button>
                <button type="submit" style={styles.primaryBtn} disabled={editSaving}>
                  {editSaving ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Vacate Modal */}
      {vacateTenant && vacateData && (
        <div style={styles.overlay}>
          <div style={{ ...styles.modal, width: 500 }}>
            <h3 style={{ marginTop: 0 }}>🚪 Vacate — {vacateTenant.full_name}</h3>
            <p style={{ fontSize: 13, color: '#666', margin: '-8px 0 14px' }}>Room {vacateTenant.rooms?.room_number} · Advance ₹{(vacateTenant.advance_amount||0).toLocaleString('en-IN')}</p>
            {[
              { title: `${vacateData.pendingInvoices.length>0?'❌':'✅'} Pending rent`, items: vacateData.pendingInvoices, renderItem: inv => ({ label: new Date(inv.billing_month).toLocaleString('en-IN',{month:'long',year:'numeric'}), badge: `₹${inv.total_amount.toLocaleString('en-IN')} ${inv.status}` }) },
              { title: `${vacateData.pendingCharges.length>0?'❌':'✅'} Unsettled charges`, items: vacateData.pendingCharges, renderItem: c => ({ label: c.label, badge: `₹${c.amount.toLocaleString('en-IN')}` }) },
              { title: `${vacateData.openMaintenance.length>0?'⚠️':'✅'} Open maintenance`, items: vacateData.openMaintenance, renderItem: m => ({ label: m.title, badge: m.status.replace('_',' '), warn: true }) },
            ].map(section => (
              <div key={section.title} style={styles.checkSection}>
                <p style={styles.checkSectionTitle}>{section.title}</p>
                {section.items.length === 0 ? <p style={styles.allClearText}>All clear</p> :
                  section.items.map((item, i) => {
                    const { label, badge, warn } = section.renderItem(item)
                    return (
                      <div key={i} style={styles.issueRow}>
                        <span style={{ fontSize: 13 }}>{label}</span>
                        <span style={{ ...styles.issueBadge, ...(warn ? { background:'#FAEEDA', color:'#854F0B' } : {}) }}>{badge}</span>
                      </div>
                    )
                  })
                }
              </div>
            ))}
            <div style={styles.checkSection}>
              <p style={styles.checkSectionTitle}>🏠 Room handover</p>
              {HANDOVER_CHECKLIST.map(item=>(
                <div key={item.key} style={styles.checkRow} onClick={()=>setChecklist(p=>({...p,[item.key]:!p[item.key]}))}>
                  <div style={{...styles.checkbox,...(checklist[item.key]?styles.checkboxChecked:{})}}>{checklist[item.key]&&'✓'}</div>
                  <span style={{ fontSize: 13 }}>{item.label}</span>
                </div>
              ))}
            </div>
            <div style={styles.checkSection}>
              <p style={styles.checkSectionTitle}>🔨 Damage deduction</p>
              <input style={{ ...styles.input, width: 140 }} type="number" min="0" placeholder="₹ amount"
                value={damageDeduction||''} onChange={e=>setDamageDeduction(parseInt(e.target.value)||0)} />
            </div>
            <div style={{ background: refund>=0?'#EAF3DE':'#FCEBEB', borderRadius:10, padding:14, marginBottom:12 }}>
              <p style={{ fontSize:13, fontWeight:600, margin:'0 0 8px', color:refund>=0?'#27500A':'#791F1F' }}>💰 Refund calculation</p>
              <div style={styles.refundRow}><span>Advance</span><span>₹{(vacateTenant.advance_amount||0).toLocaleString('en-IN')}</span></div>
              {pendingRentTotal>0&&<div style={styles.refundRow}><span>Pending rent</span><span style={{color:'#D85A30'}}>− ₹{pendingRentTotal.toLocaleString('en-IN')}</span></div>}
              {pendingChargesTotal>0&&<div style={styles.refundRow}><span>Pending charges</span><span style={{color:'#D85A30'}}>− ₹{pendingChargesTotal.toLocaleString('en-IN')}</span></div>}
              {damageDeduction>0&&<div style={styles.refundRow}><span>Damage</span><span style={{color:'#D85A30'}}>− ₹{damageDeduction.toLocaleString('en-IN')}</span></div>}
              <div style={{...styles.refundRow,fontWeight:700,fontSize:16,borderTop:'1px solid rgba(0,0,0,0.1)',paddingTop:8,marginTop:4}}>
                <span>{refund>=0?'Refund':'Collect'}</span>
                <span style={{color:refund>=0?'#27500A':'#791F1F'}}>₹{Math.abs(refund).toLocaleString('en-IN')}</span>
              </div>
            </div>
            <div style={{ marginBottom: 8 }}>
              <label style={styles.label}>Move-out date</label>
              <input style={styles.input} type="date" value={moveOutDate} onChange={e=>setMoveOutDate(e.target.value)} />
            </div>
            <textarea style={{...styles.input,height:56,resize:'vertical',marginBottom:12}} placeholder="Handover notes..." value={vacateNotes} onChange={e=>setVacateNotes(e.target.value)} />
            <div style={{ display:'flex', gap:8 }}>
              <button onClick={()=>{setVacateTenant(null);setVacateData(null)}} style={styles.secondaryBtn}>Cancel</button>
              <button onClick={confirmVacate} disabled={vacateSaving} style={{...styles.primaryBtn,background:'#D85A30',flex:2}}>
                {vacateSaving?'Processing...':`Confirm · ${refund>=0?'Refund':'Collect'} ₹${Math.abs(refund).toLocaleString('en-IN')}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const styles = {
  headerRow: { display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:10 },
  sectionTitle: { fontSize:16, fontWeight:600, margin:0 },
  primaryBtnSmall: { padding:'7px 14px', fontSize:13, fontWeight:500, borderRadius:8, border:'none', background:'#1D9E75', color:'white', cursor:'pointer' },
  tenantList: { background:'white', borderRadius:10, overflow:'hidden' },
  tenantRow: { display:'flex', alignItems:'center', gap:12, padding:'12px 16px', borderBottom:'1px solid #f0f0f0' },
  avatar: { width:36, height:36, borderRadius:'50%', background:'#E1F5EE', color:'#0F6E56', display:'flex', alignItems:'center', justifyContent:'center', fontSize:13, fontWeight:600, flexShrink:0 },
  tenantName: { margin:0, fontSize:14, fontWeight:500 },
  tenantSub: { margin:'2px 0 0', fontSize:12, color:'#666' },
  advanceBadge: { color:'#185FA5', fontWeight:500 },
  customBadge: { color:'#854F0B', fontWeight:500 },
  inviteBtn: { fontSize:12, padding:'5px 10px', borderRadius:6, border:'1px solid #1D9E75', background:'#E1F5EE', color:'#0F6E56', cursor:'pointer', whiteSpace:'nowrap' },
  linkedBadge: { fontSize:12, padding:'5px 10px', color:'#27500A', fontWeight:500, whiteSpace:'nowrap' },
  editBtn: { fontSize:12, padding:'5px 10px', borderRadius:6, border:'1px solid #ddd', background:'white', cursor:'pointer', whiteSpace:'nowrap' },
  vacateBtn: { fontSize:12, padding:'5px 10px', borderRadius:6, border:'1px solid #ddd', background:'white', cursor:'pointer', color:'#993C1D' },
  overlay: { position:'fixed', inset:0, background:'rgba(0,0,0,0.5)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:100, padding:'20px 0', overflowY:'auto' },
  modal: { background:'white', borderRadius:12, padding:24, width:400, maxHeight:'90vh', overflowY:'auto' },
  label: { fontSize:12, color:'#666', display:'block', marginBottom:4 },
  hint: { fontSize:11, color:'#999', margin:'3px 0 0' },
  input: { padding:'9px 12px', fontSize:14, borderRadius:8, border:'1px solid #ddd', width:'100%', boxSizing:'border-box' },
  hintOk: { fontSize:11, color:'#1D9E75', fontWeight:500, margin:'3px 0 0' },
  unconfirmed: { color:'#854F0B', fontWeight:500 },
  credBox: { background:'#F1EFE8', borderRadius:10, padding:'14px 16px', marginBottom:16 },
  credTitle: { fontSize:12, fontWeight:600, color:'#666', margin:'0 0 10px', textTransform:'uppercase' },
  credRow: { display:'flex', justifyContent:'space-between', alignItems:'center', padding:'6px 0', borderBottom:'1px solid #ddd' },
  credLabel: { fontSize:13, color:'#666' },
  credVal: { fontSize:14, fontWeight:500 },
  advanceSection: { background:'#F1EFE8', borderRadius:10, padding:'12px 14px', display:'flex', flexDirection:'column', gap:8 },
  advanceSectionTitle: { margin:'0 0 4px', fontSize:13, fontWeight:600 },
  mealBtn: { flex:1, padding:'9px 6px', fontSize:12, borderRadius:8, border:'1px solid #ddd', background:'white', cursor:'pointer', color:'#444' },
  mealBtnActive: { background:'#E1F5EE', borderColor:'#1D9E75', color:'#0F6E56', fontWeight:500 },
  primaryBtn: { padding:'10px 18px', fontSize:14, fontWeight:500, borderRadius:8, border:'none', background:'#1D9E75', color:'white', cursor:'pointer', flex:1 },
  secondaryBtn: { padding:'10px 18px', fontSize:14, borderRadius:8, border:'1px solid #ddd', background:'white', cursor:'pointer', flex:1 },
  checkSection: { marginBottom:14 },
  checkSectionTitle: { fontSize:13, fontWeight:600, margin:'0 0 8px' },
  allClearText: { fontSize:13, color:'#27500A', margin:0 },
  issueRow: { display:'flex', justifyContent:'space-between', alignItems:'center', padding:'5px 0', borderBottom:'1px solid #f0f0f0' },
  issueBadge: { fontSize:11, padding:'2px 8px', borderRadius:99, background:'#FCEBEB', color:'#791F1F', fontWeight:500 },
  checkRow: { display:'flex', alignItems:'center', gap:10, padding:'6px 0', cursor:'pointer', userSelect:'none' },
  checkbox: { width:20, height:20, borderRadius:4, border:'2px solid #ddd', display:'flex', alignItems:'center', justifyContent:'center', fontSize:12, fontWeight:700, flexShrink:0 },
  checkboxChecked: { background:'#1D9E75', border:'2px solid #1D9E75', color:'white' },
  refundRow: { display:'flex', justifyContent:'space-between', fontSize:13, padding:'3px 0' },
}
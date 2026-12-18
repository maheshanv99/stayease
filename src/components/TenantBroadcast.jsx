import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import BroadcastPanel from './BroadcastPanel'
import { TENANT_TEMPLATES } from '../lib/whatsapp'

const FILTERS = [
  { key: 'defaulters', label: 'Pending rent only', test: r => r.amount > 0 },
]

export default function TenantBroadcast({ propertyId, pgName }) {
  const [recipients, setRecipients] = useState([])
  const [loading, setLoading]       = useState(true)

  useEffect(() => { if (propertyId) load() }, [propertyId])

  async function load() {
    setLoading(true)
    const [{ data: tenants }, { data: dues }] = await Promise.all([
      supabase.from('tenants').select('id, full_name, phone')
        .eq('property_id', propertyId).eq('status', 'active'),
      supabase.from('invoices').select('tenant_id, total_amount')
        .eq('property_id', propertyId).in('status', ['pending', 'overdue']),
    ])

    const dueByTenant = {}
    ;(dues || []).forEach(d => {
      dueByTenant[d.tenant_id] = (dueByTenant[d.tenant_id] || 0) + d.total_amount
    })

    setRecipients((tenants || []).map(t => ({
      id: t.id,
      name: t.full_name,
      phone: t.phone,
      amount: dueByTenant[t.id] || 0,
    })))
    setLoading(false)
  }

  if (loading) return <p style={{ color: '#666', fontSize: 14 }}>Loading tenants...</p>

  return (
    <BroadcastPanel
      title="Message tenants"
      recipients={recipients}
      templates={TENANT_TEMPLATES}
      pgName={pgName}
      filters={FILTERS}
      groupScope={`property:${propertyId}`}
    />
  )
}
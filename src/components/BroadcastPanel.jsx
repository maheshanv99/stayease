import { useMemo, useState } from 'react'
import { toWhatsAppNumber, whatsAppLink } from '../lib/whatsapp'

function fill(text, r, pgName) {
  return text
    .replace(/\{name\}/g, r.name || '')
    .replace(/\{amount\}/g, r.amount != null ? Number(r.amount).toLocaleString('en-IN') : '')
    .replace(/\{pg\}/g, r.pg || pgName || '')
}

export default function BroadcastPanel({ title, recipients, templates, pgName, filters = [] }) {
  const [filterKey, setFilterKey] = useState('all')
  const [text, setText]           = useState(templates[0]?.body ?? '')
  const [sent, setSent]           = useState({})
  const [copied, setCopied]       = useState('')

  const shown = useMemo(() => {
    const f = filters.find(x => x.key === filterKey)
    return f ? recipients.filter(f.test) : recipients
  }, [filterKey, recipients, filters])

  const reachable = shown.filter(r => toWhatsAppNumber(r.phone))
  const skipped   = shown.length - reachable.length

  function sendOne(r) {
    const link = whatsAppLink(r.phone, fill(text, r, pgName))
    if (!link) return
    window.open(link, '_blank', 'noopener')
    setSent(s => ({ ...s, [r.id]: true }))
  }

  async function copy(value, label) {
    await navigator.clipboard.writeText(value)
    setCopied(label)
    setTimeout(() => setCopied(''), 2000)
  }

  const chip = (active) => ({
    padding: '6px 12px', fontSize: 12, borderRadius: 20, cursor: 'pointer',
    border: active ? '1px solid #1D9E75' : '1px solid #ddd',
    background: active ? '#E1F5EE' : 'white',
    color: active ? '#0F6E56' : '#444', fontWeight: active ? 500 : 400,
  })

  return (
    <div>
      <h3 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 12px' }}>{title}</h3>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {templates.map(t => (
          <button key={t.label} type="button" style={chip(false)} onClick={() => setText(t.body)}>
            {t.label}
          </button>
        ))}
      </div>

      <textarea value={text} onChange={e => setText(e.target.value)} rows={3}
        style={{ width: '100%', boxSizing: 'border-box', padding: 10, fontSize: 14, borderRadius: 8, border: '1px solid #ddd', fontFamily: 'inherit' }} />
      <p style={{ fontSize: 11, color: '#999', margin: '4px 0 12px' }}>
        {'{name}'}, {'{amount}'} and {'{pg}'} are filled in for each person.
      </p>

      {filters.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          <button type="button" style={chip(filterKey === 'all')} onClick={() => setFilterKey('all')}>
            Everyone ({recipients.length})
          </button>
          {filters.map(f => (
            <button key={f.key} type="button" style={chip(filterKey === f.key)} onClick={() => setFilterKey(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <button type="button" style={chip(false)} onClick={() => copy(text, 'message')}>
          📋 Copy message
        </button>
        <button type="button" style={chip(false)}
          onClick={() => copy(reachable.map(r => toWhatsAppNumber(r.phone)).join(', '), 'numbers')}>
          👥 Copy numbers (for a WhatsApp group)
        </button>
        {copied && <span style={{ fontSize: 12, color: '#1D9E75', alignSelf: 'center' }}>✓ {copied} copied</span>}
      </div>

      <p style={{ fontSize: 12, color: '#666', margin: '0 0 8px' }}>
        {reachable.length} reachable{skipped > 0 ? ` · ${skipped} skipped (invalid number)` : ''}
      </p>

      <div style={{ background: 'white', borderRadius: 10, overflow: 'hidden' }}>
        {shown.length === 0 && <p style={{ padding: 16, color: '#666', fontSize: 14, margin: 0 }}>No one to message.</p>}
        {shown.map(r => {
          const ok = !!toWhatsAppNumber(r.phone)
          return (
            <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid #f0f0f0' }}>
              <div style={{ flex: 1 }}>
                <p style={{ margin: 0, fontSize: 14, fontWeight: 500 }}>{r.name}</p>
                <p style={{ margin: '2px 0 0', fontSize: 12, color: ok ? '#666' : '#D85A30' }}>
                  {r.phone || 'No phone'}{!ok && ' · invalid number'}
                  {r.amount > 0 && ` · due ₹${Number(r.amount).toLocaleString('en-IN')}`}
                </p>
              </div>
              {sent[r.id] ? (
                <span style={{ fontSize: 12, color: '#1D9E75' }}>✓ Opened</span>
              ) : (
                <button type="button" disabled={!ok} onClick={() => sendOne(r)}
                  style={{ padding: '6px 12px', fontSize: 12, borderRadius: 8, border: '1px solid #25D366',
                    background: ok ? '#E9FBEF' : '#f5f5f5', color: ok ? '#128C4B' : '#aaa', cursor: ok ? 'pointer' : 'not-allowed' }}>
                  📱 Send
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
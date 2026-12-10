import { openWhatsApp } from '../lib/whatsapp'

export default function RemindButton({ phone, text, label = '📱 Remind' }) {
  return (
    <button
      type="button"
      onClick={() => openWhatsApp(phone, text)}
      style={{
        padding: '6px 12px', fontSize: 12, borderRadius: 8,
        border: '1px solid #25D366', background: '#E9FBEF',
        color: '#128C4B', cursor: 'pointer', whiteSpace: 'nowrap',
      }}
    >
      {label}
    </button>
  )
}
// Converts any valid Indian mobile into the 91XXXXXXXXXX form wa.me expects
export function toWhatsAppNumber(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '')
  if (/^[6-9]\d{9}$/.test(digits)) return '91' + digits
  if (/^91[6-9]\d{9}$/.test(digits)) return digits
  return null
}

export function whatsAppLink(phone, text) {
  const number = toWhatsAppNumber(phone)
  if (!number) return null
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`
}

// Call this directly from a click handler so the browser doesn't block the popup
export function openWhatsApp(phone, text) {
  const link = whatsAppLink(phone, text)
  if (!link) {
    alert('This number is not a valid mobile number. Edit the tenant or owner first.')
    return false
  }
  window.open(link, '_blank', 'noopener')
  return true
}

export function rentReminderText({ tenantName, amount, month, pgName }) {
  return `Hi ${tenantName}, your rent of ₹${Number(amount).toLocaleString('en-IN')} for ${month} is pending. Please pay at the earliest. — ${pgName}`
}

export function loginShareText({ pgName, appUrl, email, password }) {
  return `Welcome to StayEase!\n\nYour PG "${pgName}" is ready.\n\nLogin details:\nURL: ${appUrl}\nEmail: ${email}\nPassword: ${password}\n\nPlease change your password after first login.`
}

export const TENANT_TEMPLATES = [
  { label: 'Rent reminder', body: 'Hi {name}, your rent of ₹{amount} is pending. Please pay at the earliest. — {pg}' },
  { label: 'General notice', body: 'Hi {name}, a notice from {pg}: ' },
  { label: 'Custom', body: '' },
]

export const OWNER_TEMPLATES = [
  { label: 'Renewal reminder', body: 'Hi {name}, your StayEase subscription for {pg} is due for renewal. Please contact us to renew.' },
  { label: 'General update', body: 'Hi {name}, an update from StayEase: ' },
  { label: 'Custom', body: '' },
]
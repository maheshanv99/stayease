export function validateOwner(v) {
  const e = {}

  const name = String(v.fullName || '').trim()
  if (name.length < 2) e.fullName = 'Owner name must be at least 2 characters'

  const email = String(v.email || '').trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) e.email = 'Enter a valid email address'

  const phone = String(v.phone || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '')
  if (!/^[6-9]\d{9}$/.test(phone)) e.phone = 'Enter a valid 10-digit mobile number (starts with 6-9)'

  if (!['basic', 'standard', 'premium'].includes(v.plan)) e.plan = 'Choose a plan'

  if (String(v.pgName || '').trim().length < 2) e.pgName = 'PG name is required'

  return e
}

export async function getFunctionError(error, data) {
  if (data?.error) return data.error
  try {
    const body = await error?.context?.json()
    return body?.error || error.message
  } catch {
    return error?.message || 'Something went wrong'
  }
}
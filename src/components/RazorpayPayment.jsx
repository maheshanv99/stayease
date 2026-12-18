import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { getFunctionError } from '../lib/validateOwner'

export default function RazorpayPayment({ invoice, tenant, onSuccess }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr]   = useState('')

  async function pay() {
    setErr('')
    setBusy(true)
    try {
      if (!window.Razorpay) {
        throw new Error('Payment page did not load. Refresh the page and try again.')
      }

      // 1. Create the order on the server
      const { data: order, error: orderErr } = await supabase.functions.invoke('create-order', {
        body: {
          invoiceId: invoice.id,
          amount: invoice.total_amount,
          tenantName: tenant.full_name,
          tenantEmail: tenant.email || '',
          tenantPhone: tenant.phone,
        },
      })
      if (orderErr || order?.error) {
        throw new Error(await getFunctionError(orderErr, order))
      }

      // 2. Open Razorpay checkout
      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        order_id: order.orderId,
        name: 'StayEase',
        description: 'Rent payment',
        prefill: {
          name: tenant.full_name,
          email: tenant.email || '',
          contact: tenant.phone,
        },
        theme: { color: '#1D9E75' },
        modal: {
          ondismiss: () => setBusy(false),
        },
        handler: async (resp) => {
          // 3. Verify the payment on the server
          const { data: result, error: verifyErr } = await supabase.functions.invoke('verify-payment', {
            body: {
              razorpay_order_id: resp.razorpay_order_id,
              razorpay_payment_id: resp.razorpay_payment_id,
              razorpay_signature: resp.razorpay_signature,
              invoiceId: invoice.id,
              tenantId: tenant.id,
              propertyId: tenant.property_id,
              amount: invoice.total_amount,
            },
          })
          setBusy(false)
          if (verifyErr || result?.error) {
            setErr(`Payment received but not confirmed: ${await getFunctionError(verifyErr, result)}`)
            return
          }
          if (onSuccess) onSuccess()
        },
      })
      rzp.open()
    } catch (e) {
      setErr(e.message || 'Could not start payment')
      setBusy(false)
    }
  }

  return (
    <div>
      <button onClick={pay} disabled={busy} style={styles.payBtn}>
        {busy ? 'Opening payment...' : `💳 Pay ₹${invoice.total_amount.toLocaleString('en-IN')}`}
      </button>
      {err && <p style={styles.err}>{err}</p>}
    </div>
  )
}

const styles = {
  payBtn: { padding: '9px 14px', fontSize: 13, fontWeight: 500, borderRadius: 8, border: 'none', background: '#1D9E75', color: 'white', cursor: 'pointer', width: '100%' },
  err: { fontSize: 12, color: '#D85A30', margin: '6px 0 0' },
}

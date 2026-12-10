import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

const PLAN_ROOMS: Record<string, number> = { basic: 20, standard: 50, premium: 999 }

function makeTempPassword() {
  return `Stay@${Math.floor(10000 + Math.random() * 90000)}`
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  )

  try {
    // 1. Caller must be the super admin
    const token = (req.headers.get('authorization') ?? '').replace('Bearer ', '')
    const { data: { user: caller } } = await supabase.auth.getUser(token)
    if (!caller) return json({ error: 'Not logged in', errors: {} }, 401)

    const { data: cp } = await supabase
      .from('profiles').select('role, is_super_admin').eq('id', caller.id).maybeSingle()
    if (!(cp?.is_super_admin || cp?.role === 'super_admin')) {
      return json({ error: 'Only the super admin can add owners', errors: {} }, 403)
    }

    // 2. Validate input
    const input = await req.json().catch(() => null)
    if (!input) return json({ error: 'Invalid request', errors: {} }, 400)

    const fullName = String(input.fullName ?? '').trim()
    const email    = String(input.email ?? '').trim().toLowerCase()
    const phone    = String(input.phone ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '')
    const plan     = String(input.plan ?? '').toLowerCase()
    const pgName   = String(input.pgName ?? '').trim()
    const address  = String(input.address ?? '').trim()

    const errors: Record<string, string> = {}
    if (fullName.length < 2) errors.fullName = 'Owner name must be at least 2 characters'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'Enter a valid email address'
    if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter a valid 10-digit mobile number (starts with 6-9)'
    if (!(plan in PLAN_ROOMS)) errors.plan = 'Choose a plan: Basic, Standard or Premium'
    if (pgName.length < 2) errors.pgName = 'PG name is required'
    if (address.length > 300) errors.address = 'Address is too long (max 300)'
    if (Object.keys(errors).length > 0) {
      return json({ error: Object.values(errors)[0], errors }, 400)
    }

    // 3. Is this email already in use?
    const { data: list } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 })
    const existing = list?.users?.find(u => u.email?.toLowerCase() === email)

    const password = makeTempPassword()
    let userId: string
    let createdNewLogin = false

    if (existing) {
      const { data: prof } = await supabase
        .from('profiles').select('role').eq('id', existing.id).maybeSingle()

      // A live account (owner, tenant or admin) can never be reused
      if (prof) {
        return json({
          error: `This email already belongs to a ${prof.role} account`,
          errors: { email: 'Already in use' },
        }, 409)
      }

      // Leftover login with no profile: ask before reusing it
      if (!input.reactivate) {
        return json({
          needsReactivation: true,
          message: 'This email was used by a deleted owner. Reactivate that login?',
        }, 200)
      }

      // Confirmed: reuse the login with a fresh temporary password
      userId = existing.id
      const { error: pwErr } = await supabase.auth.admin.updateUserById(userId, {
        password,
        email_confirm: true,
      })
      if (pwErr) return json({ error: `Could not reset login: ${pwErr.message}`, errors: {} }, 500)
    } else {
      const { data: created, error: cErr } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, role: 'owner' },
      })
      if (cErr || !created?.user) {
        return json({ error: cErr?.message || 'Could not create login', errors: {} }, 500)
      }
      userId = created.user.id
      createdNewLogin = true
    }

    // 4. Owner profile
    const { error: profErr } = await supabase.from('profiles').upsert({
      id:                  userId,
      full_name:           fullName,
      phone,
      role:                'owner',
      subscription_plan:   plan,
      subscription_status: 'trial',
      subscription_start:  new Date().toISOString().slice(0, 10),
      subscription_end:    new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      max_rooms:           PLAN_ROOMS[plan],
    })
    if (profErr) {
      // Don't leave a half-made login behind
      if (createdNewLogin) await supabase.auth.admin.deleteUser(userId)
      return json({ error: `Could not save owner: ${profErr.message}`, errors: {} }, 500)
    }

    // 5. PG
    const { error: pgErr } = await supabase.from('pg_properties').insert({
      owner_id: userId, name: pgName, address, plan_tier: plan,
    })
    if (pgErr) return json({ error: `Owner saved but PG failed: ${pgErr.message}`, errors: {} }, 500)

    return json({
      success: true,
      userId,
      email,
      tempPassword: password,
      reactivated: !createdNewLogin,
    })
  } catch (err) {
    console.error(err)
    return json({ error: String(err), errors: {} }, 500)
  }
})
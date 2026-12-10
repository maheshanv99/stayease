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
    if (!caller) return json({ error: 'Not logged in' }, 401)

    const { data: cp } = await supabase
      .from('profiles').select('role, is_super_admin').eq('id', caller.id).maybeSingle()
    if (!(cp?.is_super_admin || cp?.role === 'super_admin')) {
      return json({ error: 'Only the super admin can edit owners' }, 403)
    }

    // 2. Read and validate input
    const input = await req.json().catch(() => null)
    if (!input?.ownerId) return json({ error: 'ownerId is required' }, 400)

    const fullName = String(input.fullName ?? '').trim()
    const email    = String(input.email ?? '').trim().toLowerCase()
    const phone    = String(input.phone ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '')
    const pgName   = String(input.pgName ?? '').trim()
    const address  = String(input.address ?? '').trim()

    const errors: Record<string, string> = {}
    if (fullName.length < 2) errors.fullName = 'Owner name must be at least 2 characters'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'Enter a valid email address'
    if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter a valid 10-digit mobile number (starts with 6-9)'
    if (pgName.length < 2) errors.pgName = 'PG name is required'
    if (address.length > 300) errors.address = 'Address is too long (max 300)'
    if (Object.keys(errors).length > 0) {
      return json({ error: Object.values(errors)[0], errors }, 400)
    }

    // 3. Target must be an owner
    const { data: target } = await supabase
      .from('profiles').select('role').eq('id', input.ownerId).maybeSingle()
    if (!target) return json({ error: 'Owner not found' }, 404)
    if (target.role !== 'owner') return json({ error: 'That account is not a PG owner' }, 400)

    // 4. Email change: check for duplicates, then update the login
    const { data: current } = await supabase.auth.admin.getUserById(input.ownerId)
    const oldEmail = current?.user?.email?.toLowerCase() ?? ''

    if (email !== oldEmail) {
      const { data: list } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 })
      const taken = list?.users?.some(u => u.email?.toLowerCase() === email && u.id !== input.ownerId)
      if (taken) {
        return json({
          error: 'That email is already used by another account',
          errors: { email: 'Already in use' },
        }, 409)
      }
      const { error: authErr } = await supabase.auth.admin.updateUserById(input.ownerId, {
        email,
        email_confirm: true,
      })
      if (authErr) return json({ error: `Could not change login email: ${authErr.message}`, errors: {} }, 500)
    }

    // 5. Owner profile
    const { error: profErr } = await supabase.from('profiles').update({
      full_name: fullName,
      phone,
    }).eq('id', input.ownerId)
    if (profErr) return json({ error: `Could not save owner: ${profErr.message}`, errors: {} }, 500)

    // 6. PG details (first PG of this owner)
    if (input.propertyId) {
      const { error: pgErr } = await supabase.from('pg_properties').update({
        name: pgName,
        address,
      }).eq('id', input.propertyId).eq('owner_id', input.ownerId)
      if (pgErr) return json({ error: `Owner saved but PG failed: ${pgErr.message}`, errors: {} }, 500)
    }

    return json({ success: true })
  } catch (err) {
    console.error(err)
    return json({ error: String(err), errors: {} }, 500)
  }
})
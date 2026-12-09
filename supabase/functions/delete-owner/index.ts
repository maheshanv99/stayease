import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  )

  try {
    // 1. Confirm the caller is a logged-in super admin
    const token = (req.headers.get('authorization') ?? '').replace('Bearer ', '')
    const { data: { user: caller } } = await supabase.auth.getUser(token)
    if (!caller) return json({ error: 'Not logged in' }, 401)

    const { data: callerProfile } = await supabase
      .from('profiles').select('role, is_super_admin').eq('id', caller.id).maybeSingle()
    if (!(callerProfile?.is_super_admin || callerProfile?.role === 'super_admin')) {
      return json({ error: 'Only the super admin can delete owners' }, 403)
    }

    const { ownerId } = await req.json()
    if (!ownerId) return json({ error: 'ownerId is required' }, 400)

    // 2. Target must be an owner, never an admin or tenant
    const { data: target } = await supabase
      .from('profiles').select('role, full_name').eq('id', ownerId).maybeSingle()
    if (!target) return json({ error: 'Owner not found' }, 404)
    if (target.role !== 'owner') return json({ error: 'That account is not a PG owner' }, 400)

    // 3. Block if tenants are still active
    const { data: props } = await supabase.from('pg_properties').select('id').eq('owner_id', ownerId)
    const propIds = (props ?? []).map(p => p.id)
    if (propIds.length > 0) {
      const { count } = await supabase.from('tenants')
        .select('id', { count: 'exact', head: true })
        .in('property_id', propIds).eq('status', 'active')
      if ((count ?? 0) > 0) {
        return json({ error: `${target.full_name} still has ${count} active tenant(s). Vacate them first.` }, 409)
      }
    }

    // 4. Remove PG data, profile, then login
    if (propIds.length > 0) {
      const { error: pgErr } = await supabase.from('pg_properties').delete().in('id', propIds)
      if (pgErr) return json({ error: `Could not delete PG data: ${pgErr.message}` }, 500)
    }
    const { error: profErr } = await supabase.from('profiles').delete().eq('id', ownerId)
    if (profErr) return json({ error: `Could not delete profile: ${profErr.message}` }, 500)

    const { error: authErr } = await supabase.auth.admin.deleteUser(ownerId)
    if (authErr) return json({ error: `Profile removed but login not deleted: ${authErr.message}` }, 500)

    return json({ success: true })
  } catch (err) {
    console.error(err)
    return json({ error: String(err) }, 500)
  }
})
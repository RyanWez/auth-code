import {
  getCorsHeaders,
  jsonResponse,
  requireSuperAdmin,
  isValidUuid,
} from '../_shared/adminAuth.ts';

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders);
  }

  const { context, errorResponse } = await requireSuperAdmin(req, corsHeaders);
  if (errorResponse || !context) {
    return errorResponse!;
  }

  let body: { userId?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400, corsHeaders);
  }

  const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
  if (!userId || !isValidUuid(userId)) {
    return jsonResponse({ error: 'Invalid userId' }, 400, corsHeaders);
  }

  const { caller, serviceClient } = context;

  // Prevent self-deletion
  if (userId === caller.id) {
    return jsonResponse(
      { error: 'Cannot delete your own account' },
      400,
      corsHeaders
    );
  }

  // Verify target user is not a super_admin
  const { data: targetProfile, error: lookupError } = await serviceClient
    .from('profiles')
    .select('id, role')
    .eq('id', userId)
    .maybeSingle();

  if (lookupError) {
    console.error('[admin-delete-user] Profile lookup failed:', lookupError.message);
    return jsonResponse({ error: 'Failed to look up target user' }, 500, corsHeaders);
  }

  if (targetProfile?.role === 'super_admin') {
    return jsonResponse(
      { error: 'Super Admin accounts cannot be deleted from this panel' },
      403,
      corsHeaders
    );
  }

  if (!targetProfile) {
    return jsonResponse({ error: 'User not found' }, 404, corsHeaders);
  }

  // Delete from auth.users (ON DELETE CASCADE removes public.profiles row automatically)
  const { error: deleteError } = await serviceClient.auth.admin.deleteUser(userId);
  if (deleteError) {
    console.error('[admin-delete-user] Delete failed:', deleteError.message);
    return jsonResponse(
      { error: deleteError.message || 'Failed to delete user' },
      500,
      corsHeaders
    );
  }

  return jsonResponse({ deleted: true, userId }, 200, corsHeaders);
});

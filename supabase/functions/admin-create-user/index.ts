import {
  getCorsHeaders,
  jsonResponse,
  requireSuperAdmin,
  isValidEmail,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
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

  let body: { email?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400, corsHeaders);
  }

  const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!rawEmail || !isValidEmail(rawEmail)) {
    return jsonResponse({ error: 'Please provide a valid email address' }, 400, corsHeaders);
  }

  if (password.length < MIN_PASSWORD_LENGTH) {
    return jsonResponse(
      { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` },
      400,
      corsHeaders
    );
  }

  if (password.length > MAX_PASSWORD_LENGTH) {
    return jsonResponse(
      { error: `Password must be at most ${MAX_PASSWORD_LENGTH} characters` },
      400,
      corsHeaders
    );
  }

  const { serviceClient } = context;

  const { data: created, error: createError } = await serviceClient.auth.admin.createUser({
    email: rawEmail,
    password,
    email_confirm: true,
  });

  if (createError || !created.user) {
    return jsonResponse(
      { error: createError?.message || 'Failed to create user' },
      400,
      corsHeaders
    );
  }

  // Ensure the new user has a profile row with least-privilege 'user' role
  const { error: profileError } = await serviceClient
    .from('profiles')
    .upsert(
      {
        id: created.user.id,
        email: rawEmail,
        role: 'user',
      },
      { onConflict: 'id' }
    );

  if (profileError) {
    console.error('[admin-create-user] Profile upsert failed:', profileError.message);
    // Clean up orphaned auth user if profile setup fails
    await serviceClient.auth.admin.deleteUser(created.user.id);
    return jsonResponse(
      { error: 'Failed to initialize user profile' },
      500,
      corsHeaders
    );
  }

  return jsonResponse(
    {
      user: {
        id: created.user.id,
        email: rawEmail,
        role: 'user',
        created_at: created.user.created_at,
      },
    },
    201,
    corsHeaders
  );
});

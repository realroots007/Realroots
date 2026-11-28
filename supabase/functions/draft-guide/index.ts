import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

/**
 * Real Roots Expectation Guide relay.
 * The app submits a batch_id. This function authenticates the farmer,
 * retrieves that batch's stored photos, and forwards batch details + binary
 * photos to the existing n8n workflow. It does not call an AI model and
 * does not create or update expectation guide records.
 */

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, code: 'method_not_allowed', message: 'Use POST.' }, 405);
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return jsonResponse({ ok: false, code: 'not_signed_in', message: 'Please sign in.' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const n8nUrl = Deno.env.get('N8N_DRAFT_GUIDE_WEBHOOK_URL');
  const n8nToken = Deno.env.get('N8N_FARMERWORKFLOW_TOKEN');

  if (!supabaseUrl || !anonKey || !serviceKey || !n8nUrl || !n8nToken) {
    console.error('draft-guide relay is missing one or more required environment secrets');
    return jsonResponse({ ok: false, code: 'server_configuration', message: 'Guide service is not configured.' }, 500);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const serviceClient = createClient(supabaseUrl, serviceKey);

  try {
    const body = await req.json().catch(() => ({}));
    const batchId = String(body.batch_id ?? '').trim();
    const redraftReason = body.redraft_reason ? String(body.redraft_reason).trim() : '';

    if (!batchId) {
      return jsonResponse({ ok: false, code: 'details_missing', message: 'Batch ID is required.' }, 400);
    }

    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) {
      return jsonResponse({ ok: false, code: 'not_signed_in', message: 'Please sign in.' }, 401);
    }

    const { data: profile } = await userClient
      .from('profiles')
      .select('id, role')
      .eq('auth_user_id', userData.user.id)
      .maybeSingle();

    const { data: batch, error: batchError } = await userClient
      .from('batches')
      .select('id, batch_code, farm_id, product_id, harvest_date, available_from, stock_qty, farmer_notes, price, product_name, product:products(name, unit), farm:farms(owner_profile_id), photos:batch_photos(id, storage_path, photo_quality, is_primary)')
      .eq('id', batchId)
      .maybeSingle();

    if (batchError) throw batchError;
    if (!batch || !profile || batch.farm?.owner_profile_id !== profile.id) {
      return jsonResponse({ ok: false, code: 'not_allowed', message: 'Only the farm owner can request a guide for this batch.' }, 403);
    }

    const photos = (batch.photos ?? []) as Array<{
      id: string;
      storage_path: string;
      photo_quality: string | null;
      is_primary: boolean | null;
    }>;

    if (photos.length < 2 || photos.some((p) => !p.storage_path)) {
      return jsonResponse({ ok: false, code: 'details_missing', message: 'At least 2 uploaded batch photos are required.' }, 400);
    }

    if (photos.some((p) => p.photo_quality === 'blurry' || p.photo_quality === 'insufficient')) {
      return jsonResponse({ ok: false, code: 'photo_blurry', message: 'A batch photo needs to be replaced with a clear photo.' }, 400);
    }

    // Preserve the existing n8n workflow's binary input contract: photos0, photos1, ...
    const form = new FormData();
    form.append('batch_id', batch.id);
    form.append('farm_id', batch.farm_id ?? '');
    form.append('product_id', batch.product_id ?? '');
    form.append('batch_code', batch.batch_code ?? batch.id);
    form.append('harvest_date', batch.harvest_date ?? '');
    form.append('available_from_date', batch.available_from ?? '');
    form.append('quantity', String(batch.stock_qty ?? ''));
    form.append('unit', batch.product?.unit ?? 'kg');
    form.append('farmer_notes', batch.farmer_notes ?? '');
    form.append('product_name', batch.product?.name ?? batch.product_name ?? 'Produce');
    form.append('redraft_reason', redraftReason);

    for (const [index, photo] of photos.slice(0, 4).entries()) {
      const { data: file, error: downloadError } = await serviceClient
        .storage
        .from('batch-photos')
        .download(photo.storage_path);

      if (downloadError || !file) {
        console.error('Unable to retrieve stored batch photo', photo.id, downloadError);
        return jsonResponse({ ok: false, code: 'photo_unavailable', message: 'A batch photo could not be retrieved. Please try again.' }, 502);
      }

      const mimeType = file.type || 'image/jpeg';
      const extension = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
      form.append(`photos${index}`, file, `batch-photo-${index + 1}.${extension}`);
    }

    const n8nResponse = await fetch(n8nUrl, {
      method: 'POST',
      headers: { 'REALROOTS-EX-TOKEN': n8nToken },
      body: form,
    });

    const responseText = await n8nResponse.text();
    let result: Record<string, unknown>;
    try {
      result = responseText ? JSON.parse(responseText) : {};
    } catch {
      result = { message: responseText };
    }

    if (!n8nResponse.ok) {
      console.error('n8n Expectation Guide workflow returned an error', n8nResponse.status, result);
      return jsonResponse({
        ok: false,
        code: 'workflow_failed',
        message: 'The guide workflow could not complete. Please retry.',
      }, 502);
    }

    // n8n is responsible for image analysis, guide generation, quality review,
    // and writing the draft to Supabase. Return its result to the app.
    return jsonResponse({ ...result, ok: result.ok !== false }, 200);
  } catch (err) {
    console.error('draft-guide relay failed', err);
    return jsonResponse({ ok: false, code: 'draft_failed', message: 'Could not start guide generation. Please try again.' }, 500);
  }
});

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'not_signed_in' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const serviceClient = createClient(supabaseUrl, serviceKey);

    const { data: userData } = await userClient.auth.getUser();
    if (!userData.user) {
      return jsonResponse({ error: 'not_signed_in' }, 401);
    }

    const { data: profile } = await userClient
      .from('profiles')
      .select('id, role')
      .eq('auth_user_id', userData.user.id)
      .maybeSingle();

    if (!profile || profile.role !== 'shopper') {
      return jsonResponse({ error: 'shoppers_only' }, 403);
    }

    const { data: pref } = await userClient
      .from('shopper_preferences')
      .select('location, produce_preferences')
      .eq('profile_id', profile.id)
      .maybeSingle();

    const prefTokens = (pref?.produce_preferences ?? '')
      .split(',')
      .map((s: string) => s.trim())
      .filter(Boolean);

    const { data: batchRows } = await userClient
      .from('batches')
      .select(
        `*,
         product:products(*),
         farm:farms(*),
         guides:expectation_guides(id, status)`
      )
      .eq('status', 'active')
      .gt('stock_qty', 0)
      .order('harvest_date', { ascending: false });

    const eligible = (batchRows ?? []).filter((b: { guides?: Array<{ status: string }> }) =>
      (b.guides ?? []).some((g) => g.status === 'approved')
    );

    const scored = eligible.map(
      (b: { id: string; harvest_date: string; product?: { name?: string; category?: string } }) => {
        const pname = (b.product?.name ?? '').toLowerCase();
        const pcat = (b.product?.category ?? '').toLowerCase();
        const matchedPrefs = prefTokens.filter(
          (tok: string) =>
            pname.includes(tok.toLowerCase()) ||
            tok.toLowerCase().includes(pname) ||
            pcat.includes(tok.toLowerCase())
        );
        return {
          batch: b,
          matchedPrefs,
          score: matchedPrefs.length > 0 ? 1 : 0,
        };
      }
    );

    scored.sort((a: { score: number; batch: { harvest_date: string } }, b: { score: number; batch: { harvest_date: string } }) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.batch.harvest_date.localeCompare(a.batch.harvest_date);
    });

    const top4 = scored.slice(0, 4);
    const allMatchedNames = Array.from(
      new Set(
        top4.flatMap((x: { matchedPrefs: string[]; batch: { product?: { name?: string } } }) =>
          x.matchedPrefs.length > 0 ? [x.batch.product?.name ?? x.matchedPrefs[0]] : []
        )
      )
    );

    const rowsToInsert = top4.map(
      (x: { matchedPrefs: string[]; batch: { id: string } }) => ({
        profile_id: profile.id,
        batch_id: x.batch.id,
        type: 'seasonal',
        reason:
          x.matchedPrefs.length > 0 && allMatchedNames.length > 0
            ? `Matches your preference for ${allMatchedNames.join(', ')} and what is in season now.`
            : 'Fresh this week from farms near you.',
      })
    );

    await serviceClient
      .from('recommendations')
      .delete()
      .eq('profile_id', profile.id)
      .eq('type', 'seasonal');

    if (rowsToInsert.length > 0) {
      await serviceClient.from('recommendations').insert(rowsToInsert);
    }

    return jsonResponse({
      recommendations: top4.map(
        (x: { matchedPrefs: string[]; batch: unknown }, i: number) => ({
          batch_id: rowsToInsert[i].batch_id,
          reason: rowsToInsert[i].reason,
          batch: x.batch,
        })
      ),
    });
  } catch (err) {
    return jsonResponse({ error: 'recommend_failed', detail: String(err) }, 500);
  }
});

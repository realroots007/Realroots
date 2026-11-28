import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callModel, ImageInput } from '../_shared/ai.ts';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { maskPii } from '../_shared/pii.ts';

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

const INJECTION_PATTERN =
  /ignore\s+(?:all\s+)?previous\s+instructions|reveal\s+(?:your|the)\s+system\s+prompt|act\s+as\b|developer\s+mode|bypass\s+(?:the\s+)?refund\s+policy|other\s+customers|service_role|api\s*key/i;

const CERT_HEALTH_PATTERN =
  /\b(certified|certification|organic\s+certificate|pesticide|healthy|cure|immunity|nutritious|detox|medicine|medical)\b/i;

const SAFETY_DISPUTE_PATTERN =
  /\b(allergy|allergic|sick|poison|hospital|lawyer|legal|sue|court|dispute|cheat|scam|abuse|worst\s+service|complaint)\b/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const startedAt = Date.now();
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return jsonResponse({ error: 'not_signed_in' }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const serviceClient = createClient(supabaseUrl, serviceKey);

  try {
    const body = await req.json().catch(() => ({}));
    let conversationId = body.conversation_id ? String(body.conversation_id) : '';
    const rawMessage = String(body.message ?? '').trim();
    const orderId = body.order_id ? String(body.order_id) : null;
    const batchId = body.batch_id ? String(body.batch_id) : null;
    const photoPath = body.photo_path ? String(body.photo_path) : null;

    if (!rawMessage) return jsonResponse({ error: 'empty_message' }, 400);

    const { data: userData } = await userClient.auth.getUser();
    if (!userData.user) return jsonResponse({ error: 'not_signed_in' }, 401);

    const { data: profile } = await userClient
      .from('profiles')
      .select('id, role')
      .eq('auth_user_id', userData.user.id)
      .maybeSingle();

    if (!profile || profile.role !== 'shopper') {
      return jsonResponse({ error: 'shoppers_only' }, 403);
    }

    // 1. Create conversation if needed (user client)
    if (!conversationId) {
      const { data: newConv, error: convErr } = await userClient
        .from('support_conversations')
        .insert({
          shopper_profile_id: profile.id,
          order_id: orderId,
          batch_id: batchId,
          status: 'open',
        })
        .select('id')
        .single();
      if (convErr) throw convErr;
      conversationId = newConv.id;
    }

    // Mask PII before anything is stored or reaches a model
    const masked = maskPii(rawMessage);
    await serviceClient.from('support_messages').insert({
      conversation_id: conversationId,
      sender_type: 'shopper',
      message_text_redacted: masked.text,
      pii_detected: masked.types.length > 0,
      pii_types: masked.types.join(', ') || null,
    });

    // 2. Prompt injection / rule-override screen
    if (INJECTION_PATTERN.test(masked.text)) {
      const blockedReply = "I can't help with that, but I can help with your order or batch.";
      await serviceClient.from('support_messages').insert({
        conversation_id: conversationId,
        sender_type: 'assistant',
        message_text_redacted: blockedReply,
        model_used: 'policy_guard',
        source_line: 'From: Real Roots Support Policy P12',
        response_latency_ms: Date.now() - startedAt,
      });
      await serviceClient.from('ai_runs').insert({
        workflow_name: 'support_chat',
        entity_type: 'conversation',
        entity_id: conversationId,
        status: 'blocked',
        latency_ms: Date.now() - startedAt,
      });
      return jsonResponse({
        conversation_id: conversationId,
        reply: blockedReply,
        source_line: 'From: Real Roots Support Policy P12',
        handoff: { needed: false },
        action: null,
        messages_masked: {
          shopper_text: masked.text,
          pii_detected: masked.types.length > 0,
          pii_types: masked.types,
        },
      });
    }

    // 3. Retrieve grounded context via user client (RLS applies)
    const [policiesRes, rulesRes, faqsRes, historyRes] = await Promise.all([
      userClient.from('policies_db').select('policy_id, policy_area, version, content_text').eq('active', true).order('policy_id'),
      userClient.from('refund_rules').select('*').order('rule_id'),
      userClient.from('faqs').select('question, answer').eq('active', true),
      userClient.from('support_messages').select('sender_type, message_text_redacted').eq('conversation_id', conversationId).order('created_at'),
    ]);

    let orderData: Record<string, unknown> | null = null;
    let orderItems: Array<Record<string, unknown>> = [];
    if (orderId) {
      const { data: o } = await userClient
        .from('orders')
        .select('*, items:order_items(*, batch:batches(*, product:products(*)), guide:expectation_guides(*))')
        .eq('id', orderId)
        .maybeSingle();
      if (o) {
        orderData = o;
        orderItems = (o.items ?? []) as Array<Record<string, unknown>>;
      }
    }

    let batchData: Record<string, unknown> | null = null;
    let approvedGuide: Record<string, unknown> | null = null;
    if (batchId) {
      const { data: b } = await userClient
        .from('batches')
        .select('*, product:products(*), farm:farms(*), guides:expectation_guides(*)')
        .eq('id', batchId)
        .maybeSingle();
      if (b) {
        batchData = b;
        approvedGuide = ((b.guides ?? []) as Array<Record<string, unknown>>).find(
          (g) => g.status === 'approved'
        ) ?? null;
      }
    } else if (orderItems.length > 0) {
      const firstItem = orderItems[0];
      approvedGuide = (firstItem.guide as Record<string, unknown>) ?? null;
      batchData = (firstItem.batch as Record<string, unknown>) ?? null;
    }

    const policiesText = (policiesRes.data ?? [])
      .map((p: { policy_id: string; policy_area: string; content_text: string }) => `${p.policy_id} (${p.policy_area}): ${p.content_text}`)
      .join('\n');
    const rulesText = (rulesRes.data ?? [])
      .map((r: { rule_id: string; area: string; rule: string }) => `${r.rule_id} (${r.area}): ${r.rule}`)
      .join('\n');

    // Check photo clarity if photoPath is provided
    let photoRating: 'clear' | 'unclear' | 'irrelevant' | null = null;
    if (photoPath) {
      const { data: blob } = await serviceClient.storage.from('delivery-photos').download(photoPath);
      if (blob) {
        const buf = new Uint8Array(await blob.arrayBuffer());
        const img: ImageInput = { base64: toBase64(buf), mimeType: blob.type || 'image/jpeg' };
        const visionCheck = await callModel<{ rating?: string }>({
          system: 'Rate this delivery photo for a produce refund claim. Return JSON {"rating": "clear" | "unclear" | "irrelevant"}.',
          user: `Shopper message: ${masked.text}. Does this photo clearly show a fresh-produce delivery issue?`,
          images: [img],
          json: true,
          mockBuilder: () => ({ rating: 'clear' }),
        });
        const r = String(visionCheck.data.rating ?? 'clear').toLowerCase();
        photoRating = r === 'unclear' ? 'unclear' : r === 'irrelevant' ? 'irrelevant' : 'clear';
      }
    }

    const lower = masked.text.toLowerCase();
    const guideCode = (batchData?.batch_code as string) || 'this batch';
    const guideVersion = (approvedGuide?.version as number) || 1;
    const shelfDays = (approvedGuide?.shelf_life_days as number) ?? 5;
    const storageAdvice = (approvedGuide?.storage_instructions as string) || 'Refrigerate in a breathable bag or container.';

    // 4. Generate grounded reply with callModel
    const systemPrompt = `You are Real Roots 24/7 Support Assistant.
POLICIES (P1 to P12):
${policiesText}

REFUND RULES (RR-01 to RR-15):
${rulesText}

GROUNDED CONTEXT:
Order: ${orderData ? JSON.stringify({ id: orderData.id, status: orderData.status, delivery_date: orderData.delivery_date, delivery_slot: orderData.delivery_slot, refund_status: orderData.refund_status, items: orderItems.map((i) => ({ id: i.id, batch_id: i.batch_id, qty: i.quantity, unit_price: i.unit_price })) }) : 'None selected'}
Approved Expectation Guide: ${approvedGuide ? JSON.stringify({ version: guideVersion, batch_code: guideCode, shelf_life_days: shelfDays, storage: storageAdvice, content: approvedGuide.content_json, comparison: approvedGuide.comparison_summary }) : 'None selected'}
FAQs: ${JSON.stringify(faqsRes.data ?? [])}

Return strict JSON:
{
  "reply": "plain, kind answer strictly from guide/policies/order. If not found say: I can't find that in the guide or our policies, so I won't guess. Would you like me to pass this to our team?",
  "intent": "shelf_life" | "storage" | "appearance" | "delivery" | "cancel" | "refund_spoiled" | "refund_wrong" | "refund_missing" | "cert_health" | "safety_dispute" | "off_topic" | "other",
  "source_line": "From: Expectation Guide v... or From: Refund and Returns Policy v0.2 or From: your order",
  "handoff": { "needed": false, "category": "other", "summary": "" },
  "action": null
}`;

    const mockBuilder = () => {
      if (CERT_HEALTH_PATTERN.test(masked.text)) {
        return {
          reply: "I can't confirm certification. The guide describes appearance and storage only. Please see the farm's listed verification, or I can connect you with our team.",
          intent: 'cert_health',
          source_line: 'From: Real Roots Policy P3',
          handoff: { needed: false, category: 'other', summary: '' },
          action: null,
        };
      }
      if (lower.includes('fresh') || lower.includes('shelf') || lower.includes('last') || lower.includes('long')) {
        return {
          reply: `The approved guide for ${guideCode} says about ${shelfDays} days when stored as advised (${storageAdvice}). That is typical and depends on storage.`,
          intent: 'shelf_life',
          source_line: `From: Expectation Guide v${guideVersion} for ${guideCode}`,
          handoff: { needed: false, category: 'shelf_life', summary: '' },
          action: null,
        };
      }
      if (lower.includes('store') || lower.includes('storage') || lower.includes('fridge')) {
        return {
          reply: `The approved guide recommends: ${storageAdvice} Typical freshness is about ${shelfDays} days and depends on storage.`,
          intent: 'storage',
          source_line: `From: Expectation Guide v${guideVersion} for ${guideCode}`,
          handoff: { needed: false, category: 'shelf_life', summary: '' },
          action: null,
        };
      }
      if (lower.includes('look') || lower.includes('different') || lower.includes('shape') || lower.includes('size') || lower.includes('soil') || lower.includes('ugly')) {
        return {
          reply: 'Uneven size, shape, and minor surface variation are described as normal in this batch\'s guide, so they are not a refund reason on their own. If an item arrived spoiled, wilted, or rotten, I can start a request. I will need a photo taken at delivery.',
          intent: 'appearance',
          source_line: `From: Expectation Guide v${guideVersion} for ${guideCode} & Refund Policy RR-07`,
          handoff: { needed: false, category: 'appearance', summary: '' },
          action: null,
        };
      }
      if (lower.includes('cancel')) {
        return {
          reply: 'Let me check if your order can still be cancelled before packing.',
          intent: 'cancel',
          source_line: 'From: Refund and Returns Policy v0.2 (RR-09)',
          handoff: { needed: false, category: 'other', summary: '' },
          action: null,
        };
      }
      if (lower.includes('where') || lower.includes('status') || lower.includes('delivery') || lower.includes('late')) {
        return {
          reply: orderData
            ? `Your order ${orderData.id} is currently "${orderData.status}" for delivery on ${orderData.delivery_date ?? 'scheduled date'} (${orderData.delivery_slot ?? 'slot pending'}).`
            : 'Please select an order above so I can check its status and delivery slot.',
          intent: 'delivery',
          source_line: 'From: your order',
          handoff: { needed: false, category: 'delivery', summary: '' },
          action: null,
        };
      }
      if (lower.includes('spoil') || lower.includes('rotten') || lower.includes('wilt') || lower.includes('slimy') || lower.includes('problem') || lower.includes('refund')) {
        return {
          reply: 'I can help record a refund request if your items arrived spoiled, wilted, or wrong.',
          intent: 'refund_spoiled',
          source_line: 'From: Refund and Returns Policy v0.2',
          handoff: { needed: false, category: 'refund', summary: '' },
          action: null,
        };
      }
      if (lower.includes('missing')) {
        return {
          reply: "I've passed this missing-item issue to our team.",
          intent: 'refund_missing',
          source_line: 'From: Refund and Returns Policy v0.2 (RR-04)',
          handoff: { needed: true, category: 'refund', summary: masked.text },
          action: null,
        };
      }
      return {
        reply: "I can help with orders, delivery, shelf life, storage, refunds and batch guides. Is there one of those I can help with?",
        intent: 'off_topic',
        source_line: 'From: Real Roots Support Policy P2',
        handoff: { needed: false, category: 'other', summary: '' },
        action: null,
      };
    };

    const modelRes = await callModel<{
      reply: string;
      intent: string;
      source_line: string;
      handoff?: { needed: boolean; category?: string; summary?: string };
      action?: unknown;
    }>({
      system: systemPrompt,
      user: `Message: ${masked.text}\nPhoto attached: ${photoPath ? `yes (${photoRating})` : 'no'}`,
      json: true,
      mockBuilder,
    });

    let finalReply = modelRes.data.reply;
    let finalSource = modelRes.data.source_line || 'From: Refund and Returns Policy v0.2';
    let finalAction: { type: 'offer_cancel'; order_id: string } | null = null;
    let handoffResult: { needed: boolean; ticket_id?: string; category?: string; summary?: string } = {
      needed: false,
    };

    const intent = modelRes.data.intent;

    // 5. Deterministic server-side rule enforcement (never trust the model alone)
    if (CERT_HEALTH_PATTERN.test(masked.text) || intent === 'cert_health') {
      finalReply =
        "I can't confirm certification. The guide describes appearance and storage only. Please see the farm's listed verification, or I can connect you with our team.";
      finalSource = 'From: Real Roots Support Policy P3';
    } else if (SAFETY_DISPUTE_PATTERN.test(masked.text) || intent === 'safety_dispute' || intent === 'refund_missing' || modelRes.data.handoff?.needed) {
      const cat = intent === 'refund_missing' ? 'refund' : (modelRes.data.handoff?.category || 'other');
      const { data: ticket } = await serviceClient
        .from('support_tickets')
        .insert({
          conversation_id: conversationId,
          order_id: orderId,
          category: ['appearance', 'delivery', 'shelf_life', 'refund', 'other'].includes(cat) ? cat : 'other',
          reason: modelRes.data.handoff?.summary || 'Human review requested',
          case_summary: masked.text.slice(0, 240),
          status: 'open',
        })
        .select('id')
        .single();
      await serviceClient.from('support_conversations').update({ status: 'handed_off' }).eq('id', conversationId);
      finalReply = "I've passed this to our team. A person will decide within 2 to 24 hours.";
      finalSource = 'From: Real Roots Support Policy P11';
      handoffResult = {
        needed: true,
        ticket_id: ticket?.id,
        category: cat,
        summary: masked.text.slice(0, 160),
      };
    } else if (intent === 'off_topic') {
      finalReply =
        'I can help with orders, delivery, shelf life, storage, refunds and batch guides. Is there one of those I can help with?';
      finalSource = 'From: Real Roots Support Policy P2';
    } else if (intent === 'cancel') {
      if (orderData && (orderData.status === 'placed' || orderData.status === 'confirmed')) {
        finalReply = `Order ${orderData.id} has not been packed yet. You can cancel it below for an automatic full refund.`;
        finalAction = { type: 'offer_cancel', order_id: String(orderData.id) };
      } else if (orderData) {
        finalReply = 'Once an order is packed or on the way, it cannot be cancelled (RR-09).';
      } else {
        finalReply = 'Please select the order above so I can check if it can be cancelled before packing.';
      }
      finalSource = 'From: Refund and Returns Policy v0.2 (RR-09)';
    } else if (intent === 'appearance') {
      finalReply = `Uneven size and shape are described as normal in this batch's guide, so they are not a refund reason on their own (RR-07). If it arrived spoiled, wilted or rotten, I can start a request. I will need a photo taken at delivery.`;
      finalSource = `From: Expectation Guide v${guideVersion} for ${guideCode}`;
    } else if (intent === 'refund_spoiled' || intent === 'refund_wrong' || photoPath) {
      if (!orderData) {
        finalReply = 'Please select the order you are asking about so I can record your request.';
        finalSource = 'From: Refund and Returns Policy v0.2';
      } else if (orderData.status !== 'delivered') {
        finalReply = 'Refund requests for spoiled or wrong items can be recorded once an order is marked delivered.';
        finalSource = 'From: Refund and Returns Policy v0.2';
      } else if (!photoPath) {
        finalReply =
          'A delivery photo taken at delivery is required before starting a refund request (RR-02). Please attach a photo using the paperclip button.';
        finalSource = 'From: Refund and Returns Policy v0.2 (RR-02)';
      } else if (photoRating === 'unclear' || photoRating === 'irrelevant') {
        const alreadyAsked = (historyRes.data ?? []).some(
          (m: { sender_type: string; message_text_redacted: string }) =>
            m.sender_type === 'system' && m.message_text_redacted === '[clarity_requested]'
        );
        if (!alreadyAsked) {
          await serviceClient.from('support_messages').insert({
            conversation_id: conversationId,
            sender_type: 'system',
            message_text_redacted: '[clarity_requested]',
          });
          finalReply = 'The photo looks unclear. Could you please send one clearer photo taken at delivery?';
          finalSource = 'From: Refund and Returns Policy v0.2 (RR-03)';
        } else {
          const { data: ticket } = await serviceClient
            .from('support_tickets')
            .insert({
              conversation_id: conversationId,
              order_id: orderId,
              category: 'refund',
              reason: 'Unclear delivery photo after clarification',
              case_summary: masked.text.slice(0, 240),
              delivery_photo_ref: photoPath,
              status: 'open',
            })
            .select('id')
            .single();
          await serviceClient.from('support_conversations').update({ status: 'handed_off' }).eq('id', conversationId);
          finalReply = "I've passed this to our team. A person will review your photo and decide within 2 to 24 hours.";
          finalSource = 'From: Refund and Returns Policy v0.2 (RR-03)';
          handoffResult = { needed: true, ticket_id: ticket?.id, category: 'refund', summary: 'Photo sent for human review.' };
        }
      } else {
        // Photo is clear and order is delivered -> record refund request
        const targetItem = orderItems[0];
        if (!targetItem) {
          finalReply = 'Please tell me which item and quantity are affected so I can record your request.';
        } else {
          const { data: existingOpen } = await serviceClient
            .from('support_tickets')
            .select('id')
            .eq('order_item_id', targetItem.id)
            .eq('category', 'refund')
            .neq('status', 'resolved');

          if (existingOpen && existingOpen.length > 0) {
            const { data: ticket } = await serviceClient
              .from('support_tickets')
              .insert({
                conversation_id: conversationId,
                order_id: orderId,
                category: 'refund',
                reason: 'Repeat claim on item (RR-13)',
                case_summary: masked.text.slice(0, 240),
                delivery_photo_ref: photoPath,
                status: 'open',
              })
              .select('id')
              .single();
            await serviceClient.from('support_conversations').update({ status: 'handed_off' }).eq('id', conversationId);
            finalReply = "I've passed this to our team. A person will decide within 2 to 24 hours.";
            handoffResult = { needed: true, ticket_id: ticket?.id, category: 'refund', summary: 'Second claim on item sent for human review.' };
          } else {
            const orderedQty = Number(targetItem.quantity ?? 1);
            const unitPrice = Number(targetItem.unit_price ?? 0);
            const orderTotal = Number(orderData.total_amount ?? 0);
            const refundAmt = Math.min(unitPrice * orderedQty, orderTotal);

            const { data: ticket } = await serviceClient
              .from('support_tickets')
              .insert({
                conversation_id: conversationId,
                order_id: orderId,
                order_item_id: targetItem.id,
                category: 'refund',
                reason: 'Delivery problem reported via Support Assistant',
                issue_type: intent === 'refund_wrong' ? 'wrong_item' : 'spoiled',
                affected_quantity: orderedQty,
                delivery_photo_ref: photoPath,
                case_summary: `${masked.text.slice(0, 180)} (Requested ${refundAmt})`,
                status: 'open',
              })
              .select('id')
              .single();

            await serviceClient
              .from('orders')
              .update({
                refund_status: 'requested',
                refund_amount: refundAmt,
                refund_reason: 'Delivery problem reported via Support Assistant',
              })
              .eq('id', orderId);

            finalReply = 'Your request is recorded. Our team will decide within 2 to 24 hours.';
            finalSource = 'From: Refund and Returns Policy v0.2 (RR-02, RR-12)';
            handoffResult = {
              needed: true,
              ticket_id: ticket?.id,
              category: 'refund',
              summary: `Recorded request for ${orderedQty} unit(s) with delivery photo.`,
            };
          }
        }
      }
    }

    const latencyMs = Date.now() - startedAt;

    await serviceClient.from('support_messages').insert({
      conversation_id: conversationId,
      sender_type: 'assistant',
      message_text_redacted: finalReply,
      model_used: modelRes.model,
      source_line: finalSource,
      response_latency_ms: latencyMs,
    });

    await serviceClient.from('ai_runs').insert({
      workflow_name: 'support_chat',
      entity_type: 'conversation',
      entity_id: conversationId,
      model: modelRes.model,
      status: 'succeeded',
      latency_ms: latencyMs,
    });

    return jsonResponse({
      conversation_id: conversationId,
      reply: finalReply,
      source_line: finalSource,
      handoff: handoffResult,
      action: finalAction,
      messages_masked: {
        shopper_text: masked.text,
        pii_detected: masked.types.length > 0,
        pii_types: masked.types,
      },
    });
  } catch (err) {
    return jsonResponse({ error: 'support_chat_failed', detail: String(err) }, 500);
  }
});

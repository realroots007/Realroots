import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Paperclip,
  Plus,
  Send,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PREVIEW_PRODUCTS } from '../data/previewFixtures';
import {
  ChatEdgeResponse,
  getCachedSupportMessages,
  saveCachedSupportMessages,
} from '../lib/aiFallback';
import { isMissingRelationOrFunctionError } from '../lib/formatters';
import { getSupabaseClient } from '../lib/supabase';
import { fetchBatchesWithRelations, selectLatestPublishedGuide } from '../lib/supabaseQueries';
import {
  BatchWithDetails,
  Order,
  Product,
  SupportConversation,
  SupportMessage,
} from '../types/database';
import {
  BatchPhotoView,
  ConsentGate,
  ErrorBanner,
  GuideCard,
  PageSkeleton,
  RoleGate,
} from '../components/SharedUI';

const QUICK_REPLIES = [
  'How long will it stay fresh?',
  'How should I store it?',
  'Why does it look different from the store?',
  'Where is my order?',
  'I have a problem with my delivery',
];


const SESSION_STORAGE_PREFIX = 'rr_support_session_';
const PHONE_STORAGE_PREFIX = 'rr_support_phone_';

function isMaskedPhoneValue(value: string): boolean {
  const v = value.trim();
  if (!v) return false;
  if (/[*•]/.test(v)) return true;
  if (/x{2,}/i.test(v)) return true;
  if (/\[phone\s*hidden\]|redacted|hidden/i.test(v)) return true;
  return false;
}

function formatUnmaskedPhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || isMaskedPhoneValue(trimmed)) return '';
  if (/^91[6-9]\d{9}$/.test(trimmed)) {
    return `+91 ${trimmed.slice(2)}`;
  }
  return trimmed;
}

function getStoredSupportPhone(profileId: string): string {
  try {
    const val = window.localStorage.getItem(`${PHONE_STORAGE_PREFIX}${profileId}`);
    return val ? formatUnmaskedPhone(val) : '';
  } catch {
    return '';
  }
}

function setStoredSupportPhone(profileId: string, phone: string): void {
  try {
    const cleaned = phone.trim();
    if (cleaned) {
      window.localStorage.setItem(`${PHONE_STORAGE_PREFIX}${profileId}`, cleaned);
    } else {
      window.localStorage.removeItem(`${PHONE_STORAGE_PREFIX}${profileId}`);
    }
  } catch {
    // Ignore storage errors
  }
}

function resolveAccountPhone(
  profile: {
    phone?: string | null;
    phone_number?: string | null;
    mobile?: string | null;
    phone_redacted?: string | null;
  } | null,
  user: {
    phone?: string | null;
    user_metadata?: Record<string, unknown>;
  } | null | undefined
): string {
  const meta = user?.user_metadata ?? {};
  const candidates: Array<unknown> = [
    profile?.phone,
    profile?.phone_number,
    profile?.mobile,
    meta.phone,
    meta.phone_number,
    meta.mobile,
    meta.contact_phone,
    user?.phone,
    profile?.phone_redacted,
  ];

  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const formatted = formatUnmaskedPhone(raw);
    if (formatted) return formatted;
  }
  return '';
}

function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rr_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function getOrCreateStoredSessionId(profileId: string): string {
  try {
    const existing = window.localStorage.getItem(`${SESSION_STORAGE_PREFIX}${profileId}`);
    if (existing && existing.trim()) return existing.trim();
    const created = generateSessionId();
    window.localStorage.setItem(`${SESSION_STORAGE_PREFIX}${profileId}`, created);
    return created;
  } catch {
    return generateSessionId();
  }
}

function setStoredSessionId(profileId: string, nextSessionId: string): void {
  try {
    window.localStorage.setItem(`${SESSION_STORAGE_PREFIX}${profileId}`, nextSessionId);
  } catch {
    // Ignore storage errors
  }
}

export function SupportPage() {
  return (
    <RoleGate allowed={['shopper']}>
      <ConsentGate>
        <SupportAssistantView />
      </ConsentGate>
    </RoleGate>
  );
}

function SupportAssistantView() {
  const { profile, session } = useAuth();
  const [searchParams] = useSearchParams();

  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [batches, setBatches] = useState<BatchWithDetails[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string>(searchParams.get('order') ?? '');
  const [selectedProductName, setSelectedProductName] = useState<string>(
    searchParams.get('product') ?? ''
  );
  const [selectedBatchId, setSelectedBatchId] = useState<string>(searchParams.get('batch') ?? '');
  const [reviewExpanded, setReviewExpanded] = useState<boolean>(true);

  const [conversation, setConversation] = useState<SupportConversation | null>(null);
  const [sessionId, setSessionId] = useState<string>(() =>
    profile ? getOrCreateStoredSessionId(profile.id) : generateSessionId()
  );
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [pendingAction, setPendingAction] = useState<ChatEdgeResponse['action']>(null);
  const [handoffInfo, setHandoffInfo] = useState<ChatEdgeResponse['handoff']>(null);

  const [input, setInput] = useState('');
  const [photoPath, setPhotoPath] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [showRating, setShowRating] = useState(false);
  const [rating, setRating] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [ratingSaved, setRatingSaved] = useState(false);

  const accountPhone = resolveAccountPhone(profile, session?.user);
  const [phoneInput, setPhoneInput] = useState<string>(() => {
    if (accountPhone) return accountPhone;
    return profile ? getStoredSupportPhone(profile.id) : '';
  });

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const sessionIdRef = useRef<string>(sessionId);
  const sendingRef = useRef<boolean>(false);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    if (accountPhone) {
      setPhoneInput(accountPhone);
      if (profile) setStoredSupportPhone(profile.id, accountPhone);
    } else if (profile) {
      const stored = getStoredSupportPhone(profile.id);
      if (stored) setPhoneInput(stored);
    }
  }, [accountPhone, profile]);

  const loadInitialContext = useCallback(async () => {
    if (!profile) return;
    const sb = getSupabaseClient();
    if (!sb) return;
    setLoading(true);
    setError(null);
    try {
      const [ordersRes, productsRes, batchesRes, convRes] = await Promise.all([
        sb
          .from('orders')
          .select('*')
          .eq('shopper_profile_id', profile.id)
          .order('created_at', { ascending: false }),
        sb.from('products').select('*').eq('active', true).order('name'),
        fetchBatchesWithRelations(sb, {
          statuses: ['active', 'sold_out', 'published'],
          orderBy: 'harvest_date',
          include: ['product', 'farm', 'photos', 'guides'],
        }),
        sb
          .from('support_conversations')
          .select('*')
          .eq('shopper_profile_id', profile.id)
          .in('status', ['open', 'handed_off'])
          .order('started_at', { ascending: false })
          .limit(1),
      ]);

      if (ordersRes.error) throw ordersRes.error;
      if (productsRes.error && !isMissingRelationOrFunctionError(productsRes.error)) {
        throw productsRes.error;
      }
      if (batchesRes.error) throw batchesRes.error;

      const myOrders = (ordersRes.data ?? []) as Order[];
      setOrders(myOrders);

      const loadedProds = (productsRes.data ?? []) as Product[];
      setProducts(loadedProds.length > 0 ? loadedProds : PREVIEW_PRODUCTS);

      const activeBatches = ((batchesRes.data ?? []) as BatchWithDetails[])
        .map((b) => {
          const approvedGuide = selectLatestPublishedGuide(b.guides);
          return { ...b, approved_guide: approvedGuide ?? undefined };
        })
        .filter((b) => Boolean(b.approved_guide));
      setBatches(activeBatches);

      const openConv = (convRes.data?.[0] as SupportConversation | undefined) ?? null;
      setConversation(openConv);

      const initialBatchId = searchParams.get('batch') || openConv?.batch_id || '';
      if (initialBatchId && !searchParams.get('product')) {
        const matchedBatch = activeBatches.find((b) => b.id === initialBatchId);
        if (matchedBatch?.product?.name) {
          setSelectedProductName(matchedBatch.product.name);
        }
      }

      if (openConv) {
        if (openConv.order_id && !searchParams.get('order')) {
          setSelectedOrderId(openConv.order_id);
        }
        if (openConv.batch_id && !searchParams.get('batch')) {
          setSelectedBatchId(openConv.batch_id);
        }
        const activeSid = openConv.id;
        sessionIdRef.current = activeSid;
        setSessionId(activeSid);
        setStoredSessionId(profile.id, activeSid);

        const { data: msgRows } = await sb
          .from('support_messages')
          .select('*')
          .eq('conversation_id', openConv.id)
          .order('created_at', { ascending: true });
        const dbMsgs = (msgRows ?? []) as SupportMessage[];
        const cachedMsgs = getCachedSupportMessages(activeSid);
        setMessages(dbMsgs.length >= cachedMsgs.length ? dbMsgs : cachedMsgs);
        if (openConv.status === 'handed_off') {
          setHandoffInfo({ needed: true, category: 'support', summary: 'Conversation handed off to our team.' });
        }
      } else {
        const activeSid = getOrCreateStoredSessionId(profile.id);
        sessionIdRef.current = activeSid;
        setSessionId(activeSid);
        const cachedMsgs = getCachedSupportMessages(activeSid);
        if (cachedMsgs.length > 0) {
          setMessages(cachedMsgs);
        }
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [profile, searchParams]);

  useEffect(() => {
    loadInitialContext();
  }, [loadInitialContext]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handlePhotoUpload = async (file: File) => {
    if (!profile) {
      setError('Please sign in before attaching a photo.');
      return;
    }
    const sb = getSupabaseClient();
    if (!sb) {
      setError('Supabase is not connected.');
      return;
    }
    if (file.type && !file.type.startsWith('image/')) {
      setError('Please choose an image file (JPG, PNG, or WebP).');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Please choose a photo smaller than 10 MB.');
      return;
    }

    setUploadingPhoto(true);
    setError(null);
    try {
      const orderFolder = (selectedOrderId || 'general').replace(/[^a-zA-Z0-9_-]/g, '_');
      const rawExt = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() : '';
      const extFromMime = file.type.split('/')[1]?.toLowerCase().replace(/[^a-z0-9]/g, '');
      const ext = (rawExt && /^[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : extFromMime) || 'jpg';
      const path = `${profile.id}/${orderFolder}/${Date.now()}.${ext}`;
      const { error: upErr } = await sb.storage
        .from('delivery-photos')
        .upload(path, file, {
          upsert: true,
          contentType: file.type || 'image/jpeg',
        });
      if (upErr) throw upErr;
      setPhotoPath(path);
    } catch (err) {
      setError(err);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || sendingRef.current || sending || !profile) return;

    sendingRef.current = true;
    const activeSessionId =
      sessionIdRef.current || conversation?.id || getOrCreateStoredSessionId(profile.id);
    if (sessionIdRef.current !== activeSessionId) {
      sessionIdRef.current = activeSessionId;
      setSessionId(activeSessionId);
    }
    setStoredSessionId(profile.id, activeSessionId);

    const nowIso = new Date().toISOString();
    const shopperMsg: SupportMessage = {
      id: `local_s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      conversation_id: activeSessionId,
      sender_type: 'shopper',
      message_text_redacted: trimmed,
      pii_detected: false,
      pii_types: null,
      model_used: null,
      source_line: null,
      created_at: nowIso,
      response_latency_ms: null,
    };

    setMessages((prev) => {
      const next = [...prev, shopperMsg];
      saveCachedSupportMessages(activeSessionId, next);
      return next;
    });
    setInput('');
    setError(null);
    setSending(true);

    try {
      const customerName =
        profile.full_name?.trim() ||
        (typeof session?.user?.user_metadata?.full_name === 'string'
          ? session.user.user_metadata.full_name.trim()
          : '');
      const customerEmail = session?.user?.email?.trim() || '';
      const phoneNumber = phoneInput.trim() || accountPhone;

      const res = await fetch('/api/support-chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          source: 'google-ai-studio',
          sessionId: activeSessionId,
          customerName,
          customerEmail,
          phoneNumber,
          orderId: selectedOrderId || '',
          productName: selectedProductName || selectedBatch?.product?.name || '',
          batchId: selectedBatchId || '',
          userMessage: trimmed,
          timestamp: nowIso,
        }),
      });

      const resJson = (await res.json().catch(() => null)) as {
        ok?: boolean;
        reply?: unknown;
        sessionId?: unknown;
        message?: unknown;
      } | null;

      if (!res.ok || !resJson?.ok) {
        const errMsg =
          typeof resJson?.message === 'string' && resJson.message.trim()
            ? resJson.message.trim()
            : 'Support assistant could not reply right now. Please try again.';
        setError(errMsg);
        return;
      }

      const replyText = typeof resJson.reply === 'string' ? resJson.reply.trim() : '';
      if (!replyText) {
        setError('The support workflow responded without a message.');
        return;
      }

      const returnedSessionId =
        typeof resJson.sessionId === 'string' && resJson.sessionId.trim()
          ? resJson.sessionId.trim()
          : activeSessionId;

      sessionIdRef.current = returnedSessionId;
      setSessionId(returnedSessionId);
      setStoredSessionId(profile.id, returnedSessionId);
      setPhotoPath(null);

      const assistantMsg: SupportMessage = {
        id: `local_a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        conversation_id: returnedSessionId,
        sender_type: 'assistant',
        message_text_redacted: replyText,
        pii_detected: false,
        pii_types: null,
        model_used: null,
        source_line: null,
        created_at: new Date().toISOString(),
        response_latency_ms: null,
      };

      setMessages((prev) => {
        const next = [...prev, assistantMsg];
        saveCachedSupportMessages(returnedSessionId, next);
        return next;
      });
    } catch {
      setError('Could not reach the support chat service right now. Please try again.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const handleOfferCancel = async (orderId: string) => {
    const sb = getSupabaseClient();
    if (!sb) return;
    setError(null);
    const { error: rpcErr } = await sb.rpc('cancel_order', { p_order_id: orderId });
    if (rpcErr) {
      setError(rpcErr);
      return;
    }
    setPendingAction(null);
    setMessages((prev) => {
      const next: SupportMessage[] = [
        ...prev,
        {
          id: `sys_${Date.now()}`,
          conversation_id: conversation?.id ?? '',
          sender_type: 'system',
          message_text_redacted: `Order ${orderId} was cancelled before packing. Full refund approved automatically.`,
          pii_detected: false,
          pii_types: null,
          model_used: null,
          source_line: 'From: your order',
          created_at: new Date().toISOString(),
          response_latency_ms: null,
        },
      ];
      if (conversation?.id) {
        saveCachedSupportMessages(conversation.id, next);
      }
      return next;
    });
  };

  const handleSubmitRating = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!conversation) return;
    const sb = getSupabaseClient();
    if (!sb) return;
    const { error: upErr } = await sb
      .from('support_conversations')
      .update({
        shopper_rating: rating,
        rating_comment: ratingComment.trim() || null,
        status: 'resolved',
        ended_at: new Date().toISOString(),
      })
      .eq('id', conversation.id);

    if (upErr) {
      setError(upErr);
      return;
    }

    sb.rpc('log_event', {
      p_name: 'support_rating',
      p_entity_type: 'conversation',
      p_entity_id: conversation.id,
      p_metadata: { rating },
    });

    setRatingSaved(true);
  };

  const startNewConversation = () => {
    const nextSessionId = generateSessionId();
    sessionIdRef.current = nextSessionId;
    setSessionId(nextSessionId);
    if (profile) {
      setStoredSessionId(profile.id, nextSessionId);
    }
    setConversation(null);
    setMessages([]);
    setPendingAction(null);
    setHandoffInfo(null);
    setShowRating(false);
    setRatingSaved(false);
    setError(null);
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-8">
        <PageSkeleton />
      </div>
    );
  }

  const shopperName =
    profile?.full_name?.trim() ||
    (typeof session?.user?.user_metadata?.full_name === 'string'
      ? session.user.user_metadata.full_name.trim()
      : '') ||
    'Not listed';
  const shopperEmail = session?.user?.email?.trim() || 'Not listed';
  const shopperPhone = phoneInput;

  const selectedBatch = batches.find((b) => b.id === selectedBatchId) ?? null;
  const selectedBatchPhotos = [...(selectedBatch?.photos ?? [])].sort(
    (a, b) => Number(b.is_primary) - Number(a.is_primary)
  );
  const selectedBatchGuide =
    selectedBatch?.approved_guide ??
    selectLatestPublishedGuide(selectedBatch?.guides) ??
    null;

  const productOptions = Array.from(
    new Set([
      ...products.map((p) => p.name).filter(Boolean),
      ...batches.map((b) => b.product?.name).filter((n): n is string => Boolean(n)),
    ])
  ).sort((a, b) => a.localeCompare(b));

  const filteredBatches = selectedProductName
    ? batches.filter(
        (b) => (b.product?.name ?? '').toLowerCase() === selectedProductName.toLowerCase()
      )
    : batches;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="font-serif-brand text-2xl sm:text-3xl font-bold text-[#1e341d]">
            Support assistant
          </h1>
          <span className="text-xs font-medium text-[#1e341d]/80">
            Available 24/7
          </span>
        </div>

        <div className="flex items-center gap-2">
          {conversation && !ratingSaved && (
            <button
              type="button"
              onClick={() => setShowRating((v) => !v)}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#f7e7d0] border border-[#a89074] text-xs font-semibold text-[#1e341d] whitespace-nowrap shrink-0 cursor-pointer"
            >
              End &amp; rate chat
            </button>
          )}
          {(conversation || messages.length > 0) && (
            <button
              type="button"
              onClick={startNewConversation}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-xs font-semibold text-[#1e341d] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New chat</span>
            </button>
          )}
        </div>
      </div>

      {/* Shopper account details & optional context */}
      <section
        aria-label="Shopper details and optional order or batch context"
        className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif-brand text-lg font-bold text-[#1e341d]">
            Your details
          </h2>
          <span className="text-xs text-[#3d1a06]/75">
            From your account
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="support-shopper-name" className="block text-xs font-semibold text-[#1e341d] mb-1">
              Shopper name
            </label>
            <input
              id="support-shopper-name"
              type="text"
              readOnly
              aria-readonly="true"
              value={shopperName}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#efe1cc] border border-[#a89074]/40 text-sm text-[#3d1a06] cursor-default focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="support-shopper-email" className="block text-xs font-semibold text-[#1e341d] mb-1">
              Email
            </label>
            <input
              id="support-shopper-email"
              type="email"
              readOnly
              aria-readonly="true"
              value={shopperEmail}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#efe1cc] border border-[#a89074]/40 text-sm text-[#3d1a06] cursor-default focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="support-shopper-phone" className="block text-xs font-semibold text-[#1e341d] mb-1">
              Phone number
            </label>
            <input
              id="support-shopper-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={shopperPhone}
              placeholder="Enter phone number"
              onChange={(e) => {
                const next = e.target.value;
                setPhoneInput(next);
                if (profile) {
                  setStoredSupportPhone(profile.id, next);
                }
              }}
              onBlur={() => {
                const cleaned = phoneInput.trim();
                if (!cleaned || cleaned === accountPhone) return;
                const sb = getSupabaseClient();
                if (sb && session?.user) {
                  void sb.auth.updateUser({ data: { phone: cleaned } }).catch(() => {});
                }
              }}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074]/50 text-sm text-[#3d1a06] tabular-nums"
            />
          </div>
        </div>

        <div className="pt-3 border-t border-[#a89074]/30 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="ctx-order" className="block text-xs font-semibold text-[#1e341d] mb-1">
              Order ID (optional)
            </label>
            <select
              id="ctx-order"
              value={selectedOrderId}
              onChange={(e) => setSelectedOrderId(e.target.value)}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074]/50 text-sm text-[#3d1a06]"
            >
              <option value="">None (optional)</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.id} ({o.status})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ctx-product" className="block text-xs font-semibold text-[#1e341d] mb-1">
              Product Name (optional)
            </label>
            <select
              id="ctx-product"
              value={selectedProductName}
              onChange={(e) => {
                const nextName = e.target.value;
                setSelectedProductName(nextName);
                if (
                  nextName &&
                  selectedBatch &&
                  (selectedBatch.product?.name ?? '').toLowerCase() !== nextName.toLowerCase()
                ) {
                  setSelectedBatchId('');
                }
              }}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074]/50 text-sm text-[#3d1a06]"
            >
              <option value="">None (optional)</option>
              {productOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ctx-batch" className="block text-xs font-semibold text-[#1e341d] mb-1">
              Batch (optional)
            </label>
            <select
              id="ctx-batch"
              value={selectedBatchId}
              onChange={(e) => {
                const nextBatchId = e.target.value;
                setSelectedBatchId(nextBatchId);
                setReviewExpanded(true);
                const chosen = batches.find((b) => b.id === nextBatchId);
                if (chosen?.product?.name) {
                  setSelectedProductName(chosen.product.name);
                }
              }}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074]/50 text-sm text-[#3d1a06]"
            >
              <option value="">None (optional)</option>
              {filteredBatches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.product?.name} · {b.batch_code} · {b.id}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Batch Expectation Guide & Farmer Photos for shopper review before asking a question */}
      {selectedBatch && (
        <section
          aria-label="Selected batch photos and Expectation Guide"
          className="rounded-2xl bg-[#fcf6ec] border border-[#a89074]/50 p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">
                Review before you ask: {selectedBatch.product?.name ?? 'Produce'}
              </h2>
              <p className="text-xs text-[#3d1a06]/80">
                <span className="font-mono">{selectedBatch.batch_code}</span>
                {selectedBatch.farm?.name ? ` · ${selectedBatch.farm.name}` : ''}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setReviewExpanded((prev) => !prev)}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#f7e7d0] border border-[#a89074]/60 text-xs font-semibold text-[#1e341d] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {reviewExpanded ? (
                <>
                  <ChevronUp className="w-4 h-4" />
                  <span>Hide review</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-4 h-4" />
                  <span>Show review</span>
                </>
              )}
            </button>
          </div>

          {reviewExpanded && (
            <div className="space-y-5 pt-1">
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-[#1e341d]">
                  Farmer-uploaded batch photos
                </h3>
                {selectedBatchPhotos.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {selectedBatchPhotos.map((photo) => (
                      <div key={photo.id} className="space-y-1.5">
                        <BatchPhotoView
                          photo={photo}
                          produceName={selectedBatch.product?.name ?? 'Produce'}
                          category={selectedBatch.product?.category}
                          illustrative={selectedBatch.illustrative_data}
                          className="h-44"
                        />
                        {photo.caption && (
                          <p className="text-xs text-[#3d1a06]/80">{photo.caption}</p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-1.5 max-w-xs">
                    <BatchPhotoView
                      photo={null}
                      produceName={selectedBatch.product?.name ?? 'Produce'}
                      category={selectedBatch.product?.category}
                      illustrative={selectedBatch.illustrative_data}
                      className="h-44"
                    />
                    <p className="text-xs text-[#3d1a06]/80">
                      No farmer photos uploaded for this batch yet.
                    </p>
                  </div>
                )}
              </div>

              {selectedBatchGuide ? (
                <GuideCard
                  guide={selectedBatchGuide}
                  produceName={selectedBatch.product?.name ?? 'Produce'}
                  harvestDate={selectedBatch.harvest_date}
                  farm={selectedBatch.farm}
                />
              ) : (
                <p className="text-sm text-[#3d1a06]/80">
                  No approved Expectation Guide is available for this batch yet.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* Privacy Banner */}
      <div className="rounded-xl bg-[#e3ecd9]/70 border border-[#a89074]/40 px-3.5 py-2 text-xs text-[#1e341d] flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 shrink-0" />
        <span>
          Please do not share phone numbers or addresses. We hide them before the assistant reads your message.
        </span>
      </div>

      {Boolean(error) && <ErrorBanner error={error} />}

      {/* Chat Messages */}
      <div className="rounded-2xl bg-[#f7e7d0]/70 border border-[#a89074]/40 p-4 sm:p-5 space-y-4 min-h-[320px] max-h-[55vh] overflow-y-auto">
        {messages.length === 0 ? (
          <div className="text-center py-10 space-y-2 text-[#3d1a06]/80">
            <p className="font-serif-brand text-lg font-bold text-[#1e341d]">
              Ask about freshness, storage, delivery, or an order.
            </p>
            <p className="text-sm">
              Replies come from the approved Expectation Guide, our policies, and your order status.
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${
                m.sender_type === 'shopper'
                  ? 'items-end'
                  : m.sender_type === 'system'
                  ? 'items-center'
                  : 'items-start'
              }`}
            >
              <div
                className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 text-sm sm:text-base space-y-1.5 ${
                  m.sender_type === 'shopper'
                    ? 'bg-[#1e341d] text-[#f7e7d0]'
                    : m.sender_type === 'system'
                    ? 'bg-[#dbe9ee] text-[#1e341d] text-xs'
                    : 'bg-[#fcf6ec] border border-[#a89074]/50 text-[#3d1a06]'
                }`}
              >
                <p className="whitespace-pre-wrap">{m.message_text_redacted}</p>
                {m.pii_detected && (
                  <p className="text-[11px] opacity-80">
                    Sensitive details hidden ({m.pii_types || 'PII'})
                  </p>
                )}
                {m.source_line && (
                  <p className="text-xs font-medium text-[#1e341d]/85 pt-1 border-t border-[#a89074]/30">
                    {m.source_line}
                  </p>
                )}
              </div>
            </div>
          ))
        )}

        {sending && (
          <div className="flex items-start">
            <div className="rounded-2xl bg-[#fcf6ec] border border-[#a89074]/40 px-4 py-3 text-sm text-[#3d1a06]/80">
              Typing...
            </div>
          </div>
        )}

        {pendingAction?.type === 'offer_cancel' && (
          <div className="rounded-xl bg-[#fcf6ec] border border-[#1e341d]/40 p-4 flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm font-medium text-[#3d1a06]">
              This order has not been packed yet. You can cancel it now for an automatic refund.
            </span>
            <button
              type="button"
              onClick={() => handleOfferCancel(pendingAction.order_id)}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#a8431f] text-[#fcf6ec] text-sm font-semibold cursor-pointer"
            >
              Cancel order {pendingAction.order_id}
            </button>
          </div>
        )}

        {handoffInfo?.needed && (
          <div className="rounded-2xl bg-[#f6dcc8] border border-[#a8431f]/40 p-4 space-y-2 text-sm text-[#3d1a06]">
            <div className="font-bold text-[#1e341d]">I&apos;ve passed this to our team.</div>
            <div className="flex flex-wrap gap-3 text-xs">
              {handoffInfo.ticket_id && (
                <span className="font-mono font-semibold">Ticket: {handoffInfo.ticket_id}</span>
              )}
              {handoffInfo.category && (
                <span className="capitalize">Category: {handoffInfo.category}</span>
              )}
            </div>
            {handoffInfo.summary && <p>{handoffInfo.summary}</p>}
            <p className="text-xs font-medium">A person will decide within 2 to 24 hours.</p>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Rating Card */}
      {showRating && conversation && !ratingSaved && (
        <form
          onSubmit={handleSubmitRating}
          className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-4 space-y-3"
        >
          <div className="font-serif-brand text-lg font-bold text-[#1e341d]">
            Was this helpful?
          </div>
          <div className="flex items-center gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                aria-label={`${n} stars`}
                onClick={() => setRating(n)}
                className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center border cursor-pointer ${
                  n <= rating
                    ? 'bg-[#1e341d] text-[#f7e7d0] border-[#1e341d]'
                    : 'bg-[#fcf6ec] text-[#3d1a06] border-[#a89074]'
                }`}
              >
                <Star className="w-5 h-5 fill-current" />
              </button>
            ))}
          </div>
          <div>
            <label htmlFor="chat-rating-note" className="block text-xs font-medium mb-1">
              Optional comment
            </label>
            <input
              id="chat-rating-note"
              type="text"
              value={ratingComment}
              onChange={(e) => setRatingComment(e.target.value)}
              placeholder="Share feedback..."
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-sm"
            />
          </div>
          <button
            type="submit"
            className="min-h-[44px] px-5 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold cursor-pointer"
          >
            Submit rating
          </button>
        </form>
      )}

      {ratingSaved && (
        <div className="rounded-xl bg-[#e3ecd9] p-3 text-sm text-[#1e341d] font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          <span>Thank you for your feedback.</span>
        </div>
      )}

      {/* Quick Replies */}
      <div className="flex flex-wrap gap-2">
        {QUICK_REPLIES.map((qr) => (
          <button
            key={qr}
            type="button"
            disabled={sending || uploadingPhoto}
            onClick={() => sendMessage(qr)}
            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#f7e7d0] border border-[#a89074]/50 text-xs sm:text-sm font-medium text-[#1e341d] hover:bg-[#e3ecd9] disabled:opacity-50 cursor-pointer"
          >
            {qr}
          </button>
        ))}
      </div>

      {/* Attachment Indicator */}
      {photoPath && (
        <div className="flex items-center justify-between rounded-xl bg-[#e3ecd9] px-3.5 py-2 text-xs text-[#1e341d]">
          <span>Delivery photo attached and ready to send.</span>
          <button
            type="button"
            onClick={() => setPhotoPath(null)}
            aria-label="Remove attachment"
            className="p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Input Row */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage(input);
        }}
        className="flex items-center gap-2"
      >
        <label
          title="Attach delivery photo"
          className="min-h-[44px] min-w-[44px] rounded-xl bg-[#f7e7d0] border border-[#a89074] flex items-center justify-center text-[#1e341d] cursor-pointer shrink-0"
        >
          <Paperclip className="w-5 h-5" />
          <span className="sr-only">Attach delivery photo</span>
          <input
            type="file"
            accept="image/*"
            disabled={uploadingPhoto}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) handlePhotoUpload(f);
            }}
            className="hidden"
          />
        </label>

        <label htmlFor="chat-input" className="sr-only">
          Type your message
        </label>
        <input
          id="chat-input"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={uploadingPhoto ? 'Uploading photo...' : 'Ask about freshness, storage, or your order...'}
          className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-base text-[#3d1a06]"
        />

        <button
          type="submit"
          disabled={sending || uploadingPhoto || !input.trim()}
          aria-label="Send message"
          className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </div>
  );
}

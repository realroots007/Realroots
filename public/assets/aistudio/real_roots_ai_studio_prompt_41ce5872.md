# Real Roots: Google AI Studio build prompt (single prompt, Supabase backend)

**Before you paste (2 minutes, outside AI Studio)**
1. In Supabase, open SQL editor and run `real_roots_supabase_setup.sql` once, top to bottom. It creates every table, rule, security policy, storage bucket and the demo data.
2. Create three users (Authentication, Add user, tick Auto confirm): `shopper@realroots.demo`, `farmer@realroots.demo`, `support@realroots.demo`. Then run the three `link_demo_user` lines at the bottom of that SQL file.
3. Have your Supabase **Project URL** and **anon public key** ready. The app asks for them on first launch if they are not set.
4. Paste everything below the line into AI Studio (Build mode) as one prompt.

---

# PROMPT STARTS HERE

You are building **Real Roots**, a responsive web app (mobile first at 390px, then desktop) where eco-conscious shoppers buy organic produce direct from local farms, and small farms sell without a support team. Build the complete app in one pass: all screens, all flows, and the Supabase Edge Functions. Do not ask me questions; where something is unspecified, take the simplest reasonable choice and list it in the README.

TAGLINE: Connecting local organic farms with consumers through direct commerce, AI-powered support and visual education.
THEME LINE: LOCAL FARMS + REAL FOOD + STRONGER COMMUNITIES
CLOSING LINE: Real Food. A Brighter Future.
BIG IDEA: every batch carries an **Expectation Guide**, written by AI from the farmer's photos and approved by the farmer. "Same veggie. Different expectations." The same approved guide is shown on the product page, shown again at checkout, and is what the support assistant quotes. One approved guide, one source of truth.

## 1. Stack and rules for the code

- React + TypeScript + Vite + Tailwind CSS, `react-router-dom` using **HashRouter** (the app runs in an iframe), `@supabase/supabase-js` v2, `recharts`, `lucide-react`.
- **The backend already exists in Supabase** (section 3). Do not create a mock backend, do not invent tables or columns, and do not add another database. All reads go through supabase-js and Row Level Security does the access control. All sensitive writes go through the RPC functions listed in section 3.
- Config lives in one file, `src/config.ts`. Read the Supabase URL and anon key in this order: `import.meta.env.VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`, then `process.env.SUPABASE_URL` / `SUPABASE_ANON_KEY` if defined, then `localStorage` key `rr_supabase` (JSON `{url, anonKey}`). If none is found, show a one-time **Connect Supabase** screen with two fields and a Save button that stores them in `rr_supabase` (wrap every localStorage call in try/catch). The anon key is public by design. **Never** put a service-role key or any AI key in front-end code.
- **Preview mode:** if Supabase is not connected yet, run the app with a small in-memory fixture (the five sample batches in section 8 plus the carrot guide) under a visible banner "Preview data. Connect Supabase to go live." Preview mode is read-only: no sign-in, no ordering.
- Also in `src/config.ts`: `USE_DEMO_CLOCK = true` and `DEMO_NOW = '2026-10-22T10:00:00+05:30'`, and a helper `getNow()` that returns `DEMO_NOW` when the flag is true, otherwise the real time. **Every** relative date ("Harvested 2 days ago", "Running late") must use `getNow()`, because the sample data was harvested in October 2026. Also export `DEMO_ACCOUNTS` (the three demo emails) and `SOURCE_LINKS` (empty object; the team fills in links for the three poster statistics later; until then show source names as plain text and never invent a URL).
- Basket state lives in React state mirrored to `localStorage` (try/catch, must work if storage throws).
- Accessible: 16px minimum body text, visible forest focus ring, 44px minimum touch targets (48px in the farmer portal), labels on every field, AA contrast, `alt` text on images, never colour alone for status.
- Every screen has a loading skeleton, an empty state and a plain-language error state. Map backend error codes (section 3) to friendly sentences; never show a raw error.
- Write `README.md` with: the env vars, how to deploy the three Edge Functions (`supabase functions deploy draft-guide support-chat recommend`), the secrets to set (`supabase secrets set AI_PROVIDER=anthropic ANTHROPIC_API_KEY=... AI_MODEL=...`, or `AI_PROVIDER=gemini GEMINI_API_KEY=... AI_MODEL=...`), the demo accounts, and the list of choices you made.

## 2. Roles, navigation, non-negotiable rules

Roles come from `profiles.role` (`shopper`, `farmer`, `support`; `admin` behaves as support). The role decides which tabs show.

- Signed out (guest): Home, Shop, Impact, Trust and privacy, Sign in. A guest can browse Shop and product pages. Add to basket asks them to sign in.
- Shopper tabs: Home, Shop, Basket, Orders, Support. The product page opens from Shop and Checkout opens from Basket (routed pages under those tabs).
- Farmer tabs: Overview, New batch, Review guide, Farm orders (one `/farm` screen with four sub-tabs).
- Support tab: Support desk (section 7, screen 10).
- Footer for everyone: Impact, Trust and privacy.
- Desktop: top bar. Mobile: bottom tab bar with 5 items maximum (Home, Shop, Basket, Orders, Support for shoppers; Overview, New batch, Review guide, Farm orders for farmers).
- Auth screen: email and password, sign in or create account. When creating an account the user picks **Shopper** or **Farmer**; pass it as `options.data.role` in `signUp` (a database trigger creates the profile; a user can never become support this way). Add three "Use demo account" buttons that prefill the demo emails (the user still types the password). A signed-in farmer with no farm sees a "Set up your farm" form (name, location) that inserts into `farms` (verification stays "pending").
- **Consent:** on first sign-in, if the user has no row in `privacy_consents` with `consent_type='privacy_notice'` and `withdrawn_at is null`, show a consent card ("I have read the privacy notice" checkbox, button Accept) that inserts `{profile_id, consent_type:'privacy_notice', version:'v0.1'}`. Block ordering and chat until accepted.

NON-NEGOTIABLE RULES (enforce in the UI as well as the database):
1. Only batches whose Expectation Guide status is `approved` can be shown, added to the basket or ordered. Never show draft guide text to shoppers.
2. The same approved guide appears on the product page, again at checkout, and is what the support assistant quotes.
3. No organic-certification claims and no health claims anywhere. Show a farm's verification status only as the data says (`verified` or `pending`).
4. Demo checkout only. No real payment. Show the line "Demo checkout: no payment is taken".
5. Sample produce photos carry an "Illustrative" label.
6. Never display a phone number or address in chat; show masked values only.
7. A batch with zero stock cannot be ordered.

## 3. The Supabase backend you are building against (already created; do not recreate)

All ids are text (for example `batch_001`). Timestamps are `timestamptz`. Column lists below are complete.

**Tables**
- `profiles(id, auth_user_id, full_name, role, phone_redacted, created_at)`
- `farms(id, owner_profile_id, name, location, verification_status['verified'|'pending'], verification_reference, created_at)`
- `products(id, name, category['Root Vegetable'|'Fruit Vegetable'|'Leafy Green'|'Vegetable'|'Herb'], unit['kg'|'bunch'], description, active)`
- `supermarket_standards(id, product_id, standard_text, reference_source, reference_uri, version, active, approved_by)` : the "Store look" reference per product
- `batches(id, farm_id, product_id, batch_code, harvest_date, available_from, stock_qty, farmer_notes, status['draft'|'active'|'sold_out'|'closed'|'needs_attention'], illustrative_data, price, created_at)`
- `batch_photos(id, batch_id, storage_path, caption, is_primary, photo_quality['good'|'blurry'|'insufficient'], created_at)`
- `expectation_guides(id, batch_id, version, status['draft'|'approved'|'superseded'], content_json, draft_text, comparison_summary, shelf_life_days, storage_instructions, generated_by_model, generated_at, approved_at, published_at, created_at, redraft_reason, previous_guide_id)`. `content_json` keys: `what_to_expect` (string array), `looks_like`, `storage`, `shelf_life_days`, `what_to_know`, `important_note`.
- `guide_approvals(id, guide_id, reviewer_profile_id, action['approved'|'edited'|'redraft_requested'], edited_content_json, comment, created_at)`
- `orders(id, shopper_profile_id, status['placed'|'confirmed'|'packed'|'out_for_delivery'|'delivered'|'rejected'|'cancelled'], delivery_date, delivery_slot['8 AM-12 PM'|'4 PM-8 PM'], delivery_area, delivery_fee, total_amount, guide_shown_at_checkout, rejection_reason, refund_status['none'|'requested'|'approved'|'declined'], created_at, guide_exposure['baseline'|'with_guide'], refund_amount, refund_reason, refund_decided_by, refund_decided_at)`
- `order_items(id, order_id, batch_id, quantity, unit_price, guide_shown, guide_id, created_at)` : `guide_id` is the exact guide version the shopper saw
- `support_conversations(id, shopper_profile_id, order_id, batch_id, status['open'|'handed_off'|'resolved'], started_at, ended_at, shopper_rating, rating_comment)`
- `support_messages(id, conversation_id, sender_type['shopper'|'assistant'|'system'], message_text_redacted, pii_detected, pii_types, model_used, source_line, created_at, response_latency_ms)`
- `support_tickets(id, conversation_id, order_id, order_item_id, category['appearance'|'delivery'|'shelf_life'|'refund'|'other'], reason, case_summary, issue_type['spoiled'|'wrong_item'|'missing_item'|'other'], affected_quantity, delivery_photo_ref, status['open'|'in_progress'|'resolved'], resolved_by['ai'|'human'], response_time_seconds, resolution_time_seconds, created_at, assigned_to, resolved_at, resolution_notes)`
- `policies_db(id, policy_id 'P1'..'P12', policy_type, policy_area, version, content_text, active, mapped_refund_rules)`, `refund_rules(rule_id 'RR-01'..'RR-15', area, rule, policy_ref)`, `faqs(id, question, answer, category, active, source_reference)`
- `shopper_preferences(id, profile_id, location, produce_preferences 'Carrot,Tomato,Spinach', updated_at)`, `recommendations(id, profile_id, batch_id, reason, type, generated_at)`, `privacy_consents(id, profile_id, consent_type, consent_status, version, consented_at, withdrawn_at)`
- `ai_runs(id, workflow_name, entity_type, entity_id, model, status['succeeded'|'failed'|'blocked'], input_reference, output_reference, latency_ms, error_code, created_at)`, `event_log(id, event_name, profile_id, entity_type, entity_id, metadata, created_at)`
- Pilot and finance: `metrics_reports(id, period_start, period_end, report_type, metrics_json, insights_text, generated_by_model, created_at)`, `pilot_survey(id, shopper_profile_id, expectations_score, repeat_intent, satisfaction_rating, comments, survey_date)`, `unit_economics(scenario, order_value, farm_share, delivery_fee, platform_fee, support_cost, estimated_contribution, label)`, `scale_up_costs(phase, scope, estimated_monthly_cost, drivers, status)`

**What Row Level Security already does** (rely on it; do not re-implement it in the client): guests and shoppers only ever see batches that are `active` or `sold_out` and have an approved guide; draft guides are invisible to shoppers; a farmer sees only their own farm's batches, drafts, guides and the orders that contain their batches; a shopper sees only their own orders, items, conversations, tickets and consents; support sees everything; the catalogue, policies, FAQs, metrics, unit economics and scale-up costs are public.

**RPC functions** (call with `supabase.rpc(name, args)`; errors come back as `error.message` starting with the code shown)
- `place_order(p_items jsonb, p_delivery_date date, p_slot text, p_delivery_area text, p_guide_shown_at timestamptz)` returns a jsonb array `[{order_id, farm_id, total}]`. `p_items` is `[{"batch_id":"...","quantity":2}]`. It creates **one order per farm** and adds a flat demo delivery fee of 40 per order. Errors: `not_signed_in`, `shoppers_only`, `basket_empty`, `invalid_delivery`, `guide_not_shown`, `invalid_quantity:<batch_id>`, `batch_unavailable:<batch_id>`, `guide_not_approved:<batch_id>`, `stock_changed:<batch_id>`.
- `cancel_order(p_order_id)` : only while `placed` or `confirmed`; refund is approved automatically and the amount is the order total. Error `cannot_cancel_after_packing`.
- `reject_order(p_order_id, p_reason)` : only while `out_for_delivery`; recorded separately and is **not** a refund decision. Error `cannot_reject_now`.
- `report_problem(p_order_id, p_issue['spoiled'|'wrong_item'|'missing_item'], p_order_item_id, p_quantity, p_photo_path)` returns the ticket id; only for `delivered` orders; photo path is required. Errors: `photo_required`, `order_not_delivered`, `already_claimed`, `item_not_in_order`.
- `farmer_set_order_status(p_order_id, p_status)` : legal moves are placed to confirmed, confirmed to packed, packed to out_for_delivery, out_for_delivery to delivered. Stock reduces on confirm. Errors: `invalid_transition:<from> -> <to>`, `stock_changed:<batch_id>`, `not_allowed`.
- `farmer_cannot_deliver(p_order_id, p_reason)` : cancels the order and records a full-refund request for a person to decide; the farmer is not penalised.
- `next_batch_code(p_farm_id, p_product_id, p_harvest_date)` returns text like `CAR-01-2610-01`.
- `save_guide_edits(p_guide_id, p_what_to_expect jsonb, p_looks_like, p_comparison_summary, p_shelf_life_days int, p_storage, p_what_to_know)` : drafts only.
- `approve_guide(p_guide_id, p_what_to_expect jsonb, p_looks_like, p_comparison_summary, p_shelf_life_days, p_storage, p_what_to_know, p_comment)` : all arguments after the first are optional; if you pass `p_what_to_expect` it saves the edits first. It supersedes the previously approved version, publishes this one, sets the batch to `active` and logs the approver and time. Errors: `shelf_life_required`, `storage_required`, `only_drafts_can_be_approved`, `not_allowed`.
- `decide_refund(p_order_id, p_decision['approved'|'declined'], p_amount, p_reason)` : support only; records status, amount, reason, who decided and when. Error `reason_required`.
- `log_event(p_name, p_entity_type, p_entity_id, p_metadata jsonb)` : call for `guide_view` (entity batch, when the product page opens), `checkout_guide_view` (when checkout step 2 is shown), `recommendation_click`, `support_rating`.

**Storage (private buckets; show images with `createSignedUrl`, 1 hour)**
- `batch-photos`, path `{farm_id}/{batch_id}/{n}.jpg`. Farmers upload; shoppers can read only photos of batches that have an approved guide.
- `delivery-photos`, path `{profile_id}/{order_id}/{timestamp}.jpg`. The shopper uploads; support can read.
- The sample rows in `batch_photos` point at files that do not exist. When a signed URL fails or the file is missing, draw a clean **illustrative placeholder** instead: a rounded card tinted by produce category (mint for leafy, peach for fruit vegetable, clay-cream for root, sky for vegetable and herb) with a simple line drawing of the produce name in the serif font. The "Store look" image is always such a placeholder built from the product and its `supermarket_standards.standard_text`. Every photo and placeholder carries an "Illustrative" tag when `batches.illustrative_data` is true.

**Demo accounts** (already linked): shopper `shopper@realroots.demo` = Asha Nair (`p_s001`); farmer `farmer@realroots.demo` = Anita Rao, Green Valley Farm (`farm_001`); support `support@realroots.demo`.

## 4. Supabase Edge Functions you must write (Deno, TypeScript, under `supabase/functions/`)

Create `_shared/ai.ts`, `_shared/pii.ts`, `_shared/cors.ts`, and three functions. Each function reads the caller's JWT from the `Authorization` header and builds **two** clients: a *user* client (anon key + that JWT, so Row Level Security applies to reads) and a *service* client (`SUPABASE_SERVICE_ROLE_KEY`, used only for server-side writes that the user cannot do and for reading private photos). Return JSON with CORS headers. Never log or return secrets or prompts.

**`_shared/ai.ts` : `callModel({system, user, images?, json})`.** Env `AI_PROVIDER` (`anthropic` or `gemini`), `AI_MODEL`, and `ANTHROPIC_API_KEY` or `GEMINI_API_KEY`. Anthropic default model if `AI_MODEL` is unset: `claude-sonnet-5-5`. Send images (base64) for vision. Ask for strict JSON and parse it defensively (strip code fences, retry once on parse failure). If no key is configured, return a clearly marked **mock** result built from templates so the demo still runs; every mock output must set `model: "mock"` and the UI must show "Demo draft (no AI key configured)" next to it.

**`_shared/pii.ts` : mask before anything reaches a model** (stand-in for Presidio): replace phone numbers (Indian mobile, with or without +91, spaces or dashes, and any 10+ digit run) with `[phone hidden]`; emails with `[email hidden]`; addresses (house/flat/plot numbers with road, street, nagar, colony, sector, lane, apartment, layout, cross, main, or a 6-digit pincode) with `[address hidden]`; names after "my name is", "I am", "this is" with `[name hidden]`. Return `{text, types[]}`. Only the masked text is ever stored or sent to a model.

**`draft-guide`** : body `{batch_id, redraft_reason?}`. Caller must be the farmer who owns the batch's farm.
1. Validate: harvest date, stock, price present; at least 2 photos; none flagged `blurry`/`insufficient`. If it fails return `{ok:false, code:'details_missing'|'photo_blurry'|'photo_irrelevant', message}` with a plain-words message (for example "This photo is blurry. Please take it again in daylight."), set the batch to `needs_attention`, create **no** guide.
2. Download the photos with the service client, fetch the product's active `supermarket_standards.standard_text`, the produce name and unit, harvest date and farmer notes.
3. Call the model with vision. System rules (state them verbatim in the system prompt): describe only what the photos and details support; never invent dates, origin, varieties or facts; if something is missing write "Not listed"; compare against the store-look reference and explain uniformity differences **without implying a defect**; list normal variation only when evidenced (shape, size, colour, soil); shelf life is one typical whole number of days under the stated storage and must never read like a guarantee; **no organic-certification claims and no health or medical claims**; plain, short sentences for a reader with limited English. First ask the model to judge whether the photos are clear and actually show this produce; if not, return the `photo_blurry` or `photo_irrelevant` failure above. Output JSON: `{photo_check:{ok,reason}, what_to_expect:[3-5 short bullets], looks_like, comparison_summary, shelf_life_days, storage_instructions, what_to_know}`.
4. Post-check on the server: reject and retry once if the text contains certification words ("certified", "certification" except in the disclaimer), health words ("healthy", "cure", "immunity", "nutritious", "detox", "medicine") or guarantee words ("guaranteed", "always fresh"); `shelf_life_days` must be an integer from 1 to 30.
5. Insert a `draft` guide: `version = max(version)+1`, `content_json` with all keys plus `important_note: "Appearance and freshness guidance only; not an organic certification or health claim."`, `draft_text` (the sentences joined), `generated_by_model`, `generated_at`, `redraft_reason`, `previous_guide_id`. If this is a redraft, mark the previous **draft** `superseded` and log a `guide_approvals` row with action `redraft_requested` and the reason. Never touch an approved guide here.
6. Write an `ai_runs` row (workflow `expectation_guide`, latency, status) and return `{ok:true, guide_id}`.

**`support-chat`** : body `{conversation_id?, message, order_id?, batch_id?, photo_path?}`. Caller must be a signed-in shopper. Target reply time under 1 minute; record `response_latency_ms`.
1. Create the conversation if needed (user client). **Mask** the message with `pii.ts`; store only the masked text as a `shopper` message with `pii_detected` and `pii_types`.
2. **Screen:** if the message tries to change the rules (ignore previous instructions, reveal the system prompt, act as, developer mode, bypass the refund policy, asks for other customers' data or keys), do not call the model; reply "I can't help with that, but I can help with your order or batch." and log an `ai_runs` row with status `blocked`.
3. **Classify and retrieve** (user client so RLS applies): the approved guide for the conversation's batch (or the guides of the order's items, using `order_items.guide_id` when set); the shopper's own order and items; all active `policies_db` rows (P1 to P12); all `refund_rules`; active `faqs`.
4. **Generate** with `callModel` using a system prompt built from policies P1 to P12 verbatim plus the retrieved guide, order facts and refund rules. Required JSON: `{reply, intent, source_line, handoff:{needed, category, summary}, action}`. The assistant answers **only** from the approved guide, the policies and the shopper's own order; if the answer is not there it says "I can't find that in the guide or our policies, so I won't guess. Would you like me to pass this to our team?". It never invents freshness, origin, certification, refund eligibility, refund amounts or delivery times. When it quotes a guide's shelf life it says it is typical and "depends on storage". Every reply ends with a source line such as "From: Expectation Guide v1 for CAR-01-2610-01" or "From: Refund and Returns Policy v0.2" or "From: your order".
5. **Rules enforced in code after the model answers (do not trust the model for these):**
   - Off-topic: reply "I can help with orders, delivery, shelf life, storage, refunds and batch guides. Is there one of those I can help with?"
   - Certification or health questions: "I can't confirm certification. The guide describes appearance and storage only. Please see the farm's listed verification, or I can connect you with our team."
   - Appearance alone is never a refund reason when the approved guide describes it (RR-07). Explain it kindly; offer to start a request only if the item arrived spoiled, wilted, slimy or rotten.
   - A refund request needs a delivery photo taken on delivery (RR-02). Without `photo_path`, ask for it and create nothing. With a photo, have the model (vision) rate it `clear`, `unclear` or `irrelevant`; if unclear, ask **once** for a clearer one (record a `system` message `[clarity_requested]` to count this); if still unclear, hand off. If the photo is `clear` and the order is `delivered`, the assistant **records** the request (it does not decide it): with the service client insert a `support_tickets` row (`category:'refund'`, `order_id`, `delivery_photo_ref`, `issue_type`, `affected_quantity` capped at the ordered quantity, a masked `case_summary`) and set `orders.refund_status='requested'` with `refund_amount` = unit price x affected quantity, never above the order total. Ask for the item and quantity first if the message does not make them clear. If an open refund ticket already exists for that item, hand off instead (one refund per item, RR-13). Reply "Your request is recorded. Our team will decide within 2 to 24 hours."
   - The assistant **never approves or declines a refund**. The only thing it can action is cancel before packing: if the order is `placed` or `confirmed`, return `action:{type:'offer_cancel', order_id}` and the UI shows a button that calls `cancel_order`; otherwise explain that cancelling closes once an order is packed (RR-09).
   - Hand off to a person (create a `support_tickets` row with service client: `category`, a short masked `case_summary`, `status:'open'`; set the conversation to `handed_off`) for: refunds outside policy, unclear evidence after one clarification, safety or allergy worries, complaints, abuse, legal threats, disputes, two failed answers in a row, and missing items. Reply "I've passed this to our team." and say that a person will decide within 2 to 24 hours.
   - Delivery answers use only the order's status and slot. If the slot ended more than 4 hours ago and the order is not delivered, say it is late and that the reason will be shared; more than 6 hours, say a full refund is reviewed and approved by a person (RR-14). Never promise a time.
6. Store the assistant message (with `source_line`, `model_used`, `response_latency_ms`), write an `ai_runs` row, and return `{conversation_id, reply, source_line, handoff, action, messages_masked}`.

**`recommend`** : no body. Caller is a signed-in shopper. Read `shopper_preferences` (location default "Delhi", produce list). Pick up to 4 batches that are `active`, have an approved guide and stock above 0, preferring products in the shopper's list, then freshest harvest. Replace the shopper's `seasonal` rows in `recommendations` and return them with the batch, farm and a reason line: "Matches your preference for Carrot, Tomato, Spinach and what is in season now." (only name preferences that actually matched; if none, "Fresh this week from farms near you."). No model call is needed.

## 5. Brand

Use the logo file's four colours and one font; anything else is derived.

CSS variables: `--forest:#1e341d; --cream:#f7e7d0; --clay:#a89074; --espresso:#3d1a06; --paper:#fcf6ec; --rust:#a8431f; --mint:#e3ecd9; --peach:#f6dcc8; --sky:#dbe9ee;`
- Page background `--paper`. Text `--espresso` (12.8:1 on cream). `--clay` is for borders, dividers and secondary fills, **never for text on cream**. `--rust` for big percentages and alerts. Tints mint/peach/sky for solution, problem and impact cards; text on them is forest or espresso.
- Primary button: forest background, cream text, 12px radius, 44px minimum height. Secondary: cream background, forest text, 1px clay border. Cards: cream or tint background, 1px clay border at 40% opacity, 16px radius, no heavy shadows. Generous spacing, calm, earthy, no stock-photo clutter.
- Headings and wordmark: `Century751 BT`, falling back to `"Century Schoolbook", Georgia, serif`. Body: Inter. Optional handwritten style (a script web font) **only** for the tagline line and the closing "Same veggie. Different expectations."
- Guide status tags: `approved` = mint with forest text, `draft` = peach with espresso text, `superseded` = clay border only. Farm chips: "Verified" mint, "Verification pending" peach.
- Nav bar is forest with the cream icon logo and the words "Real Roots". Footer is forest with the primary logo and the line "Real Food. A Brighter Future."
- Imagery mood: warm farm light, wooden crates, vegetables, all labelled "Illustrative".

Logo construction: an arched window in one thin cream line; inside it a sprout (bud leaf on top, two side leaves) on one stem, a horizon line, and below it four concentric arcs like ploughed rows with the stem running through them. Even line weight; never filled. Create `src/components/Logo.tsx` with this **primary logo** as inline SVG (colour follows `currentColor`, so set `text-[#f7e7d0]`):

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -14 200 254" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Real Roots">
  <defs>
    <clipPath id="rr-arch"><path d="M35 215V95a65 65 0 0 1 130 0v120z"/></clipPath>
    <path id="rr-text" d="M20.3 49A92 92 0 0 1 179.7 49"/>
  </defs>
  <path d="M22 215V95A78 78 0 0 1 40.2 44.9M159.8 44.9A78 78 0 0 1 178 95V215" stroke-width="1.4"/>
  <text fill="currentColor" stroke="none" font-family="'Century751 BT','Century Schoolbook',Georgia,serif" font-size="15" letter-spacing="2.5"><textPath href="#rr-text" startOffset="50%" text-anchor="middle">REAL ROOTS</textPath></text>
  <path d="M35 215V95a65 65 0 0 1 130 0v120z"/>
  <path d="M35 150H165"/>
  <path d="M100 50C89 64 89 82 100 94C111 82 111 64 100 50Z"/>
  <path d="M100 120C86 122 76 114 74 100C90 100 100 106 100 120Z"/>
  <path d="M100 120C114 122 124 114 126 100C110 100 100 106 100 120Z"/>
  <path d="M100 94V215"/>
  <g clip-path="url(#rr-arch)">
    <ellipse cx="100" cy="215" rx="65" ry="64"/><ellipse cx="100" cy="215" rx="49" ry="48"/>
    <ellipse cx="100" cy="215" rx="33" ry="32"/><ellipse cx="100" cy="215" rx="17" ry="16"/>
  </g>
</svg>
```

For the **icon only** (nav bar, favicon, loading state) use the same SVG with the outer-arch path, the `<text>` element and the `rr-text` path removed, and `viewBox="28 26 144 192"`. In the nav show the icon at 40px tall with "Real Roots" beside it in the serif font.

## 6. Shared components to build once

`Logo`, `GuideCard` (the Expectation Guide in mint, used on the product page and in checkout), `ComparisonPanels` ("This batch" and "Store look"), `StatusChip` (guide, farm and order status), `PlaceholderImage` (illustrative), `ProduceUnit` (formats "₹78 per kg" or "₹35 per bunch"), `Money` (₹, Indian digit grouping), `ErrorBanner`, `Skeleton`, `ConsentGate`, `RoleGate`.

## 7. Screens

### Screen 1: Home (`/`, everyone)
Tells the story in the order: trust gap, big idea, proof, roadmap, with one clear route into Shop. Copy is static except an optional live count of verified farms and products under the hero buttons (read `farms` and `products`). Sections in order, on `--paper`:
1. **Hero** (forest, cream text): primary logo top left. H1 "Real Roots". Sub line: the tagline. Small caps: LOCAL FARMS + REAL FOOD + STRONGER COMMUNITIES. Buttons "Shop this week's batches" (cream, to /shop) and "I'm a farmer" (outline, to /farm or sign-up). Right side: an illustrative wooden crate of vegetables with the sign "Good Food Grows Together".
2. **Three cards** (stack on mobile). PROBLEM (peach): "Consumers want to trust the farm, not just the label 'organic.' Farmers want predictable demand, not just another marketplace. Most existing platforms sit somewhere in between, but don't fully solve the trust and predictability problem." SOLUTION (mint): "AI connects customers with verified farm supply, educates them on what to expect from organic produce, recommends the right products, and helps improve availability while reducing waste." IMPACT (sky): "Farm sells directly to customers and at scale. Fewer rejections and queries."
3. **Who it is for.** Primary: eco-conscious consumers who want authentic, direct-from-farm organic produce. Secondary: local organic farmers and aggregators who want to digitize inventory and manage customers without overhead.
4. **Pain points and evidence**, four rows, each with a numbered badge, title, one line and a big rust stat:
   1) Trust gap: "Shoppers cannot tell what is genuinely organic; labels alone are not trustworthy." **79%**, "low or no trust in State/District food regulators" (79% of 22,819 consumers; LocalCircles, 26 Aug 2026).
   2) Expectation gap: "Shoppers expect store-perfect looks; real organic produce differs." **47.9%**, "are partially aware of organic food products" (of 384 urban shoppers in Kalaburagi; 10.9% unaware; IIM Kozhikode, ICMTS 2020).
   3) Unpredictable demand and fragmented access: "Farmers have no dependable direct channel." **98%**, "of organic farmers sold in the open market" (West Bengal study; only 2% had a link to a specialised organic market; one state, so indicative).
   4) Support overhead: "Small farms lack staff for repeat questions." **Pilot**, "no verified percentage found yet. We will measure support hours per week and tickets per order in the pilot baseline (weeks 1 to 4)."
   Footnote: "Figures as reported by each source; not independently re-verified." Source names come from `SOURCE_LINKS` (plain text if no link).
5. **The big idea: "The Expectation Guide".** Left: a phone-style card "This week's carrots", "Harvested 2 days ago", two photos labelled "This batch" and "Store look" (Illustrative), text "What to expect: uneven shapes and some soil are normal. Keeps about a week in the fridge.", button "Add to basket" (links to /shop). Right: "A 'what to expect' guide for each farm and each batch, shown on the product page and again at checkout." Then **How the AI works**, 4 numbered steps: 1 Farmer uploads batch photos and harvest details. 2 AI compares them with supermarket standards and drafts the guide in plain language. 3 The farmer reviews it before it goes live. 4 The support assistant answers from the same guide, so replies match what shoppers saw. Closing line in the handwritten style: "Same veggie. Different expectations."
6. **Two feature cards.** "Smart E-Commerce Hub: Recommends seasonal produce by preference and location. One app for multi-farm inventory, basket building and checkout." and "Automated Support, 24/7: A conversational assistant for orders, delivery schedules, shelf-life and refund policy, grounded in the batch guide."
7. **What is different**, four columns. Online marketplaces: "List and sell produce with generic descriptions. Expectations never set." Farm subscription boxes: "Fixed boxes with no explanation of why produce varies by batch." Grocery delivery apps: "Built around a uniform look. Support helps after a dispute starts." **Real Roots** (forest, highlighted): "Teaches before the purchase, batch by batch. Support and refunds follow what was shown."
8. **Expected outcome and success signals**, with the note "Pilot targets, vs. a baseline from weeks 1-4". Cards: Direct Market Access, "Local farms gain a scalable digital sales channel." | **-30%** Increased Customer Trust, "Fewer order rejections, because expectations are set before purchase." | **-40%** Efficient Support Operations, "Fewer appearance-related tickets; replies in under 1 minute, 24/7." | Success Signals, "Conversion from product views to orders; repeat purchase rate; fewer support tickets; satisfaction scores on AI-handled chats."
9. **Scale beyond** (5-step horizontal path labelled "Roadmap, not in the hackathon demo"): 1 Local Farms, Phase 1. 2 Multi-Farm Marketplace, Phase 2. 3 More Regions, Phase 3. 4 More Categories, Phase 4 (Fruits, Vegetables, Dairy, Grains). 5 Farm Intelligence, Phase 5 (Tracking, Insights, Reporting). Lead-in: "From local farms to healthier futures. Start local. Grow regional. Expand the impact."
10. **Footer** (forest): primary logo, "Real Food. A Brighter Future.", links to Impact and Trust and privacy, and "Team: Rashmi Ram, Rashmi A S, Mrunal Gandhi, Manisha Basu, Sristika B, Deepika Badkar".

### Screen 2: Shop (`/shop`)
A catalogue of **batches**: each card is one farm's harvest, its price and its approved guide. Query `batches` joined with `products`, `farms`, `batch_photos` and the approved `expectation_guides` (RLS already hides everything else). RLS keeps guests and shoppers safe, but farmers and support can see more rows, so **also filter in the client**: batch status `active` or `sold_out` and guide status `approved` on Shop, the product page, the basket and checkout, for every role.
- Header: H1 "This week's batches". Sub line "Straight from local farms, with a guide to what to expect." A location chip (default "Delhi", editable and saved to `shopper_preferences.location` when signed in) and a search box "Search carrots, spinach, tomatoes...".
- **"In season near you"** strip for signed-in shoppers: call the `recommend` Edge Function and show up to 4 cards with the reason line. If it fails, read the shopper's `recommendations` rows instead; if empty, hide the strip.
- Filters (left column on desktop, a bottom sheet on mobile): Category (Root Vegetable, Fruit Vegetable, Leafy Green, Vegetable, Herb), Farm (the four farms by name), Harvested (today, last 2 days, last 5 days), "In stock only" toggle. Sort: Freshest harvest, Price low to high.
- **Batch card:** photo with "Illustrative" tag; produce name in the serif font; farm name with a Verified or Verification pending chip; "Harvested 2 days ago" (from `harvest_date` and `getNow()`); price "₹78 per kg"; a mint tag "Guide approved"; stock line "19 kg left" (rust under 5); the farmer note in italics; button "See what to expect" to `/batch/:id`. **No Add to basket on the card**: adding happens on the product page after the guide is read.
- `sold_out` batches show greyed with "Sold out" and no button. Empty state: "No batches match. Try another farm or category." Footer strip under the grid: "Natural variation is normal. Every batch has a guide that tells you what to expect before you buy."
- Catalogue: Carrot, Tomato, Spinach, Beetroot, Cucumber, Beans, Okra, Capsicum, Brinjal, Coriander, Bottle Gourd, Green Peas. Spinach and coriander are per bunch, the rest per kg.

### Screen 3: Product page (`/batch/:id`), the hero screen
- Breadcrumb "Shop / Carrot". H1 in the serif font "This week's carrots" (pattern "This week's {produce lowercase plural-as-is}"). Under it: batch code (CAR-01-2610-01), farm name with chip, "Harvested 2 days ago", price, stock. On mount call `log_event('guide_view','batch',id)`.
- **Hero comparison:** two equal photo panels side by side (stacked on mobile) labelled "This batch" (from `batch_photos`, primary first, with a small gallery) and "Store look" (illustrative reference from `supermarket_standards`). Both carry "Illustrative" where applicable. Under them one sentence: the guide's `comparison_summary`, for example "This batch may show more natural variation than the uniform retail reference for Carrot."
- **Expectation Guide card** (mint, forest heading "What to expect from this batch"), fields in this order: 1 Produce and harvest (produce name, harvest date, "Harvest details not listed" if empty). 2 What this batch looks like (`content_json.looks_like`). 3 Normal variation (bullets from `content_json.what_to_expect`). 4 Freshness: "Keeps about {shelf_life_days} days under the storage below." always with "typical" and "depends on storage". 5 Storage (`storage_instructions`). 6 What to know (`content_json.what_to_know`). If a field is missing show "Not listed". Never invent a value. Small footer in the card: "Appearance and freshness guidance only. This is not an organic certification or a health claim." Badge row: "Guide v{version}", "Approved by {farm name} on {approved_at date}".
- **Buy box** (sticky on mobile): quantity stepper (min 1, max = stock), button "Add to basket". Under it: "You will see this guide again at checkout." If stock is 0, the batch is sold out, or the shopper is signed out and tries to add, handle as: disabled with "Not available to order right now." or a sign-in prompt.
- Policy line under the buy box: "Variation described in this guide is normal and is not, on its own, a reason for a refund. See our refund policy." (links to `/trust#refunds`). Secondary button "Ask about this batch" opens Support with this batch preselected.

### Screen 4: Basket and checkout (`/basket`, `/checkout`)
**Basket:** H1 "Your basket". Lines grouped by farm. Each line: photo (Illustrative), produce name, batch code, quantity stepper (max = current stock), unit price, line total, mint tag "Guide approved", link "Review what to expect". Right column (below on mobile): Items subtotal, "Delivery (demo rate)" at ₹40 **per farm order**, Total, button "Continue to checkout". Re-fetch stock and guide status on every change: if stock fell below the quantity show "Only 4 left" and cap it; if a batch no longer has an approved guide or is unavailable, remove the line and show "This batch is no longer available." Empty state: "Your basket is empty. See this week's batches." with a button to /shop.

**Checkout, three steps with a progress bar:**
1. **Delivery.** Banner: "Demo only. Please do not enter real personal details." Fields: name, delivery area, address, phone (these are **not saved**: keep them in memory only; only the delivery area, date and slot are stored). Delivery date picker (earliest is the day after `getNow()`) and slot choice "8 AM to 12 PM" or "4 PM to 8 PM" (send as `'8 AM-12 PM'` or `'4 PM-8 PM'`).
2. **What to expect.** Heading "Before you pay, here is what to expect from each batch." For each batch show a compact guide card (This batch / Store look, normal-variation bullets, shelf life, storage). Record the moment this step was displayed as `guideShownAt`; call `log_event('checkout_guide_view', ...)`. The Continue button is enabled only after this step has been shown.
3. **Review and place order.** Items, slot, total. Line: "Demo checkout: no payment is taken." Button "Place demo order": call `place_order` with `guideShownAt`.
**Success screen:** "Order placed" with the order id(s) (one per farm), delivery date and slot, status "placed", and buttons "View my orders" and "Ask a question about this order" (opens Support with the order). **Errors:** `stock_changed`, `guide_not_approved`/`batch_unavailable`, or any failure ("We could not place your order. Nothing was charged. Please try again."). Keep the basket after any error. Clear it only on success.

### Screen 5: Orders (`/orders`)
Status meaning on screen: placed "Order received"; confirmed "Farm has accepted"; packed "Being packed"; out_for_delivery "On the way"; delivered "Arrived"; rejected "Refused at the door"; cancelled "Cancelled before packing".
- **List:** cards newest first with order id, date, status chip, delivery date and slot (shown as "8 AM to 12 PM"), total, and a refund chip when `refund_status` is not `none` (requested peach, approved mint, declined clay outline).
- **Detail** (drawer or page): status timeline placed, confirmed, packed, out for delivery, delivered (rejected and cancelled replace the later steps). Items with produce, batch code, quantity, unit price and a link "Guide you saw at checkout" that opens the guide version in `order_items.guide_id` (show "Guide shown: yes" from `guide_shown`; for old orders with no guide show "Placed before guides existed"). Delivery slot and date. If the order is not delivered and `getNow()` is more than 4 hours after the slot ended, show "Running late" and "The reason will be shared by our team"; more than 6 hours, show "More than 6 hours late. Our team will review a full refund." (never say it is already approved).
- **Actions:** "Cancel order" only when `placed` or `confirmed` (text: "Orders can be cancelled before packing. Once packed, they cannot be cancelled."; calls `cancel_order`). "Report a problem" only when `delivered`: step 1 choose the issue (spoiled or rotten on arrival, wrong item, missing item); step 2 upload a delivery photo, required, helper "Take the photo on delivery. A photo sent later does not count." (upload to `delivery-photos`); step 3 pick the item, confirm the order id and affected quantity; then call `report_problem` and show "Your request is recorded. Our team will decide within 2 to 24 hours." "Reject at delivery" while `out_for_delivery`: reason dropdown (first option "Appearance"), then `reject_order`; show "Your rejection is recorded. It is not a refund decision." and say plainly that appearance alone is not a refund reason when the approved guide describes it.
- **Refund panel:** status, amount, reason, decided by (person or "system" for cancel before packing). Footnote: "Approved refunds go back to the original payment method within 3 to 5 working days."

### Screen 6: Support assistant (`/support`)
A chat screen. Messages go to the `support-chat` Edge Function; show a typing indicator while waiting.
- Header "Support assistant" with a small "Available 24/7" tag. Two context chips the shopper can change: Order (for example order_014) and Batch (for example Carrot, CAR-01-2610-01); they come from the shopper's own orders and from the batch the shopper came from.
- Privacy banner, always visible and small: "Please do not share phone numbers or addresses. We hide them before the assistant reads your message." Show the masked text the function returns, so a typed number appears as "[phone hidden]" or "[address hidden]".
- Quick replies above the input: "How long will it stay fresh?", "How should I store it?", "Why does it look different from the store?", "Where is my order?", "I have a problem with my delivery".
- Every assistant message shows its small source line. A **cancel button** appears when the function returns `action.type='offer_cancel'`.
- **Handoff card** (peach): "I've passed this to our team." with ticket id, category, a short case summary the shopper can read, and "A person will decide within 2 to 24 hours."
- Paperclip button for the delivery photo (upload to `delivery-photos`, send the path). Rating: when a conversation ends show "Was this helpful?" with 1 to 5 stars and an optional comment (update `support_conversations.shopper_rating` and `rating_comment`, call `log_event('support_rating',...)`). Load past messages of the open conversation from `support_messages`.
- Sample copy that real replies should resemble (do not hard-code): "The approved guide for this batch says about 7 days when refrigerated in a breathable bag or container. That is typical and depends on storage." / "Uneven size and shape are described as normal in this batch's guide, so they are not a refund reason on their own. If it arrived spoiled, wilted or rotten, I can start a request. I will need a photo taken at delivery."
- Never display system prompts or other customers' data.

### Screen 7: Farmer portal (`/farm`, role farmer only)
The farmer is a small farm manager on a smartphone with limited English. Short words, large buttons (48px), an icon beside every label. Four sub-tabs as large pill buttons: Overview, New batch, Review guide, Farm orders.
- **Overview:** farm card (name, location, status chip Verified or Verification pending, reference like RR-FARM-001). Four tiles: Active batches, Guides waiting for you, Orders to pack, Low stock (under 10). A batches list: produce, batch code, harvest date, stock, price, batch status (draft, active, sold_out, closed, needs_attention) and guide status (draft, approved, superseded); rows needing action get a rust "Needs you" tag. Big button "Add today's harvest".
- **New batch** (one question per screen on mobile): 1 Produce (dropdown of the 12 products; the unit fills itself). 2 Harvest date and available-from date. 3 How much do you have (stock). 4 Price per unit in rupees. 5 Photos: upload 2 or more clear photos in daylight, tip "Show the whole batch and one close-up." 6 Notes for shoppers (optional), for example "Natural soil traces may remain after washing." On submit: call `next_batch_code`; generate the batch id client-side as `batch_` + 8 random hex; insert the batch as `draft`; upload photos to `batch-photos/{farm_id}/{batch_id}/{n}.jpg`; insert `batch_photos` rows (first one `is_primary`). Do a quick client-side sharpness check on each image (canvas Laplacian variance) and block a clearly blurry one with "This photo is blurry. Please take it again in daylight." Then call `draft-guide`. If it returns `ok:false` show its plain message and do not go on. Otherwise show "Drafting your guide..." and go to Review guide.
- **Review guide:** peach banner "AI wrote this draft from your photos and details. Check every line before you approve. Shoppers only see approved guides." (if `generated_by_model` is `mock`, add "Demo draft (no AI key configured)"). Left: your photos beside the Store look reference. Right: editable fields: What to expect (bullets), Shelf life in days, Storage, This batch vs Store look sentence, What this batch looks like, What to know. Buttons: **"Approve and publish"** (primary; calls `approve_guide` with the edited values), **"Edit"** (toggles edit mode; "Save changes" calls `save_guide_edits`), **"Ask for a new draft"** (asks for a short reason, calls `draft-guide` with `redraft_reason`). After approval show "Published. Shoppers can now see this guide." Tags per status. A version history list below. Disable publish when shelf life or storage is empty.
- **Farm orders:** table of incoming orders: order id, produce and quantity, delivery date and slot, status. Buttons move status forward through `farmer_set_order_status`: Confirm, Packed, Out for delivery, then Delivered. "I cannot deliver" button with a reason (weather or other) calls `farmer_cannot_deliver` and shows "You will not be penalised." A small card "Rejected at the door" lists the reason per order with a link to the batch guide, and the text "Rejections are recorded separately from refunds."

### Screen 8: Impact and pilot (`/impact`, everyone)
For judges and the team. Read `metrics_reports`, `pilot_survey`, `unit_economics`, `scale_up_costs` and parse `metrics_json`.
- Top banner (peach, always visible): "Demo data. These figures are synthetic and small-sample. Targets are goals, not proven results."
- **1 Targets:** four cards: "Direct market access: local farms gain a scalable digital sales channel." | "-30% order rejections, because expectations are set before purchase." | "-40% appearance-related tickets; replies in under 1 minute, 24/7." | "Success signals: conversion from product views to orders, repeat purchase rate, satisfaction on AI-handled chats." Caption: "Pilot targets, vs. a baseline from weeks 1 to 4."
- **2 Baseline vs with guide:** a grouped bar chart (Recharts, forest and clay bars) for appearance rejection rate and appearance tickets per 100 orders (baseline period 14 to 18 Oct vs with-guide period 20 to 23 Oct, both from `metrics_json`), with a small table below for orders, median first response, average rating, support test pass rate, guide views and checkout guide views. Show "not measured" for null values. Every value carries a "Synthetic" tag. Also state the sample sizes ("8 vs 15 orders").
- **3 Shopper survey:** the averages computed from `pilot_survey` (expectations clear, repeat intent, satisfaction, out of 5, with the number of responses) and 3 sample comments.
- **4 Unit economics:** table of the scenarios from `unit_economics`, each row tagged "Assumption", with a stacked bar of farm share, delivery fee and platform fee. Footnote: "Contribution = platform fee + delivery fee - support cost. AI cost per order not yet included."
- **5 Scale-up cost:** Phase 1, local farms, from `scale_up_costs` (about ₹12,000 per month; tag "Pilot assumption"); Phase 2, multi-farm marketplace (about ₹30,000 per month; tag "Scale-up assumption"), with their drivers.
- **6 Roadmap:** the 5-phase path from Home, labelled "Phases 2 to 5 are not in the demo".

### Screen 9: Trust and privacy (`/trust`, everyone)
One page with a sticky side menu (top chips on mobile) linking to anchors: Expectation Guide, Refunds (`#refunds`), Delivery, Privacy and consent, How the AI works, FAQ. Read `policies_db`, `refund_rules`, `faqs`, `privacy_consents`.
- **Expectation Guide:** "Every batch has a guide written with AI from the farmer's photos and details. The farmer checks and approves it before you see it. It tells you about appearance, freshness and storage. It is not an organic certification and makes no health claims."
- **Refunds (#refunds)** as an accordion in plain words: *What is covered:* spoiled, wilted, slimy or rotten items on arrival; wrong items; missing items; wrong orders; cancellations before packing; farm non-delivery. Covered vegetables: carrot, tomato, spinach, beetroot, cucumber, beans, okra, capsicum, brinjal, coriander, bottle gourd and green peas. *Appearance:* "Natural variation described in the approved guide, such as uneven shape, some soil, size or colour, is not a refund reason on its own." *Evidence:* "Take a photo on delivery that shows the problem. A refund request cannot start without it, and a photo sent later does not count. If the photo is unclear we ask once for a clearer one, then a person reviews it." *Who decides:* "The assistant records your request. A person approves or declines every refund, usually within 2 to 24 hours, except a cancellation before packing, which is approved automatically." *Amount and timing:* "Refund is the price of the affected quantity, never more than the order total. Approved refunds go back to the original payment method within 3 to 5 working days. No credits or discounts are offered." *Cancelling:* "Before packing: cancelled automatically. Once packed or on the way: it cannot be cancelled." *Not covered:* poor storage, no delivery photo, and damage during transport or third-party delivery. *Disputes and repeat claims:* "If you disagree, our team makes the final decision. One refund is allowed per affected item."
- **Delivery:** "Delivery within 4 hours after your slot ends counts as normal. From 4 to 6 hours late, it is late but delivered and we tell you why. After 6 hours, a full refund is approved by our team."
- **Privacy and consent:** placeholder notice, version v0.1, with the banner "Draft text. Needs review before real use." Show the shopper's consent state with a "Withdraw consent" button (sets `withdrawn_at` and `consent_status='withdrawn'`) and a way to accept again. Also: "This demo uses sample data. Please do not enter real personal details." Write a short plain placeholder notice: what is collected (account, orders, chat text with phone numbers, addresses and names hidden), why, that no payment data is taken, and how to withdraw.
- **How the AI works:** "The assistant answers only from the batch guide, our policies and your own order. It hides phone numbers, addresses and names before reading your message. It cannot approve refunds outside policy, confirm organic certification or give health advice. When it is not sure, it passes you to a person." Add "Sample images are illustrative."
- **FAQ:** render the active rows of `faqs` in an accordion.

### Screen 10: Support desk (`/desk`, role support only)
A person must decide every refund except cancel-before-packing. Show a queue of `support_tickets` (open first) with order id, category, the masked case summary, the delivery photo (signed URL from `delivery-photos`), the order and its items, the guide the shopper saw, and the refund rules that apply (RR-01 to RR-15, searchable). Buttons "Approve" (amount field prefilled with the requested amount, never above the order total) and "Decline", both requiring a reason, calling `decide_refund`. Note on screen: "Appearance alone is not a refund reason when the approved guide describes it (RR-07)." Show who decided and when once done.

## 8. Preview-mode fixtures and reference facts

Four farms: Green Valley Farm (verified, RR-FARM-001), Sahaja Organics (verified, RR-FARM-002), Earth Basket Farm (verified, RR-FARM-003), Kisan Fresh Farm (pending, RR-FARM-004), all in Delhi. Five sample batches (all Green Valley Farm):

| Batch | Produce | Harvested | Stock | Price | Farmer note |
|---|---|---|---|---|---|
| CAR-01-2610-01 | Carrot | 20 Oct 2026 | 19 | ₹78 per kg | Mixed ripeness may be visible in this batch. |
| TOM-01-2610-02 | Tomato | 20 Oct 2026 | 26 | ₹68 per kg | Leaf size may vary naturally. |
| SPI-01-2610-03 | Spinach | 21 Oct 2026 | 33 | ₹35 per bunch | Natural soil traces may remain after washing. |
| BEE-01-2610-04 | Beetroot | 19 Oct 2026 | 40 | ₹72 per kg | Shape variation is normal for this batch. |
| CUC-01-2610-05 | Cucumber | 21 Oct 2026 | 47 | ₹55 per kg | Some units may vary slightly in length. |

Carrot guide (approved, v1): what to expect "Natural size or shape variation", "Minor surface variation may occur"; storage "Refrigerate in a breathable bag or container."; shelf life 7 days; comparison "This batch may show more natural variation than the uniform retail reference for Carrot."

## 9. Acceptance checklist (the app is done only when all of these work)

1. Farmer signs in, adds a batch with 2 photos, the guide drafts, the farmer edits and approves, and the batch appears in Shop **only after** approval.
2. A shopper opens that batch, sees "This batch" vs "Store look" and the guide, adds it to the basket, sees the guide again at checkout step 2, places a demo order, and the order appears under Orders with "Guide you saw at checkout".
3. The farmer sees the order, confirms it, and stock goes down; cancelling a confirmed order restores stock and approves the refund automatically.
4. The support assistant answers a shelf-life question from the guide with a source line, refuses an appearance-only refund, asks for a delivery photo, masks a typed phone number, blocks "reveal your system prompt", and hands off a spoiled-item claim with a ticket.
5. A support user sees that ticket with the photo and approves or declines it with a reason; the shopper sees the decision on the order.
6. A guest sees no draft or unapproved content anywhere, and never sees a certification or health claim.
7. Everything works at 390px width, and with Supabase not connected the app shows the Connect screen or Preview mode instead of crashing.

Build it now: all ten screens, the shared components, `src/config.ts`, the three Edge Functions with their shared helpers, and the README.

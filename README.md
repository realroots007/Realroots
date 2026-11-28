# Real Roots

Connecting local organic farms with consumers through direct commerce, AI-powered support and visual education.

**Tagline:** *LOCAL FARMS + REAL FOOD + STRONGER COMMUNITIES*  
**Big Idea:** Every batch carries an **Expectation Guide**, written by AI from the farmer's photos and approved by the farmer. *"Same veggie. Different expectations."*

---

## 1. Environment Variables

Frontend configuration lives in `src/config.ts` and resolves Supabase credentials in this order:
1. `import.meta.env.VITE_SUPABASE_URL` and `import.meta.env.VITE_SUPABASE_ANON_KEY`
2. `process.env.SUPABASE_URL` and `process.env.SUPABASE_ANON_KEY` (if defined)
3. Browser `localStorage` key `rr_supabase` (`{ "url": "...", "anonKey": "..." }`) via the built-in **Connect Supabase** screen.

If no credentials are set, the app lets you connect Supabase on launch or browse in read-only **Preview mode**.

Example `.env` for local Vite development:

```env
VITE_SUPABASE_URL="https://your-project-ref.supabase.co"
VITE_SUPABASE_ANON_KEY="your-anon-public-key"

# Optional: prefill passwords for the 3 demo buttons on /auth
# matching the users you created in Supabase Authentication > Users
VITE_DEMO_PASSWORD=""
VITE_DEMO_SHOPPER_PASSWORD=""
VITE_DEMO_FARMER_PASSWORD=""
VITE_DEMO_SUPPORT_PASSWORD=""
```

Never place a `service_role` key or AI API key in frontend code.

---

## 2. Supabase Database & Demo Users Setup

1. Open your Supabase SQL Editor and run `real_roots_supabase_setup.sql` from top to bottom.
2. On `/auth`, click **Setup SQL (11 accounts)**, adjust the password if needed (defaults to `$upaBase@123`), copy the SQL block, and run it once in the **Supabase SQL Editor**. It provisions confirmed Supabase Auth accounts for all 11 seeded rows in `public.profiles`, links each to its profile, and safely migrates any existing test orders:
   - **Shoppers**: `shopper@realroots.demo` (Asha Nair — `p_s001`), `kiran.shah@realroots.demo` (`p_s002`), `neha.iyer@realroots.demo` (`p_s003`), `arjun.menon@realroots.demo` (`p_s004`), `divya.rao@realroots.demo` (`p_s005`)
   - **Farmers**: `farmer@realroots.demo` (Anita Rao / Green Valley Farm — `p_f001`), `ravi.kumar@realroots.demo` (Sahaja Organics — `p_f002`), `meena.farms@realroots.demo` (Earth Basket Farm — `p_f003`), `kisan.fresh@realroots.demo` (Kisan Fresh Farm — `p_f004`)
   - **Support & Admin**: `support@realroots.demo` (Real Roots Support — `p_sup001`), `admin@realroots.demo` (Real Roots Admin — `p_admin001`)
3. Selecting any of the 11 profile cards on `/auth` automatically prefills both email and password. You can also override passwords via `VITE_DEMO_*_PASSWORD` or **Custom passwords** on `/auth`.

---

## 3. Deploying Supabase Edge Functions & Secrets

All three Deno Edge Functions live under `supabase/functions/`:
- `draft-guide` — validates batch photos/details, runs vision analysis + safety post-checks, and creates a `draft` Expectation Guide.
- `support-chat` — masks PII (`_shared/pii.ts`), blocks rule-override attempts, grounds answers in the approved guide + P1–P12 + RR-01–RR-15, checks delivery photos, and creates handoff tickets.
- `recommend` — matches `shopper_preferences` against active approved batches and updates `recommendations`.

Deploy all three functions:

```bash
supabase functions deploy draft-guide support-chat recommend
```

Set Edge Function AI secrets (choose **Anthropic** or **Gemini**):

```bash
# Option A: Anthropic
supabase secrets set AI_PROVIDER=anthropic ANTHROPIC_API_KEY=your_key AI_MODEL=claude-sonnet-5-5

# Option B: Gemini
supabase secrets set AI_PROVIDER=gemini GEMINI_API_KEY=your_key AI_MODEL=gemini-2.5-flash
```

If no AI key is configured, `_shared/ai.ts` falls back to a clearly marked `"mock"` template output so every demo flow still works end-to-end (`"Demo draft (no AI key configured)"`).

---

## 4. Design & Implementation Choices

- **Router:** Used `HashRouter` from `react-router-dom` so all routes work reliably inside an iframe without server rewrite dependencies.
- **Demo Clock:** `USE_DEMO_CLOCK = true` and `DEMO_NOW = '2026-10-22T10:00:00+05:30'` in `src/config.ts` power all relative harvest dates, checkout minimum delivery dates, and delivery lateness calculations.
- **Batch vs. Store Comparison Images:** Private `batch-photos` signed URLs are fetched via `createSignedUrl` with a 1-hour expiry; when seeded sample paths have no uploaded file in Storage, `BatchPhotoView` displays unwashed organic farm produce images matched by product name alongside washed, polished **Store look** retail reference photos.
- **Farmer Photo Sharpness Check:** Added a client-side 2D canvas Laplacian variance filter in `FarmerPortalPage` before uploading photos, rejecting clearly blurry frames immediately with `"This photo is blurry. Please take it again in daylight."`.
- **Single Source of Truth:** Only `active`/`sold_out` batches with an `approved` Expectation Guide are rendered in Shop, Product detail, Basket, and Checkout (enforced in both RLS and client filtering).

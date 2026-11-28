export type AppRole = 'shopper' | 'farmer' | 'support' | 'admin';

export type ProduceCategory =
  | 'Root Vegetable'
  | 'Fruit Vegetable'
  | 'Leafy Green'
  | 'Vegetable'
  | 'Herb';

export type ProduceUnit = 'kg' | 'bunch';

export type BatchStatus = 'draft' | 'active' | 'published' | 'sold_out' | 'closed' | 'needs_attention';
export type GuideStatus = 'draft' | 'pending_review' | 'approved' | 'published' | 'superseded';
export type OrderStatus =
  | 'placed'
  | 'confirmed'
  | 'packed'
  | 'out_for_delivery'
  | 'delivered'
  | 'rejected'
  | 'cancelled';
export type RefundStatus = 'none' | 'requested' | 'approved' | 'declined';
export type DeliverySlot = '8 AM-12 PM' | '4 PM-8 PM';

export interface Profile {
  id: string;
  auth_user_id: string | null;
  full_name: string | null;
  role: AppRole;
  phone_redacted: string | null;
  phone?: string | null;
  phone_number?: string | null;
  mobile?: string | null;
  created_at: string;
}

export interface Farm {
  id: string;
  owner_profile_id: string;
  name: string;
  location: string | null;
  verification_status: 'verified' | 'pending';
  verification_reference: string | null;
  created_at: string;
}

export interface Product {
  id: string;
  name: string;
  category: ProduceCategory;
  unit: ProduceUnit;
  description: string | null;
  active: boolean;
}

export interface SupermarketStandard {
  id: string;
  product_id: string;
  standard_text: string;
  reference_source: string | null;
  reference_uri: string | null;
  version: string | null;
  active: boolean;
  approved_by: string | null;
}

export interface Batch {
  id: string;
  farm_id: string;
  product_id: string;
  batch_code: string;
  harvest_date: string;
  available_from: string | null;
  stock_qty: number;
  farmer_notes: string | null;
  status: BatchStatus;
  illustrative_data: boolean;
  price: number;
  created_at: string;
}

export interface BatchPhoto {
  id: string;
  batch_id: string;
  storage_path: string;
  caption: string | null;
  is_primary: boolean;
  photo_quality: 'good' | 'blurry' | 'insufficient';
  created_at: string;
}

export interface GuideContentJson {
  what_to_expect?: string[];
  looks_like?: string;
  freshness?: string;
  storage?: string;
  shelf_life_days?: number;
  what_to_know?: string;
  important_note?: string;
}

export interface ExpectationGuide {
  id: string;
  batch_id: string;
  version: number;
  status: GuideStatus;
  content_json: GuideContentJson;
  draft_text: string | null;
  comparison_summary: string | null;
  shelf_life_days: number | null;
  storage_instructions: string | null;
  generated_by_model: string | null;
  generated_at: string | null;
  approved_at: string | null;
  published_at: string | null;
  created_at: string;
  redraft_reason: string | null;
  previous_guide_id: string | null;
}

export interface BatchWithDetails extends Batch {
  product?: Product;
  farm?: Farm;
  photos?: BatchPhoto[];
  guides?: ExpectationGuide[];
  approved_guide?: ExpectationGuide;
  standard?: SupermarketStandard;
}

export interface Order {
  id: string;
  shopper_profile_id: string;
  status: OrderStatus;
  delivery_date: string | null;
  delivery_slot: DeliverySlot | null;
  delivery_area: string | null;
  delivery_fee: number;
  total_amount: number;
  guide_shown_at_checkout: string | null;
  rejection_reason: string | null;
  refund_status: RefundStatus;
  created_at: string;
  guide_exposure: 'baseline' | 'with_guide' | null;
  refund_amount: number | null;
  refund_reason: string | null;
  refund_decided_by: string | null;
  refund_decided_at: string | null;
}

export interface OrderItem {
  id: string;
  order_id: string;
  batch_id: string;
  quantity: number;
  unit_price: number;
  guide_shown: boolean;
  guide_id: string | null;
  created_at: string;
  batch?: BatchWithDetails;
  guide?: ExpectationGuide | null;
}

export interface OrderWithItems extends Order {
  items: OrderItem[];
}

export interface SupportConversation {
  id: string;
  shopper_profile_id: string;
  order_id: string | null;
  batch_id: string | null;
  status: 'open' | 'handed_off' | 'resolved';
  started_at: string;
  ended_at: string | null;
  shopper_rating: number | null;
  rating_comment: string | null;
}

export interface SupportMessage {
  id: string;
  conversation_id: string;
  sender_type: 'shopper' | 'assistant' | 'system';
  message_text_redacted: string;
  pii_detected: boolean;
  pii_types: string | null;
  model_used: string | null;
  source_line: string | null;
  created_at: string;
  response_latency_ms: number | null;
}

export interface SupportTicket {
  id: string;
  conversation_id: string | null;
  order_id: string | null;
  order_item_id: string | null;
  category: 'appearance' | 'delivery' | 'shelf_life' | 'refund' | 'other';
  reason: string | null;
  case_summary: string | null;
  issue_type: 'spoiled' | 'wrong_item' | 'missing_item' | 'other' | null;
  affected_quantity: number | null;
  delivery_photo_ref: string | null;
  status: 'open' | 'in_progress' | 'resolved';
  resolved_by: 'ai' | 'human' | null;
  response_time_seconds: number | null;
  resolution_time_seconds: number | null;
  created_at: string;
  assigned_to: string | null;
  resolved_at: string | null;
  resolution_notes: string | null;
}

export interface PolicyRow {
  id: string;
  policy_id: string;
  policy_type: string | null;
  policy_area: string | null;
  version: string | null;
  content_text: string;
  active: boolean;
  mapped_refund_rules: string | null;
}

export interface RefundRule {
  rule_id: string;
  area: string | null;
  rule: string;
  policy_ref: string | null;
}

export interface FaqRow {
  id: string;
  question: string;
  answer: string;
  category: string | null;
  active: boolean;
  source_reference: string | null;
}

export interface ShopperPreference {
  id: string;
  profile_id: string;
  location: string | null;
  produce_preferences: string | null;
  updated_at: string;
}

export interface Recommendation {
  id: string;
  profile_id: string;
  batch_id: string;
  reason: string | null;
  type: string;
  generated_at: string;
}

export interface PrivacyConsent {
  id: string;
  profile_id: string;
  consent_type: string;
  consent_status: 'accepted' | 'withdrawn';
  version: string;
  consented_at: string;
  withdrawn_at: string | null;
}

export interface MetricsReport {
  id: string;
  period_start: string | null;
  period_end: string | null;
  report_type: string | null;
  metrics_json: {
    orders: number;
    rejected_orders: number;
    appearance_rejections: number;
    appearance_rejection_rate_pct: number;
    support_tickets: number;
    appearance_tickets: number;
    appearance_tickets_per_100_orders: number;
    median_first_response_seconds: number | null;
    avg_shopper_rating: number | null;
    guide_views: number;
    checkout_guide_views: number;
    support_test_pass_rate: number | null;
  };
  insights_text: string | null;
  generated_by_model: string | null;
  created_at: string;
}

export interface PilotSurveyRow {
  id: string;
  shopper_profile_id: string | null;
  expectations_score: number;
  repeat_intent: number;
  satisfaction_rating: number;
  comments: string | null;
  survey_date: string | null;
}

export interface UnitEconomicsRow {
  scenario: string;
  order_value: number;
  farm_share: number;
  delivery_fee: number;
  platform_fee: number;
  support_cost: number;
  estimated_contribution: number;
  label: string;
}

export interface ScaleUpCostRow {
  phase: string;
  scope: string;
  estimated_monthly_cost: number;
  drivers: string;
  status: string;
}

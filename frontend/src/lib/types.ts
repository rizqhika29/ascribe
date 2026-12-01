export type Num = bigint | number | string;

export type Work = {
  work_id: string;
  creator: string;
  title: string;
  media_url: string;
  description: string;
  license_terms: string;
  allowed_uses: string;
  min_fee_wei: Num;
  attribution_required: boolean;
  derivatives_allowed: boolean;
  active: boolean;
  created_at: Num;
  licenses_granted: Num;
  earnings_wei: Num;
  version?: Num;
};

export type AppealEvidence = {
  url: string;
  note: string;
  submitted_at: Num;
};

export type TermsSnapshot = {
  title: string;
  media_url: string;
  description: string;
  license_terms: string;
  allowed_uses: string;
  min_fee_wei: Num;
  attribution_required: boolean;
  derivatives_allowed: boolean;
  work_version: Num;
  config_version: Num;
  platform_fee_bps: Num;
  review_fee_bps: Num;
  appeal_bond_bps: Num;
  appeal_window_secs: Num;
  fingerprint: string;
};

export type License = {
  license_id: string;
  work_id: string;
  licensee: string;
  use_summary: string;
  derivative_url: string;
  fee_wei: Num;
  status: string;
  decision: string;
  similarity_bps: Num;
  compliance_bps: Num;
  within_scope: boolean;
  attribution_ok: boolean;
  reasoning: string;
  required_fixes: string;
  created_at: Num;
  decided_at: Num;
  appeal_deadline: Num;
  appeal_by: string;
  appeal_by_creator: boolean;
  appeal_reason: string;
  appeal_evidence_url: string;
  appeal_bond_wei: Num;
  appeal_decision: string;
  appeal_bond_bps?: Num;
  appeal_window_secs?: Num;
  creator?: string;
  terms_snapshot?: TermsSnapshot;
  creator_evidence?: AppealEvidence;
  licensee_evidence?: AppealEvidence;
};

export type Stats = {
  works: Num;
  licenses: Num;
  escrowed_wei: Num;
  treasury_wei: Num;
  platform_fee_bps: Num;
  appeal_window_secs: Num;
};

export type Config = {
  owner: string;
  platform_fee_bps: Num;
  review_fee_bps: Num;
  appeal_bond_bps: Num;
  appeal_window_secs: Num;
  appeal_fallback_secs: Num;
  config_version?: Num;
};

export type Portfolio = {
  account: string;
  works: Work[];
  licenses: License[];
  credit_wei: Num;
};

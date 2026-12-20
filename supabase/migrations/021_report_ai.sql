-- AI report reader: tracks which reports were parsed. The Gemini key is stored in
-- site_private.app_settings('gemini_api_key'); the edge function site-report-ai reads
-- the report text and inserts PENDING progress suggestions for management approval.
alter table site.daily_reports add column if not exists ai_processed_at timestamptz;

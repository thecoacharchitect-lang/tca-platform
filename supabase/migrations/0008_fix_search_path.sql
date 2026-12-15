-- Supabase security advisor: give the updated_at trigger function a fixed search_path.
alter function tca.touch_updated_at() set search_path = tca, public;

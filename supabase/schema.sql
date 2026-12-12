-- エレメンタル・デュエル：セーブデータ用テーブル
-- Supabase の「SQL Editor」に貼り付けて「Run」を押してください。
create table if not exists public.game_state (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- 行レベルセキュリティを有効化し、ポリシーは作らない
-- → 一般公開キー（anon / publishable）からは読み書きできず、
--   サーバーが使う secret（service_role）キーだけがアクセスできる
alter table public.game_state enable row level security;
revoke all on public.game_state from anon, authenticated;
grant select, insert, update on public.game_state to service_role;

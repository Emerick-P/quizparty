-- Classée 12 questions de l'onglet Lore (server/lore.js, server/ranked/*). Ajouts seulement :
-- aucune donnée existante modifiée, sauf games_total (rempli une fois depuis les saisons déjà jouées).
-- À appliquer sur la prod AVANT de mettre le code en ligne (sinon les nouvelles colonnes manquent).

-- Sources permises : classée (ranked) et, plus tard, Boss du jour (boss)
alter table public.game_results drop constraint if exists game_results_source_check;
alter table public.game_results add constraint game_results_source_check check (source in ('party', 'daily', 'challenge', 'live', 'ranked', 'boss'));
alter table public.answers drop constraint if exists answers_source_check;
alter table public.answers add constraint answers_source_check check (source in ('party', 'daily', 'challenge', 'live', 'ranked', 'boss'));

-- Réponses : choix d'origine (ou nombre pour l'Estimation), Lore et incertitude du joueur au moment de répondre.
-- Servent aux adversaires simulés (temps et erreurs de vrais joueurs du même niveau) et aux fantômes.
alter table public.answers add column if not exists choice double precision;
alter table public.answers add column if not exists rating double precision;
alter table public.answers add column if not exists rd double precision;
create index if not exists answers_question_rating_idx on public.answers (question_key, rating);
create index if not exists answers_mode_time_idx on public.answers (mode, created_at desc);

-- Parties : série jouée, Lore d'avant, adversaires (type, cote, résultat du duel), part de réponses, suspecte
alter table public.game_results add column if not exists series_id text;
alter table public.game_results add column if not exists lore_before double precision;
alter table public.game_results add column if not exists rd_before double precision;
alter table public.game_results add column if not exists opponents jsonb;
alter table public.game_results add column if not exists answered int;
alter table public.game_results add column if not exists counted jsonb;              -- index des questions comptées (R8.6)
alter table public.game_results add column if not exists suspect boolean not null default false;
alter table public.game_results add column if not exists damage int;
create index if not exists game_results_series_idx on public.game_results (series_id) where series_id is not null;
create index if not exists game_results_source_idx on public.game_results (source, created_at desc);

-- Lore : parties de l'onglet qui ont compté, depuis toujours (placement en 10 parties)
alter table public.player_ratings add column if not exists games_total int not null default 0;
update public.player_ratings p set games_total = s.total
from (select user_id, sum(games)::int as total from public.player_ratings group by user_id) s
where s.user_id = p.user_id and p.games_total = 0;

-- Admin : retirer un compte des adversaires, des adversaires simulés et de la calibration (R9.4)
alter table public.profiles add column if not exists lore_excluded boolean not null default false;

-- Séries de la classée : suite figée de 12 questions (choix dans l'ordre d'origine)
create table if not exists public.ranked_series (
  id          text primary key,
  created_at  timestamptz not null default now(),
  for_user    uuid references auth.users (id) on delete set null, -- joueur pour qui elle a été créée
  level       double precision not null,      -- cote moyenne de ses questions à la création
  rounds      jsonb,                          -- manches figées (effacées 90 jours après la fermeture)
  keys        jsonb not null default '[]'::jsonb, -- clés des questions, dans l'ordre
  games       int not null default 0,         -- parties commencées
  closed_at   timestamptz,                    -- fermée (6 h, 50 parties, ou plafond)
  purged_at   timestamptz
);
create index if not exists ranked_series_open_idx on public.ranked_series (created_at) where closed_at is null;
alter table public.ranked_series enable row level security;

-- Calibration de nuit : une ligne par nuit, résumé lisible + recalages par tranche
create table if not exists public.lore_calibration (
  id          text primary key,               -- jour AAAA-MM-JJ (heure de Paris)
  created_at  timestamptz not null default now(),
  summary     text not null,
  alerts      jsonb not null default '[]'::jsonb,
  data        jsonb not null default '{}'::jsonb  -- tranches : rejeux, taux, recalage nuit et total, nuits de suite
);
alter table public.lore_calibration enable row level security;

grant select, insert, update, delete on public.ranked_series, public.lore_calibration to service_role;

-- 31 December 2026: the staff evaluation at the end of the round.
--
-- The Quality Lead runs one evaluation cycle: the lists of who rates whom are
-- built from the group assignments, each rater answers a short set of 1 to 5
-- questions with a comment under each, and one score out of 5 is worked out
-- per person from the system's numbers and the ratings (see
-- lib/domain/evaluation). Five new tables, all additive:
--   evaluation_cycles       the cycle, its settings (targets, bands the managers
--                           set, the Project Manager) and, once closed, the
--                           frozen results.
--   evaluation_assignments  who rates whom, with the relation (manager, worked
--                           with them, team), and the rater's overall comment
--                           and when they sent it.
--   evaluation_answers      one rating and comment per question per assignment.
--   evaluation_numbers      a system number a manager entered by hand (the ones
--                           the system cannot work out), with a note.
--   evaluation_decisions    what the Quality Lead decided for a person who has
--                           no system numbers.
-- Mirrors drizzle/0064.

create table if not exists public.evaluation_cycles (
  id text primary key,
  name text not null check (char_length(name) between 3 and 120),
  status text not null default 'Draft' check (status in ('Draft', 'Open', 'Closed')),
  config text,
  created_by text not null references public.users(id),
  created_at timestamptz not null default now(),
  opened_at timestamptz,
  closed_at timestamptz,
  results text
);

create table if not exists public.evaluation_assignments (
  id text primary key,
  cycle_id text not null references public.evaluation_cycles(id),
  ratee_id text not null references public.users(id),
  rater_id text not null references public.users(id),
  relation text not null check (relation in ('manager', 'worked_with', 'team')),
  ratee_class text not null check (ratee_class in ('coach', 'coordinator', 'supervisor', 'quality', 'lead')),
  overall_comment text check (overall_comment is null or char_length(overall_comment) <= 2000),
  submitted_at timestamptz,
  updated_at timestamptz,
  created_at timestamptz not null default now(),
  unique (cycle_id, ratee_id, rater_id)
);
create index if not exists evaluation_assignments_rater_idx on public.evaluation_assignments (rater_id, cycle_id);
create index if not exists evaluation_assignments_ratee_idx on public.evaluation_assignments (cycle_id, ratee_id);

create table if not exists public.evaluation_answers (
  id text primary key,
  assignment_id text not null references public.evaluation_assignments(id),
  question_key text not null check (char_length(question_key) between 3 and 60),
  rating integer check (rating is null or rating between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 1000),
  updated_at timestamptz not null default now(),
  unique (assignment_id, question_key)
);

create table if not exists public.evaluation_numbers (
  id text primary key,
  cycle_id text not null references public.evaluation_cycles(id),
  ratee_id text not null references public.users(id),
  metric_key text not null check (char_length(metric_key) between 3 and 60),
  value numeric(12,2) not null,
  note text check (note is null or char_length(note) <= 500),
  entered_by text not null references public.users(id),
  entered_at timestamptz not null default now(),
  unique (cycle_id, ratee_id, metric_key)
);

create table if not exists public.evaluation_decisions (
  id text primary key,
  cycle_id text not null references public.evaluation_cycles(id),
  ratee_id text not null references public.users(id),
  decision text not null check (decision in ('ratings_only', 'exclude')),
  note text check (note is null or char_length(note) <= 500),
  decided_by text not null references public.users(id),
  decided_at timestamptz not null default now(),
  unique (cycle_id, ratee_id)
);

alter table public.evaluation_cycles enable row level security;
alter table public.evaluation_assignments enable row level security;
alter table public.evaluation_answers enable row level security;
alter table public.evaluation_numbers enable row level security;
alter table public.evaluation_decisions enable row level security;
revoke all on table public.evaluation_cycles from anon, authenticated;
revoke all on table public.evaluation_assignments from anon, authenticated;
revoke all on table public.evaluation_answers from anon, authenticated;
revoke all on table public.evaluation_numbers from anon, authenticated;
revoke all on table public.evaluation_decisions from anon, authenticated;
-- No policy on any of them: /api/evaluation reads and writes these through the
-- service role after it has authorised the caller, and a rater only ever
-- receives their own answers.

comment on table public.evaluation_cycles is 'One staff evaluation cycle: its settings and, once closed, its frozen results.';
comment on table public.evaluation_assignments is 'Who rates whom in an evaluation cycle, and the rater''s overall comment and send time.';
comment on table public.evaluation_answers is 'A rater''s 1 to 5 rating and comment for one question about one person.';
comment on table public.evaluation_numbers is 'A system number a manager entered by hand, for the ones the system cannot work out.';
comment on table public.evaluation_decisions is 'What the Quality Lead decided for a person with no system numbers.';

-- ZenTask database schema (Supabase / Postgres)
-- Run this in the Supabase SQL Editor.

-- Vector search (pgvector) and HTTP calls from the database (pg_net)
create extension if not exists vector;
create extension if not exists pg_net;

-- Tables
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  priority text default 'medium'
    constraint tasks_priority_check check (priority in ('low', 'medium', 'high')),
  status text default 'pending'
    constraint tasks_status_check check (status in ('pending', 'in-progress', 'done')),
  created_at timestamptz not null default timezone('utc', now()),
  embedding vector(1536)
);

create table public.subtasks (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  status text default 'pending'
    constraint subtasks_status_check check (status in ('pending', 'done')),
  created_at timestamptz not null default timezone('utc', now())
);

-- Row Level Security
alter table public.tasks enable row level security;
alter table public.subtasks enable row level security;

create policy "Users can select their own tasks"
  on public.tasks for select
  using (auth.uid() = user_id);

create policy "Users can insert their own tasks"
  on public.tasks for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own tasks"
  on public.tasks for update
  using (auth.uid() = user_id);

create policy "Users can delete their own tasks"
  on public.tasks for delete
  using (auth.uid() = user_id);

create policy "Users can manage their own subtasks"
  on public.subtasks for all
  using (auth.uid() = user_id);

-- Similarity search used by the smart-search Edge Function.
-- Plain SQL function (not SECURITY DEFINER), so it runs as the caller and RLS applies.
create or replace function public.match_tasks(
  query_embedding vector,
  match_threshold double precision,
  match_count integer,
  p_user_id uuid
)
returns table (
  id uuid,
  title text,
  status text,
  priority text,
  similarity double precision
)
language sql
stable
as $function$
  select
    tasks.id,
    tasks.title,
    tasks.status,
    tasks.priority,
    1 - (tasks.embedding <=> query_embedding) as similarity
  from tasks
  where tasks.user_id = p_user_id
    and tasks.embedding is not null
    and 1 - (tasks.embedding <=> query_embedding) > match_threshold
  order by tasks.embedding <=> query_embedding
  limit match_count;
$function$;

-- Embedding trigger.
-- When a task is inserted or its title changes, handle_task_embed() posts the new row
-- to the embed-task Edge Function (via pg_net), which stores the embedding.
-- Replace <your-project-ref> with your own Supabase project reference.
create or replace function public.handle_task_embed()
returns trigger
language plpgsql
security definer
as $function$
begin
  perform net.http_post(
    url := 'https://<your-project-ref>.supabase.co/functions/v1/embed-task',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := json_build_object('record', row_to_json(NEW))::jsonb
  );
  return NEW;
end;
$function$;

create trigger on_task_created_or_updated
  after insert or update of title on public.tasks
  for each row execute function public.handle_task_embed();

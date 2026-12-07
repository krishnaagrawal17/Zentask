# ZenTask

A calm, minimal task manager built with React and Supabase, with AI-suggested subtasks and natural-language search.

![Dashboard](docs/dashboard.png)

## Features

- Email/password sign-up and login (Supabase Auth), with protected and public-only routes
- Create tasks with a priority (default `medium`); change priority or status (pending/done) inline; delete
- Subtasks per task, with their own done/delete controls
- "AI Subtasks" button on each task: calls a Supabase Edge Function (`generate-subtasks`, model `openai/gpt-4o-mini`) and shows suggestions
- Smart Search on the dashboard: calls a Supabase Edge Function (`smart-search`) that embeds your query with `openai/text-embedding-3-small`, runs the `match_tasks` database function, and lists your closest tasks by cosine similarity (top 5, similarity above 0.2)
- Task titles are embedded automatically: a database trigger fires when a task is created or its title changes, and the `embed-task` Edge Function stores a 1536-dimension vector in `tasks.embedding`
- Stats card showing completion percentage and a remaining-task count
- Profile page with avatar upload to Supabase Storage (`profile-pictures` bucket)
- Optimistic UI updates for status, priority and delete

## Tech stack

| Area | Choice |
|---|---|
| UI | React 19, React Router 7 |
| State | Zustand (`useAuthStore`, `useTaskStore`) |
| Styling | Tailwind CSS 3 (custom theme from the "Serene Productivity" design in `stitch_task_manager_dashboard_extracted/DESIGN.md`) |
| Backend | Supabase: Auth, Postgres with pgvector (`tasks`, `subtasks`), Storage, Edge Functions |
| Tooling | Vite 8, Oxlint |

## How it works

```
React (Vite SPA, zentask-app/)
 ├─ pages/        Login, Signup, Dashboard, Profile
 ├─ components/   AddTask, TaskList, TaskItem, StatsCard, Sidebar, Header, DailyInsight
 ├─ store/        Zustand stores talk to Supabase
 └─ lib/supabase.js  single Supabase client (URL + anon key)
        │
        ▼
Supabase
 ├─ Auth      session in useAuthStore; routes gate on it
 ├─ Postgres  tasks / subtasks with Row Level Security; tasks.embedding is a vector(1536);
 │            match_tasks() does the similarity search
 ├─ Storage   profile-pictures bucket
 └─ Edge Functions  generate-subtasks, smart-search (invoked via supabase.functions.invoke),
                    embed-task (stores the embedding for a task)
```

- `useAuthStore` loads the session and subscribes to auth changes; `ProtectedRoute` redirects unauthenticated users to `/login`.
- `useTaskStore` fetches the signed-in user's tasks and subtasks and writes changes back. Status/priority/delete update local state first, then the database. Adding a task waits for the server response so it has the real ID.
- AI features run server-side in Edge Functions, so the AI provider key is not in the frontend.

### Smart Search flow

1. The dashboard sends the search text to `smart-search`.
2. `smart-search` asks OpenRouter for an embedding of the text.
3. It calls the `match_tasks` database function with the signed-in user's session, so Row Level Security applies. The function filters on `user_id`, orders by cosine distance and returns the closest tasks.
4. Embeddings for tasks are kept up to date by the trigger `on_task_created_or_updated`, which runs `handle_task_embed()` after an insert or a title change. That function posts the new row to the `embed-task` Edge Function with `pg_net`, and `embed-task` stores the vector.

## Run locally

Requires Node.js 20.19+ or 22.12+ (Vite 8's requirement) and a Supabase project.

```bash
cd zentask-app
npm install
cp .env.example .env   # then fill in your values
npm run dev
```

Other scripts: `npm run build`, `npm run preview`, `npm run lint`.

| Variable | Required | Purpose |
|---|---|---|
| `VITE_SUPABASE_URL` | Yes | Your Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Yes | Supabase anon (public) key |

### Supabase setup

1. In `supabase/schema.sql`, replace `<your-project-ref>` in `handle_task_embed()` with your own project reference.
2. In the SQL Editor, run `supabase/schema.sql`. It creates the `tasks` and `subtasks` tables, enables Row Level Security with the policies, defines `match_tasks`, and adds the embedding trigger.
3. Create a public `profile-pictures` storage bucket (policies are described below).
4. Deploy the Edge Functions in `supabase/functions/`: `generate-subtasks`, `smart-search` and `embed-task`.5. Add an Edge Function secret named `OPENROUTER_API_KEY` with your OpenRouter key. Supabase supplies `SUPABASE_URL`, the anon key and the service role key to the functions itself.

Without the functions, the AI Subtasks and Smart Search buttons will fail; the rest of the app does not depend on them.

### Database schema

The full definitions are in [`supabase/schema.sql`](supabase/schema.sql).

| Table | Column | Type | Nullable | Default |
|---|---|---|---|---|
| `tasks` | `id` | uuid (primary key) | no | `gen_random_uuid()` |
| `tasks` | `user_id` | uuid, references `auth.users` | no | |
| `tasks` | `title` | text | no | |
| `tasks` | `priority` | text (`low`, `medium`, `high`) | yes | `medium` |
| `tasks` | `status` | text (`pending`, `in-progress`, `done`) | yes | `pending` |
| `tasks` | `created_at` | timestamptz | no | now (UTC) |
| `tasks` | `embedding` | vector(1536) | yes | |
| `subtasks` | `id` | uuid (primary key) | no | `gen_random_uuid()` |
| `subtasks` | `task_id` | uuid, references `tasks` | no | |
| `subtasks` | `user_id` | uuid, references `auth.users` | no | |
| `subtasks` | `title` | text | no | |
| `subtasks` | `status` | text (`pending`, `done`) | yes | `pending` |
| `subtasks` | `created_at` | timestamptz | no | now (UTC) |

Deleting a user deletes their tasks, and deleting a task deletes its subtasks (`ON DELETE CASCADE`).

Row Level Security is enabled on both tables. `subtasks` has one ALL policy ("Users can manage their own subtasks"); `tasks` has separate SELECT, INSERT, UPDATE and DELETE policies ("Users can ... their own tasks"). Every policy checks `auth.uid() = user_id`, so each user can only access their own rows.

`match_tasks(query_embedding, match_threshold, match_count, p_user_id)` is a plain SQL function (not `SECURITY DEFINER`), so it runs with the caller's permissions and Row Level Security still applies.

Avatars go in the `profile-pictures` storage bucket, which is public (the app uses `getPublicUrl`). Files are saved as `<user-id>/<timestamp>.<ext>`. The bucket has two policies: "Auth Uploads" (INSERT, `bucket_id = 'profile-pictures' AND auth.role() = 'authenticated'`, so only logged-in users can upload, but it does not restrict them to their own folder) and "Public Read Access" (SELECT). There are no UPDATE or DELETE policies, so old avatars are not replaced or removed.

The frontend never reads `tasks.embedding`; the `embed-task` Edge Function writes it and `match_tasks` reads it.

## Status and notes

- Work in progress; no tests in the repo.
- Not deployed. Runs locally only (see above).
- AI calls run in Supabase Edge Functions, so no AI provider key is in the frontend. Don't put one in a `VITE_` variable: it would be bundled into the browser.
- The "Daily Insight" card is a static quote and image, not generated.
- Dashboard failures for Smart Search currently show a browser `alert`.
- `stitch_task_manager_dashboard_extracted/` holds the original design export (`DESIGN.md`, `code.html`, `screen.png`) that the UI was based on.
- `zentask-app/README.md` is still the default Vite template text.

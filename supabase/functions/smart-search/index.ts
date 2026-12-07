import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.39.3";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { query, user_id } = await req.json();

    if (!query || !user_id) {
      return new Response('Missing query or user_id', { status: 400, headers: corsHeaders });
    }

    // Set these as secrets in Supabase (Edge Functions > Secrets)
    const openrouterKey = Deno.env.get('OPENROUTER_API_KEY');
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseKey = Deno.env.get('SUPABASE_ANON_KEY');

    if (!openrouterKey || !supabaseUrl || !supabaseKey) {
      throw new Error("Missing OPENROUTER_API_KEY, SUPABASE_URL or SUPABASE_ANON_KEY");
    }

    // Call OpenRouter for embeddings
    const response = await fetch("https://openrouter.ai/api/v1/embeddings", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${openrouterKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: "openai/text-embedding-3-small",
        input: query
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenRouter API error: ${errorText}`);
    }

    const data = await response.json();
    const embedding = data.data[0].embedding;

    // Use anon key + Auth header to respect RLS
    const authHeader = req.headers.get('Authorization');

    const supabase = createClient(supabaseUrl, supabaseKey, {
      global: { headers: { Authorization: authHeader } }
    });

    const { data: matchedTasks, error } = await supabase.rpc('match_tasks', {
      query_embedding: embedding,
      match_threshold: 0.2,
      match_count: 5,
      p_user_id: user_id
    });

    if (error) throw error;

    return new Response(JSON.stringify({ results: matchedTasks }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    });
  }
});

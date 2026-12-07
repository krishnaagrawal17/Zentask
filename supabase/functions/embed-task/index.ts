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
    const payload = await req.json();

    // Support both direct calls and database webhook payloads
    const id = payload.record?.id || payload.id;
    const title = payload.record?.title || payload.title;

    if (!id || !title) {
      return new Response('Missing id or title', { status: 400, headers: corsHeaders });
    }

    // Set these as secrets in Supabase (Edge Functions > Secrets)
    const openrouterKey = Deno.env.get('OPENROUTER_API_KEY');
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!openrouterKey || !supabaseUrl || !supabaseKey) {
      throw new Error("Missing OPENROUTER_API_KEY, SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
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
        input: title
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenRouter API error: ${errorText}`);
    }

    const data = await response.json();
    const embedding = data.data[0].embedding;

    // Save to Supabase using the service role
    const supabase = createClient(supabaseUrl, supabaseKey);

    const { error } = await supabase
      .from('tasks')
      .update({ embedding })
      .eq('id', id);

    if (error) throw error;

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    });
  }
});

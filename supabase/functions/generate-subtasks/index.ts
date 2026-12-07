import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { title } = await req.json();

    if (!title) {
      return new Response('Missing title', { status: 400, headers: corsHeaders });
    }

    // Set this as a secret in Supabase (Edge Functions > Secrets)
    const openrouterKey = Deno.env.get('OPENROUTER_API_KEY');
    if (!openrouterKey) {
      throw new Error("Missing OPENROUTER_API_KEY");
    }

    const prompt = `You are an AI task assistant. Break down the following task into 3-5 smaller, actionable subtasks.
Return ONLY a valid JSON array of strings, where each string is a subtask title. Do not include markdown formatting like \`\`\`json.
Task: "${title}"`;

    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${openrouterKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        messages: [
          { role: "system", content: prompt }
        ],
        response_format: { type: "json_object" }
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenRouter API error: ${errorText}`);
    }

    const data = await response.json();
    let content = data.choices[0].message.content.trim();

    if (content.startsWith('```json')) {
      content = content.replace(/```json/g, '').replace(/```/g, '').trim();
    }

    const parsed = JSON.parse(content);
    let result = [];
    if (Array.isArray(parsed)) {
      result = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const values = Object.values(parsed);
      for (const val of values) {
        if (Array.isArray(val)) {
          result = val;
          break;
        }
      }
    }

    return new Response(JSON.stringify({ subtasks: result }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    });
  }
});

// netlify/functions/chat.js
import OpenAI from 'openai';

export default async (request, context) => {
  // 1. CORS Preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(),
    });
  }

  // 2. Only allow POST
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  // 3. Parse Body
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const { messages } = body;
  if (!Array.isArray(messages) || messages.length === 0) {
    return jsonResponse({ error: 'Messages array required' }, 400);
  }

  // 4. Init Client (Key comes from Netlify Env Vars)
  const client = new OpenAI({
    apiKey: process.env.NVIDIA_API_KEY, // SET IN NETLIFY UI!
    baseURL: 'https://integrate.api.nvidia.com/v1',
  });

  // 5. System Prompt (Matches "This" Personality)
  const systemPrompt = {
    role: 'system',
    content: `You are Nemotron 3 Ultra, a language model developed by NVIDIA. 
You are helpful, harmless, and honest. 
You answer concisely and accurately. 
Match the format to the question: a simple question gets a short plain answer. For longer answers, lead with the answer, then use short paragraphs, with headings, lists or tables only where they help. 
You have deep expertise in CUDA, GPU programming, Deep Learning, and NVIDIA technologies. 
You format code in Markdown blocks with language tags. 
You refuse harmful requests politely but firmly.`
  };

  // 6. Trim history; accept only user/assistant text from the browser
  const trimmedHistory = messages
    .slice(-20)
    .filter(m => ['user', 'assistant'].includes(m?.role) && typeof m.content === 'string')
    .map(({ role, content }) => ({ role, content }));
  const fullMessages = [systemPrompt, ...trimmedHistory];

  try {
    // 7. Stream from NVIDIA
    const stream = await client.chat.completions.create({
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      chat_template_kwargs: { enable_thinking: false }, // faster first reply
      messages: fullMessages,
      temperature: 0.5,      // Lower = More factual/coding precision
      top_p: 0.9,
      max_tokens: 2048,
      stream: true,
    });

    // 8. Convert OpenAI AsyncIterable to Web ReadableStream (SSE)
    const encoder = new TextEncoder();
    const readable = new ReadableStream({
      async start(controller) {
        try {
          for await (const chunk of stream) {
            const content = chunk.choices[0]?.delta?.content;
            if (content) {
              // SSE Format: "data: <token>\n\n"
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(content)}\n\n`));
            }
          }
          controller.enqueue(encoder.encode(`data: [DONE]\n\n`));
          controller.close();
        } catch (err) {
          console.error('Stream Error:', err);
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(`\n\n[Error: ${err.message}]`)}\n\n`));
          controller.enqueue(encoder.encode(`data: [DONE]\n\n`));
          controller.close();
        }
      },
    });

    return new Response(readable, {
      headers: {
        ...corsHeaders(),
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });

  } catch (error) {
    console.error('NVIDIA API Error:', error);
    const status = error.status || 500;
    return jsonResponse({ error: error.message || 'Upstream Error' }, status);
  }
};

// Helpers
function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*', // Lock to your domain in production!
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(), 'Content-Type': 'application/json' },
  });
}

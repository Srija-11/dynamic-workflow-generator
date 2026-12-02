'use strict';
/*
 * Dynamic Workflow Generator - tiny Node server (no dependencies).
 *   GET  /api/health    -> { ok, llm, model }
 *   POST /api/generate  -> { workflow, source: 'llm' | 'rules', note }
 *   everything else     -> static files from ./public
 *
 * The API key is read from the environment (.env, never committed). Without a key the
 * server falls back to the rule-based generator in public/workflow-core.js.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const core = require('./public/workflow-core.js');

try {
  process.loadEnvFile(path.join(__dirname, '.env')); // Node >= 20.12; ignored if the file is missing
} catch (_) {
  /* no .env - fine */
}

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 3000;
const API_KEY = process.env.GEMINI_API_KEY || '';
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const PUBLIC_DIR = path.join(__dirname, 'public');
const SYSTEM_PROMPT = fs.readFileSync(path.join(__dirname, 'prompts', 'workflow-system-prompt.txt'), 'utf8');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req, limit = 200 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function extractJson(text) {
  const stripped = String(text).replace(/```(?:json)?/gi, '');
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('the model did not return JSON');
  return JSON.parse(stripped.slice(start, end + 1));
}

/** Natural-language understanding + workflow generation by the LLM. Swap this function to use another provider. */


async function generateWithLLM(prompt, current) {
  const userContent = current
    ? `Regenerate the following edited workflow.

STRICT REQUIREMENTS:
- CURRENT_WORKFLOW is the authoritative source.
- Preserve all existing step IDs.
- Preserve all step names, types, actors and descriptions.
- Preserve manually added steps.
- Do not restore deleted steps.
- Preserve existing dependencies and branch labels.
- Do not introduce additional steps.
- Return the complete workflow as valid JSON.

CURRENT_WORKFLOW:
${JSON.stringify(core.toExport(current), null, 2)}`
    : 'Business process description:\n' + prompt;

  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': API_KEY
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_PROMPT }]
        },
        contents: [{
          role: 'user',
          parts: [{ text: userContent }]
        }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1
        }
      }),
      signal: AbortSignal.timeout(60000)
    }
  );

  const data = await resp.json();

  if (!resp.ok) {
    throw new Error(
      data.error?.message || 'Gemini API HTTP ' + resp.status
    );
  }

  const text = (data.candidates?.[0]?.content?.parts || [])
    .map(p => p.text || '')
    .join('');

  let workflow = core.normalize(
    extractJson(text),
    { chainIfNoDeps: !current }
  );

  if (!workflow.steps.length) {
    throw new Error('The model returned no steps');
  }

  // Protect manual modifications during regeneration
  if (current) {
    const original = core.toExport(current);
    const generatedSteps = new Map(
      workflow.steps.map(step => [step.id, step])
    );

    workflow = core.normalize({
      ...workflow,
      title: original.title,
      steps: original.steps.map(step => ({
        ...(generatedSteps.get(step.id) || {}),
        ...step
      }))
    }, { chainIfNoDeps: false });
  }

  return workflow;
}



async function handleGenerate(req, res) {
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (_) {
    return sendJson(res, 400, { error: 'Request body must be valid JSON.' });
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const current = body.current && Array.isArray(body.current.steps) ? core.normalize(body.current) : null;
  if (!prompt && !current) return sendJson(res, 400, { error: 'Please describe a business process.' });
  if (prompt.length > 4000) return sendJson(res, 400, { error: 'The description is too long (max 4000 characters).' });

  let note = '';
  if (API_KEY) {
    try {
      const workflow = await generateWithLLM(prompt, current);
      return sendJson(res, 200, { workflow, source: 'llm', note: 'Generated by ' + MODEL + '.' });
    } catch (err) {
      console.error('[llm]', err.message);
      note = 'The LLM call failed (' + err.message + '). ';
    }
  }

  try {
    if (current) {
      return sendJson(res, 200, {
        workflow: current,
        source: 'rules',
        note: note + 'No LLM available, so your edits were kept and the diagram was re-rendered from them.',
      });
    }
    const workflow = core.generateFromPrompt(prompt);
    return sendJson(res, 200, {
      workflow,
      source: 'rules',
      note: note + 'Built with the offline rule-based generator. Add an GEMINI_API_KEY for full language understanding.',
    });
  } catch (err) {
    return sendJson(res, 422, { error: err.message });
  }
}

function serveStatic(pathname, res) {
  const rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 403, { error: 'Forbidden' });
  fs.readFile(file, (err, buf) => {
    if (err) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, llm: Boolean(API_KEY), model: API_KEY ? MODEL : null });
    }
    if (req.method === 'POST' && url.pathname === '/api/generate') return await handleGenerate(req, res);
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(url.pathname, res);
    return sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log('Dynamic Workflow Generator running at http://' + HOST + ':' + PORT);
  console.log(API_KEY ? 'LLM mode: ' + MODEL : 'No GEMINI_API_KEY set - using the rule-based generator.');
});

#!/usr/bin/env node
// Build guard for Drift Intelligence's zero-spend policy. Fails the build if a paid provider SDK,
// provider endpoint, provider key name, AI Gateway, or a legacy paid Drift route appears in the
// intelligence code, or if a paid model SDK is added to the frontend dependencies.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const scanDirs = ['src/intelligence', 'server/intelligence', 'functions/api/intelligence']
const FORBIDDEN = [
  [/\bopenai\b/i, 'OpenAI'],
  [/anthropic/i, 'Anthropic'],
  [/generativelanguage|googleapis\.com\/.*gemini|\bgemini\b/i, 'Gemini'],
  [/api\.groq|together\.(ai|xyz)|api\.mistral|cohere\.(ai|com)|openrouter|replicate\.com|fireworks\.ai|deepinfra/i, 'hosted inference provider'],
  [/gateway\.ai\.cloudflare|AI_GATEWAY|aig_/i, 'Cloudflare AI Gateway'],
  [/\/client\/v4\/accounts\/[^/]+\/ai\/run|api\.cloudflare\.com/i, 'Workers AI REST API (token routing)'],
  [/_API_KEY|API_TOKEN|Bearer\s/i, 'API key or token use'],
  [/\/api\/bots\/chat|\/api\/decision-brief/, 'legacy paid Drift AI route'],
  [/huggingface\.co\/(api\/)?inference|api-inference\.huggingface|router\.huggingface/i, 'Hugging Face hosted inference'],
]
const PAID_PACKAGES = /^(openai|@anthropic-ai\/.*|@google\/generative-ai|@google\/genai|ai|@ai-sdk\/.*|groq-sdk|cohere-ai|@mistralai\/.*|replicate|together-ai)$/

const problems = []
function walk(dir) {
  let entries
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) {
      const text = readFileSync(p, 'utf8')
      for (const [re, label] of FORBIDDEN) if (re.test(text)) problems.push(`${relative(root, p)}: ${label}`)
    }
  }
}
for (const d of scanDirs) walk(join(root, d))

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) if (PAID_PACKAGES.test(name)) problems.push(`package.json: paid model SDK "${name}"`)

if (problems.length) {
  console.error('Zero-spend check FAILED:\n  ' + problems.join('\n  '))
  process.exit(1)
}
console.log(`Zero-spend check passed (${scanDirs.join(', ')}; package.json).`)

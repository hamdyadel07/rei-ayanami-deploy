import fs from 'node:fs'

const OWNER = '201550516091'
const fail = (m) => { console.error('[patch] FAILED: ' + m); process.exit(1) }

let cfg = fs.readFileSync('config.js', 'utf8')
const re = /owners:\s*\[[^\]]*\]/
if (!re.test(cfg)) fail('owners block not found')
cfg = cfg.replace(re, "owners: [\n    '" + OWNER + "'\n  ]")
fs.writeFileSync('config.js', cfg)
cfg = fs.readFileSync('config.js', 'utf8')
if (!cfg.includes("'" + OWNER + "'")) fail('owner not written')
console.log('[patch] owners -> ' + cfg.match(re)[0].replace(/\s+/g, ' '))

if (fs.existsSync('units/owner/extractor.js')) {
  fs.rmSync('units/owner/extractor.js')
  console.log('[patch] removed view-once extractor unit')
} else {
  fail('extractor unit missing')
}

const stub = [
  '// patched: deleted-message reveal disabled',
  'export function cacheMessageForAntiDelete () {}',
  'export async function handleAntiDelete () { return true }',
  "export default { id: 'toggles.antidelete', disabled: true, category: 'group', actions: {} }",
  ''
].join('\n')
fs.writeFileSync('units/toggles/antidelete.js', stub)
if (!fs.readFileSync('units/toggles/antidelete.js', 'utf8').includes('handleAntiDelete')) fail('antidelete stub bad')
console.log('[patch] antidelete reveal disabled')

console.log('[patch] done')

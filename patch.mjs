import fs from 'node:fs'

const OWNER = '201550516091'
const fail = (m) => { console.error('[patch] FAILED: ' + m); process.exit(1) }

// 1) owners: only his number
let cfg = fs.readFileSync('config.js', 'utf8')
const re = /owners:\s*\[[^\]]*\]/
if (!re.test(cfg)) fail('owners block not found')
cfg = cfg.replace(re, "owners: [\n    '" + OWNER + "'\n  ]")
fs.writeFileSync('config.js', cfg)
cfg = fs.readFileSync('config.js', 'utf8')
if (!cfg.includes("'" + OWNER + "'")) fail('owner not written')
console.log('[patch] owners -> ' + cfg.match(re)[0].replace(/\s+/g, ' '))

// 2) drop the view-once extractor unit
if (fs.existsSync('units/owner/extractor.js')) {
  fs.rmSync('units/owner/extractor.js')
  console.log('[patch] removed view-once extractor unit')
} else {
  fail('extractor unit missing')
}

// 3) disable the deleted-message reveal (file must stay: dispatcher imports it)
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

// 4) socket.js: only ignore messages THIS bot sent, not every fromMe message
let sockSrc = fs.readFileSync('magi/socket.js', 'utf8')

const helperAnchor = 'export function attachSocketHelpers(sock, kernel) {'
if (!sockSrc.includes(helperAnchor)) fail('attachSocketHelpers anchor missing')
const helper = [
  'const BOT_SENT_IDS = new Set()',
  'function rememberBotSentId (id) {',
  '  if (!id) return',
  '  BOT_SENT_IDS.add(String(id))',
  '  if (BOT_SENT_IDS.size > 5000) {',
  '    const first = BOT_SENT_IDS.values().next().value',
  '    BOT_SENT_IDS.delete(first)',
  '  }',
  '}',
  'export function isBotSentId (id) {',
  '  return Boolean(id) && BOT_SENT_IDS.has(String(id))',
  '}',
  ''
].join('\n')
sockSrc = sockSrc.replace(helperAnchor, helper + '\n' + helperAnchor)

const sendAnchor = '  const originalSend = sock.sendMessage.bind(sock)'
if (!sockSrc.includes(sendAnchor)) fail('originalSend anchor missing')
sockSrc = sockSrc.replace(sendAnchor, [
  '  const rawSend = sock.sendMessage.bind(sock)',
  '  const originalSend = async function (...args) {',
  '    const res = await rawSend(...args)',
  '    if (res?.key?.id) rememberBotSentId(res.key.id)',
  '    return res',
  '  }'
].join('\n'))

const relayAnchor = '    const msgId = await originalRelay(jid, message, { ...opts, additionalNodes: nodes })'
if (!sockSrc.includes(relayAnchor)) fail('relayMessage anchor missing')
sockSrc = sockSrc.replace(relayAnchor, relayAnchor + '\n    rememberBotSentId(msgId || opts.messageId)')

const botFlagOld = [
  '    this.isBotMessage = Boolean(',
  '      this.fromMe &&',
  "      this.id?.startsWith('3EB0') &&",
  '      (this.id.length === 12 || this.id.length === 20 || this.id.length === 22)',
  '    )'
].join('\n')
if (!sockSrc.includes(botFlagOld)) fail('isBotMessage block not found')
sockSrc = sockSrc.replace(botFlagOld, '    this.isBotMessage = Boolean(this.fromMe && isBotSentId(this.id))')
fs.writeFileSync('magi/socket.js', sockSrc)
console.log('[patch] fromMe handling: only real bot sends are ignored now')

// 5) dispatcher.js: log what a sub-bot receives, so Render logs show inbound parsing
let disp = fs.readFileSync('magi/dispatcher.js', 'utf8')
const subAnchor = '  const envelope = sock.wrapMessage(effectiveRaw)'
if (!disp.includes(subAnchor)) fail('dispatcher envelope anchor missing')
disp = disp.replace(subAnchor, subAnchor +
  '\n  if (sock?.isSubUnit) console.log("[SUB-DBG] in chat=" + envelope.chat + " from=" + envelope.senderNumber + " fromMe=" + envelope.fromMe + " bot=" + envelope.isBotMessage + " ignored=" + isIgnoredMessageId(envelope.id) + " type=" + envelope.type + " len=" + String(envelope.text || "").length)')

const parseAnchor = '  const parsed = parseCommandInput(envelope.text, envelope.type, cfg)'
if (!disp.includes(parseAnchor)) fail('dispatcher parse anchor missing')
disp = disp.replace(parseAnchor, parseAnchor +
  '\n  if (isSubUnit) console.log("[SUB-DBG] parsed=" + (parsed ? parsed.rawCommand : "none"))')
fs.writeFileSync('magi/dispatcher.js', disp)
console.log('[patch] sub-unit debug logging added')

console.log('[patch] done')

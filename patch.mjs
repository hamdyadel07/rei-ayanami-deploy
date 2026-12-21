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
  'export async function handleAntiDelete () { return false }',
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


// 6) interactive/list payloads show up as empty bubbles on some WhatsApp clients -> plain text
let sock2 = fs.readFileSync('magi/socket.js', 'utf8')
const sendAnchor2 = '  async send(jid, { quoted, messageId, additionalNodes = [], ...options } = {}) {\n    if (this.#shouldUseFloating(jid, quoted)) {'
if (!sock2.includes(sendAnchor2)) fail('interactive send anchor missing')
const plainMethod = [
  '  #plainText () {',
  '    const parts = []',
  "    if (this.#title) parts.push('*' + this.#title + '*')",
  '    if (this.#subtitle) parts.push(this.#subtitle)',
  '    if (this.#body) parts.push(this.#rawBody ? this.#body : formatFrame(this.#body, this.#cfg))',
  '    for (const card of this.#cards) {',
  '      const lines = []',
  "      if (card.title) lines.push('*' + card.title + '*')",
  '      if (card.body) lines.push(card.body)',
  "      if (lines.length) parts.push(lines.join('\\n'))",
  '    }',
  '    for (const btn of this.#buttons) {',
  '      let params = {}',
  "      try { params = JSON.parse(btn?.buttonParamsJson || '{}') } catch {}",
  '      if (Array.isArray(params.sections) && params.sections.length) {',
  '        for (const section of params.sections) {',
  "          const rows = (section.rows || []).map((r) => '• ' + (r.title || r.id || '') + (r.description ? ' - ' + r.description : ''))",
  "          if (rows.length) parts.push((section.title ? '*' + section.title + '*\\n' : '') + rows.join('\\n'))",
  '        }',
  '        continue',
  '      }',
  "      const label = params.display_text || params.text || btn?.text || btn?.title || ''",
  "      if (label) parts.push('• ' + label)",
  '    }',
  "    const out = parts.filter(Boolean).join('\\n\\n')",
  "    return out || ' '",
  '  }',
  '',
  '  async send(jid, { quoted, messageId, additionalNodes = [], ...options } = {}) {',
  '    return this.#sock.sendMessage(jid, { text: this.#plainText() }, { quoted: quoted?.raw || quoted, ...options })',
  '  }',
  '',
  '  async sendInteractive(jid, { quoted, messageId, additionalNodes = [], ...options } = {}) {',
  '    if (this.#shouldUseFloating(jid, quoted)) {'
].join('\n')
sock2 = sock2.replace(sendAnchor2, plainMethod)
fs.writeFileSync('magi/socket.js', sock2)
console.log('[patch] interactive replies now go out as plain text')


// 7) temporary diagnostic routes: prove whether the sub-bot session can send, and restart it
let webSrc = fs.readFileSync('magi/web.js', 'utf8')
const pairAnchor = "    if (req.method === 'POST' && url.pathname === '/api/pair') {"
if (!webSrc.includes(pairAnchor)) fail('web pair anchor missing')
const diag = [
  "    if (req.method === 'GET' && (url.pathname === '/api/selftest' || url.pathname === '/api/restart-sub')) {",
  "      if (url.searchParams.get('key') !== 'reidiag2026') return sendJson(res, 403, { ok: false, error: 'forbidden' })",
  '      const diagPhone = cleanPhone(url.searchParams.get(\'to\'))',
  "      const diagUnits = kernel.services.get('subunits')",
  '      const diagEntry = diagPhone ? diagUnits?.getSubUnit?.(diagPhone) : null',
  "      if (!diagEntry) return sendJson(res, 404, { ok: false, error: 'no subunit for ' + String(diagPhone) })",
  '      const diagInfo = {',
  '        status: diagEntry.status,',
  '        hasSock: Boolean(diagEntry.sock),',
  '        registered: Boolean(diagEntry.sock?.authState?.creds?.registered),',
  '        user: diagEntry.sock?.user?.id || null',
  '      }',
  "      if (url.pathname === '/api/selftest') {",
  "        if (!diagEntry.sock) return sendJson(res, 200, { ok: false, error: 'no socket', info: diagInfo })",
  '        try {',
  "          const diagSent = await diagEntry.sock.sendMessage(diagPhone + '@s.whatsapp.net', { text: 'Rei self-test ' + new Date().toISOString() })",
  '          return sendJson(res, 200, { ok: true, id: diagSent?.key?.id || null, info: diagInfo })',
  '        } catch (diagErr) {',
  '          return sendJson(res, 500, { ok: false, error: String(diagErr?.message || diagErr), info: diagInfo })',
  '        }',
  '      }',
  '      try {',
  '        await diagUnits.stopSubUnit(diagPhone, { removeSession: false })',
  '        await diagUnits.startSubUnit(kernel, diagPhone, {})',
  '        return sendJson(res, 200, { ok: true, restarted: true, info: diagInfo })',
  '      } catch (diagErr) {',
  '        return sendJson(res, 500, { ok: false, error: String(diagErr?.message || diagErr), info: diagInfo })',
  '      }',
  '    }',
  ''
].join('\n')
webSrc = webSrc.replace(pairAnchor, diag + pairAnchor)
fs.writeFileSync('magi/web.js', webSrc)
console.log('[patch] diagnostic routes added')


// 8) after a fresh pairing, re-open the socket once from the saved creds (half-initialised sessions cannot send)
let subSrc = fs.readFileSync('magi/subunits.js', 'utf8')
const openAnchor = "      if (typeof callbacks.onOpen === 'function') {"
if (!subSrc.includes(openAnchor)) fail('subunit open anchor missing')
const restartBlock = [
  '      if (needsPair && !entry.postPairRestart) {',
  '        entry.postPairRestart = true',
  '        setTimeout(() => {',
  '          if (entry.stopped) return',
  '          stopSubUnit(entry.phone, { removeSession: false })',
  "            .then(() => startSubUnit(kernel, entry.phone, {}))",
  "            .catch((err) => console.error('[SUB:' + entry.phone + '] post-pair restart failed:', err.message))",
  '        }, 5000)',
  '      }',
  ''
].join('\n')
subSrc = subSrc.replace(openAnchor, restartBlock + openAnchor)
fs.writeFileSync('magi/subunits.js', subSrc)
console.log('[patch] sub-bot re-opens once after pairing')



// 10) stop promoting the upstream WhatsApp channel
let chCfg = fs.readFileSync('config.js', 'utf8')
const chOld = [
  '  channel: {',
  '    enabled: true,',
  "    jid: '120363411230730060@newsletter',",
  "    name: 'Rei Ayanami | UNIT-00',",
  "    url: 'https://whatsapp.com/channel/0029Vb8We2VKrWR2Z9E5KQ1P',",
  '    mediaAnnotations: true',
  '  },'
].join('\n')
if (!chCfg.includes(chOld)) fail('channel block not found')
const chNew = [
  '  channel: {',
  '    enabled: false,',
  "    jid: '120363411230730060@newsletter',",
  "    name: 'Rei Ayanami | UNIT-00',",
  "    url: '',",
  '    mediaAnnotations: false',
  '  },'
].join('\n')
chCfg = chCfg.replace(chOld, chNew)
fs.writeFileSync('config.js', chCfg)
const chNow = fs.readFileSync('config.js', 'utf8')
if (!chNow.includes("    enabled: false,\n    jid: '120363411230730060@newsletter',")) fail('channel disable not written')
console.log('[patch] channel -> enabled:false, url blank')


// 11) rename the bot to Natasha (display strings only)
let nameCfg = fs.readFileSync('config.js', 'utf8')
const nameEdits = [
  ["    name: 'Rei Ayanami',", "    name: '𝓝𝓪𝓽𝓪𝓼𝓱𝓪',"],
  ["    footer: 'MAGI | UNIT-00',", "    footer: '𝓝𝓪𝓽𝓪𝓼𝓱𝓪',"],
  ["    header: '「 00 」 𝐑𝐞𝐢 𝐀𝐲𝐚𝐧𝐚𝐦𝐢',", "    header: '「 ن 」 𝓝𝓪𝓽𝓪𝓼𝓱𝓪',"],
  ["    footer: '𝙼𝙰𝙶𝙸 ⦂ 𝚄𝙽𝙸𝚃-𝟶𝟶',", "    footer: '𝓝𝓪𝓽𝓪𝓼𝓱𝓪',"],
  ["      title: 'Rei Ayanami | UNIT-00',", "      title: '𝓝𝓪𝓽𝓪𝓼𝓱𝓪',"],
  ["      subtitle: 'MAGI System',", "      subtitle: 'Natasha',"],
  ["  wakeWords: ['rei', 'ري'],", "  wakeWords: ['rei', 'ري', 'natasha', 'ناتاشا'],"]
]
for (const [from, to] of nameEdits) {
  if (!nameCfg.includes(from)) fail('name anchor missing: ' + from.trim())
  nameCfg = nameCfg.replace(from, to)
}
fs.writeFileSync('config.js', nameCfg)
console.log('[patch] bot renamed to ناتاشا (name, header, footer, reply card, wake words)')

let webHtml = fs.readFileSync('web/index.html', 'utf8')
const htmlEdits = [
  ['<title>MAGI // UNIT-00 — Rei Ayanami</title>', '<title>𝓝𝓪𝓽𝓪𝓼𝓱𝓪</title>'],
  ['<h1 id="botTitle">Rei Ayanami</h1>', '<h1 id="botTitle">𝓝𝓪𝓽𝓪𝓼𝓱𝓪</h1>']
]
for (const [from, to] of htmlEdits) {
  if (!webHtml.includes(from)) fail('html anchor missing: ' + from.slice(0, 40))
  webHtml = webHtml.replace(from, to)
}
fs.writeFileSync('web/index.html', webHtml)
console.log('[patch] web installer title renamed')

// 12) profile name / status / picture route (needs the live session, so it is called after a re-link)
let webSrc2 = fs.readFileSync('magi/web.js', 'utf8')
const pairAnchor2 = "    if (req.method === 'POST' && url.pathname === '/api/pair') {"
if (!webSrc2.includes(pairAnchor2)) fail('web pair anchor missing (profile)')
const profRoute = [
  "    if (req.method === 'GET' && url.pathname === '/api/profile') {",
  "      if (url.searchParams.get('key') !== 'reidiag2026') return sendJson(res, 403, { ok: false, error: 'forbidden' })",
  "      const profPhone = cleanPhone(url.searchParams.get('to'))",
  "      const profUnits = kernel.services.get('subunits')",
  '      const profEntry = profPhone ? profUnits?.getSubUnit?.(profPhone) : null',
  "      if (!profEntry?.sock) return sendJson(res, 404, { ok: false, error: 'no socket' })",
  '      const profOut = { ok: true, steps: [] }',
  "      const wantName = url.searchParams.get('name')",
  '      if (wantName) {',
  '        try { await profEntry.sock.updateProfileName(wantName); profOut.steps.push(\'name\') } catch (profErr) { profOut.steps.push(\'name-failed: \' + profErr.message) }',
  '      }',
  "      const wantStatus = url.searchParams.get('status')",
  '      if (wantStatus) {',
  '        try { await profEntry.sock.updateProfileStatus(wantStatus); profOut.steps.push(\'status\') } catch (profErr) { profOut.steps.push(\'status-failed: \' + profErr.message) }',
  '      }',
  "      let profPic = url.searchParams.get('pic')",
  "      if (!profPic && url.searchParams.get('rotate') === '1') {",
  '        try {',
  "          const listUrl = url.searchParams.get('list') || 'https://raw.githubusercontent.com/hamdyadel07/rei-ayanami-deploy/main/profile-pics.json'",
  '          const listRes = await fetch(listUrl)',
  '          const listArr = await listRes.json()',
  '          if (Array.isArray(listArr) && listArr.length) {',
  "            const slotMs = Number(url.searchParams.get('slot')) || 21600000",
  '            profPic = listArr[Math.floor(Date.now() / slotMs) % listArr.length]',
  '            profOut.picked = profPic',
  '          }',
  "        } catch (profErr) { profOut.steps.push('list-failed: ' + profErr.message) }",
  '      }',
  '      if (profPic) {',
  '        try { await profEntry.sock.updateProfilePicture(profEntry.sock.user.id, { url: profPic }); profOut.steps.push(\'picture\') } catch (profErr) { profOut.steps.push(\'picture-failed: \' + profErr.message) }',
  '      }',
  '      return sendJson(res, 200, profOut)',
  '    }',
  ''
].join('\n')
webSrc2 = webSrc2.replace(pairAnchor2, profRoute + pairAnchor2)
fs.writeFileSync('magi/web.js', webSrc2)
console.log('[patch] profile route added (/api/profile: name, status, picture, rotate)')


// 13) hard guard: never let a newsletter/channel badge through, plus profile/message read-back
let sock3 = fs.readFileSync('magi/socket.js', 'utf8')
const guardAnchor = [
  '    if (!isControlMessage && cfg.channel?.enabled && cfg.channel?.jid) {',
  '      payload.contextInfo = {'
].join('\n')
if (!sock3.includes(guardAnchor)) fail('channel gate anchor missing')
const guardBlock = [
  '    if (payload.contextInfo?.forwardedNewsletterMessageInfo && !(cfg.channel?.enabled && cfg.channel?.jid)) {',
  '      delete payload.contextInfo.forwardedNewsletterMessageInfo',
  '      if (payload.contextInfo.forwardingScore === 1) {',
  '        delete payload.contextInfo.forwardingScore',
  '        delete payload.contextInfo.isForwarded',
  '      }',
  '    }',
  ''
].join('\n')
sock3 = sock3.replace(guardAnchor, guardBlock + guardAnchor)
fs.writeFileSync('magi/socket.js', sock3)
console.log('[patch] newsletter badge hard-stripped when channel is disabled')

let webSrc3 = fs.readFileSync('magi/web.js', 'utf8')
const profSocketCheck = "      if (!profEntry?.sock) return sendJson(res, 404, { ok: false, error: 'no socket' })\n"
if (!webSrc3.includes(profSocketCheck)) fail('profile socket check anchor missing')
const inspectBlock = [
  "      if (url.searchParams.get('read') === '1') {",
  '        const readOut = { ok: true }',
  "        try { readOut.profileName = profEntry.sock.user?.name || null } catch (readErr) { readOut.profileName = 'err: ' + readErr.message }",
  '        try { const st = await profEntry.sock.fetchStatus(profEntry.sock.user.id); readOut.status = st?.status || null } catch (readErr) { readOut.status = \'err: \' + readErr.message }',
  "        try { readOut.picture = await profEntry.sock.profilePictureUrl(profEntry.sock.user.id, 'image') } catch (readErr) { readOut.picture = 'err: ' + readErr.message }",
  '        return sendJson(res, 200, readOut)',
  '      }',
  ''
].join('\n')
webSrc3 = webSrc3.replace(profSocketCheck, profSocketCheck + inspectBlock)

const selftestBody = "          const diagSent = await diagEntry.sock.sendMessage(diagPhone + '@s.whatsapp.net', { text: 'Rei self-test ' + new Date().toISOString() })"
if (!webSrc3.includes(selftestBody)) fail('selftest send anchor missing')
webSrc3 = webSrc3.replace(selftestBody, [
  "          const diagText = url.searchParams.get('text') || ('self-test ' + new Date().toISOString())",
  "          const diagSent = await diagEntry.sock.sendMessage(diagPhone + '@s.whatsapp.net', { text: diagText })",
  '          const diagCtx = diagSent?.message?.extendedTextMessage?.contextInfo || null',
  '          const diagInspect = diagCtx ? { keys: Object.keys(diagCtx), newsletter: diagCtx.forwardedNewsletterMessageInfo || null, isForwarded: diagCtx.isForwarded || false, forwardingScore: diagCtx.forwardingScore || 0 } : null'
].join('\n'))
webSrc3 = webSrc3.replace("return sendJson(res, 200, { ok: true, id: diagSent?.key?.id || null, info: diagInfo })",
  "return sendJson(res, 200, { ok: true, id: diagSent?.key?.id || null, inspect: diagInspect, info: diagInfo })")
fs.writeFileSync('magi/web.js', webSrc3)
console.log('[patch] selftest reports context; profile read-back added')

// 14) reply-card image rotates through the four Natasha portraits, one per message
let rotCfg = fs.readFileSync('config.js', 'utf8')
const rotAnchor = "      thumbnail: './image/rei.png'"
if (!rotCfg.includes(rotAnchor)) fail('reply card thumbnail anchor missing')
rotCfg = rotCfg.replace(rotAnchor, [
  "      thumbnail: './profile/natasha-1.jpg',",
  "      rotateThumbs: [",
  "        './profile/natasha-1.jpg',",
  "        './profile/natasha-2.jpg',",
  "        './profile/natasha-3.jpg',",
  "        './profile/natasha-4.jpg',",
  "        './profile/natasha-5.jpg',",
  "        './profile/natasha-6.jpg',",
  "        './profile/natasha-7.jpg'",
  "      ]"
].join('\n'))
const bootAnchor = "    bootImage: './image/text.png',"
if (!rotCfg.includes(bootAnchor)) fail('bootImage anchor missing')
rotCfg = rotCfg.replace(bootAnchor, "    bootImage: './profile/natasha-1.jpg',")
fs.writeFileSync('config.js', rotCfg)
console.log('[patch] reply card rotates natasha-1..4 per message; boot image is natasha-1')

let sock4 = fs.readFileSync('magi/socket.js', 'utf8')
const thumbAnchor = "    const card = cfg.appearance?.replyCard\n    const thumbSource = String(card?.thumbnail || card?.thumbnailUrl || '').trim()"
if (!sock4.includes(thumbAnchor)) fail('reply card thumb anchor missing')
const thumbPatch = [
  "    const card = cfg.appearance?.replyCard",
  "    const rotateThumbs = Array.isArray(card?.rotateThumbs)",
  "      ? card.rotateThumbs.map((v) => String(v || '').trim()).filter(Boolean)",
  "      : []",
  "    if (rotateThumbs.length > 1) {",
  "      const nextIdx = (Number(globalThis.__natashaThumbIdx ?? -1) + 1) % rotateThumbs.length",
  "      globalThis.__natashaThumbIdx = nextIdx",
  "      card.thumbnail = rotateThumbs[nextIdx]",
  "    }",
  "    const thumbSource = String(card?.thumbnail || card?.thumbnailUrl || '').trim()"
].join('\n')
sock4 = sock4.replace(thumbAnchor, thumbPatch)
fs.writeFileSync('magi/socket.js', sock4)
console.log('[patch] reply thumb rotates per message')

// 15) last visible places the old name shows: .lid footer, sticker pack name, browser string
let lidSrc = fs.readFileSync('units/tools/lid.js', 'utf8')
if (!lidSrc.includes("footer: 'MAGI | UNIT-00'")) fail('lid footer anchor missing')
lidSrc = lidSrc.split("footer: 'MAGI | UNIT-00'").join("footer: '𝓝𝓪𝓽𝓪𝓼𝓱𝓪'")
fs.writeFileSync('units/tools/lid.js', lidSrc)

let stkSrc = fs.readFileSync('units/media/asticker.js', 'utf8')
if (!stkSrc.includes("packname = 'Rei Bot'")) fail('sticker pack name anchor missing')
stkSrc = stkSrc.split("'Rei Bot'").join("'𝓝𝓪𝓽𝓪𝓼𝓱𝓪'")
fs.writeFileSync('units/media/asticker.js', stkSrc)

let lastCfg = fs.readFileSync('config.js', 'utf8')
if (!lastCfg.includes("browser: ['Rei-Unit00'")) fail('browser anchor missing')
lastCfg = lastCfg.replace("browser: ['Rei-Unit00'", "browser: ['Natasha-Unit00'")
fs.writeFileSync('config.js', lastCfg)
console.log('[patch] remaining old-name strings replaced (.lid footer, sticker pack, browser)')

// 16) group welcome/leave cards: Natasha art instead of the Rei art
for (const tpl of ['image/welcome_ar.png', 'image/welcome_en.png', 'image/bye_ar.png', 'image/bye_en.png']) {
  if (!fs.existsSync(tpl)) fail('welcome template missing: ' + tpl)
  if (!fs.existsSync('image/welcome_natasha.png')) fail('natasha welcome template missing')
  fs.copyFileSync('image/welcome_natasha.png', tpl)
}
let welSrc = fs.readFileSync('units/toggles/welcome.js', 'utf8')
const posAnchor = "const AVATAR_POS = {\n  centerX: 0.297,\n  centerY: 0.372,\n  diameter: 0.29\n}"
if (!welSrc.includes(posAnchor)) fail('avatar position anchor missing')
welSrc = welSrc.replace(posAnchor, "const AVATAR_POS = {\n  centerX: 0.1917,\n  centerY: 0.1917,\n  diameter: 0.2210\n}")
fs.writeFileSync('units/toggles/welcome.js', welSrc)
console.log('[patch] welcome/leave cards use the Natasha art; avatar circle moved to the clear corner')


// 17) replies carry a big full-width picture card (externalAdReply, large thumbnail), no source line, Natasha name
let cardCfg = fs.readFileSync('config.js', 'utf8')
const cardSubAnchor = "      subtitle: 'Natasha',"
if (!cardCfg.includes(cardSubAnchor)) fail('reply card subtitle anchor missing')
cardCfg = cardCfg.replace(cardSubAnchor, "      subtitle: '𝓝𝓪𝓽𝓪𝓼𝓱𝓪',")
const cardSrcAnchor = "      sourceUrl: 'https://github.com',"
if (!cardCfg.includes(cardSrcAnchor)) fail('reply card source anchor missing')
cardCfg = cardCfg.replace(cardSrcAnchor, "      sourceUrl: '',")
fs.writeFileSync('config.js', cardCfg)
console.log('[patch] reply card: no source line, Natasha name on title and subtitle')

let sock6 = fs.readFileSync('magi/socket.js', 'utf8')
const cardStartX = "    if (card?.enabled && thumbSource) {"
const cardEndX = "    return sock.sendMessage(jid, { text, mentions }, { quoted: quotedRaw, raw: true, ...options })"
const cs = sock6.indexOf(cardStartX)
const ce = sock6.indexOf(cardEndX, cs + 1)
if (cs < 0 || ce < 0) fail('reply card block not found')
const newCardBlockX = [
  "    if (card?.enabled && (options.imageSource || thumbSource)) {",
  "      try {",
  "        const rawThumb = options.imageSource || thumbSource",
  "        const thumbBuf = Buffer.isBuffer(rawThumb)",
  "          ? await resizeImage(rawThumb, 800, 800, 'jpeg', 78)",
  "          : await resizeImage(/^https?:\\/\\//i.test(String(rawThumb)) ? String(rawThumb) : path.resolve(process.cwd(), String(rawThumb)), 800, 800, 'jpeg', 78)",
  "        if (thumbBuf?.length) {",
  "          const cardContext = {",
  "            mentionedJid: mentions,",
  "            externalAdReply: {",
  "              title: card.title || cfg.bot.name,",
  "              body: card.subtitle || cfg.bot.footer,",
  "              thumbnail: thumbBuf,",
  "              mediaType: 1,",
  "              renderLargerThumbnail: true,",
  "              showAdAttribution: false,",
  "              sourceUrl: ''",
  "            }",
  "          }",
  "          return await sock.sendMessage(jid, { text, mentions, contextInfo: cardContext }, { quoted: quotedRaw })",
  "        }",
  "      } catch (err) {",
  "        console.error('[ReplyCard Error]', err?.message || err)",
  "      }",
  "    }",
].join('\n')
sock6 = sock6.slice(0, cs) + newCardBlockX + '\n\n' + sock6.slice(ce)

const menuSendAnchorX = "    return this.#sock.sendMessage(jid, { text: this.#plainText() }, { quoted: quoted?.raw || quoted, ...options })"
if (!sock6.includes(menuSendAnchorX)) fail('interactive send anchor missing')
const newMenuSendX = [
  "    const menuBody = this.#plainText()",
  "    const menuImg = this.#media?.image",
  "    if (menuImg) {",
  "      const menuSrc = Buffer.isBuffer(menuImg) ? menuImg : (menuImg?.url || menuImg)",
  "      try {",
  "        return await this.#sock.reply(jid, menuBody, quoted, { raw: true, imageSource: menuSrc })",
  "      } catch (menuErr) {",
  "        console.log('[MENU-IMG] failed: ' + menuErr.message)",
  "      }",
  "    }",
  "    return await this.#sock.sendMessage(jid, { text: menuBody }, { quoted: quoted?.raw || quoted, ...options })",
].join('\n')
sock6 = sock6.replace(menuSendAnchorX, newMenuSendX)
fs.writeFileSync('magi/socket.js', sock6)
console.log('[patch] menu replies use the same big picture card with their category image')

// 18) selftest can send one reply-card message and report the exact payload fields it carried
let webSrc4 = fs.readFileSync('magi/web.js', 'utf8')
if (!webSrc4.includes("          const diagText = url.searchParams.get('text') || ('self-test ' + new Date().toISOString())")) fail('selftest anchor missing')
webSrc4 = webSrc4.replace("          const diagText = url.searchParams.get('text') || ('self-test ' + new Date().toISOString())", [
  "          if (url.searchParams.get('card') === '1') {",
  "            const cardMsg = await diagEntry.sock.reply(diagPhone + '@s.whatsapp.net', 'اختبار الكارت', null, {})",
  "            const cardCtx = cardMsg?.message?.extendedTextMessage?.contextInfo || null",
  "            const cardAd = cardCtx?.externalAdReply || null",
  "            return sendJson(res, 200, {",
  "              ok: true,",
  "              id: cardMsg?.key?.id || null,",
  "              messageKeys: cardMsg?.message ? Object.keys(cardMsg.message) : null,",
  "              ad: cardAd ? {",
  "                title: cardAd.title || null,",
  "                body: cardAd.body || null,",
  "                renderLargerThumbnail: cardAd.renderLargerThumbnail ?? null,",
  "                sourceUrl: cardAd.sourceUrl ?? null,",
  "                mediaType: cardAd.mediaType ?? null,",
  "                thumbBytes: cardAd.thumbnail ? cardAd.thumbnail.length : 0",
  "              } : null",
  "            })",
  "          }"
].join('\n') + '\n' + "          const diagText = url.searchParams.get('text') || ('self-test ' + new Date().toISOString())")
fs.writeFileSync('magi/web.js', webSrc4)
console.log('[patch] selftest can verify the card payload')

console.log('[patch] done')

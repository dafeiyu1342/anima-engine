// src/core/web.test.js
// 搜索 + 受保护的下载（移植自虚穹枢 web.js，再按实测收紧）。
// 全部用假网络（_fake-web.js），不连网。真实网络的验证见 docs/gap-analysis.md 第十七节。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  searchWeb, tavilySearch, parseBing, unwrapBing, genericResults, terms, relevance, MIN_RELEVANCE,
  guardedGet, assertPublic, fetchImageBytes, readBody, withTimeout, decodeEntities, stripTags,
} from './web.js'
import { router, resp, bingPage, so360Page, publicLookup } from './_fake-web.js'

const never = () => new Promise(() => {})
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

// ---------- 解析 ----------

test('parseBing：标题、链接、摘要；实体解码；没有 h2 链接的条目跳过；没有结果就是空数组', () => {
  const html = bingPage([
    { title: '北京天气预报 &amp; 7 天', url: 'https://www.weather.com.cn/a?x=1&amp;y=2', snippet: '今天&nbsp;晴<b>转</b>多云' },
    { title: '第二条', url: 'https://b.example.com/', snippet: '' },
  ]) + '<li class="b_algo"><div>没有标题链接</div></li>'
  const r = parseBing(html)
  assert.equal(r.length, 2)
  assert.deepEqual(r[0], { url: 'https://www.weather.com.cn/a?x=1&y=2', title: '北京天气预报 & 7 天', snippet: '今天 晴转多云' })
  assert.equal(r[1].snippet, '')
  assert.deepEqual(parseBing('<html>没有结果</html>'), [])
  assert.deepEqual(parseBing(''), [])
  assert.deepEqual(parseBing(null), [])
})

test('unwrapBing：必应的跳转链接（u=a1+base64url）拆出真网址；别的链接 / 坏数据原样返回', () => {
  const real = 'https://www.python.org/downloads/?a=1&b=2'
  const wrapped = `https://www.bing.com/ck/a?!&&p=abc&u=a1${Buffer.from(real).toString('base64url')}&ntb=1`
  assert.equal(unwrapBing(wrapped), real)
  assert.equal(parseBing(bingPage([{ title: '下载', url: wrapped.replace(/&/g, '&amp;') }]))[0].url, real, '解析时也拆')
  assert.equal(unwrapBing('https://example.com/?u=a1abc'), 'https://example.com/?u=a1abc', '不是必应的不拆')
  assert.equal(unwrapBing('https://www.bing.com/ck/a?u=zzzz'), 'https://www.bing.com/ck/a?u=zzzz', '不是 a1 开头不拆')
  assert.equal(unwrapBing('不是网址'), '不是网址')
})

test('genericResults（360 等）：跳转包装拆开拿真地址；自家域名、太短的标题、重复的不要；链接后面那段字当摘要', () => {
  const html = so360Page([
    { title: '带鱼汤的做法用料：带鱼适量', url: 'https://www.xiangha.com/caipu/1/', snippet: '香哈菜谱 详细步骤' },
    { title: '西红柿鱼汤粉的做法', url: 'https://www.xiangha.com/caipu/2/', snippet: '' },
    { title: '带鱼汤的做法用料：带鱼适量', url: 'https://www.xiangha.com/caipu/1/', snippet: '重复' },
    { title: '太短', url: 'https://short.example.com/' },
  ]) + '<a href="https://m.so.com/s?q=x&pn=2">下一页翻页链接</a><a href="/relative">相对路径的站内链接</a>'
  const r = genericResults(html, 'https://m.so.com/', /(^|\.)(m\.so\.com|so\.com)$/i)
  assert.deepEqual(r.map((x) => x.url), ['https://www.xiangha.com/caipu/1/', 'https://www.xiangha.com/caipu/2/'])
  assert.match(r[0].snippet, /香哈菜谱/)
})

test('decodeEntities / stripTags：数字实体、十六进制、未知实体原样、坏实体不崩', () => {
  assert.equal(decodeEntities('&#20320;&#x597d;&amp;&unknown;&#99999999999;'), '你好&&unknown;&#99999999999;')
  assert.equal(stripTags('<p>a  <b>b</b>\n c</p>'), 'a b c')
})

// ---------- 相关性 ----------

test('terms：疑问词 / 虚词当断点去掉；单个汉字不当词；英文虚词去掉', () => {
  assert.deepEqual(terms('鱼汤怎么做'), ['鱼汤'], '「怎么」「做」不是证据')
  assert.deepEqual(terms('北京天气'), ['北京', '京天', '天气'])
  assert.deepEqual(terms('如何做红烧肉'), ['做红', '红烧', '烧肉'])
  assert.deepEqual(terms('how to make fish soup'), ['make', 'fish', 'soup'], 'how / to 不当词')
  assert.deepEqual(terms('python asyncio tutorial'), ['python', 'asyncio', 'tutorial'])
  assert.deepEqual(terms('怎么'), [], '只有虚词：没有可比的词')
  assert.deepEqual(terms('猫'), ['猫'], '整句话只剩一个字才用它')
  assert.deepEqual(terms('鱼 site:zhihu.com'), ['鱼'], 'site: 不当词')
  assert.deepEqual(terms('iPhone 15'), ['iphone', '15'], '数字单独也算')
  assert.deepEqual(terms(''), [])
})

test('relevance：出现了几成搜索词；没有可比的词就当沾边（不凭空丢结果）', () => {
  assert.equal(relevance(['鱼汤', '做法'], '鱼汤的家常做法'), 1)
  assert.equal(relevance(['鱼汤', '做法'], '鱼汤好喝'), 0.5)
  assert.equal(relevance(['鱼汤', '做法'], '剪映怎么导出'), 0)
  assert.equal(relevance([], '什么都行'), 1)
  assert.equal(MIN_RELEVANCE, 0.5)
})

// ---------- 搜索：引擎链 ----------

const GOOD = [{ title: '鱼汤的家常做法', url: 'https://r.example.com/1', snippet: '鱼汤要小火慢炖' }, { title: '鲫鱼汤怎么做才白', url: 'https://r.example.com/2', snippet: '鱼汤奶白' }]
// 实测：必应对中文做菜类查询会给机器塞完全无关的页面，标题里还含「怎么」
const GARBAGE = [{ title: '电脑版剪映怎么导出某一帧画面', url: 'https://g.example.com/1', snippet: '剪映教程' }, { title: 'TIM — 腾讯办公', url: 'https://g.example.com/2', snippet: '下载' }, { title: '求剪映最新版本怎么装', url: 'https://g.example.com/3', snippet: '' }]
const opts = (fetchFn, extra = {}) => ({ fetchFn, lookup: publicLookup, ...extra })

test('没有 Tavily 密钥：用必应，结果过相关性检查', async () => {
  const f = router([['cn.bing.com', () => resp({ body: bingPage(GOOD) })]])
  const r = await searchWeb('鱼汤怎么做', opts(f))
  assert.equal(r.provider, 'free')
  assert.equal(r.engine, '必应')
  assert.equal(r.reached, true)
  assert.deepEqual(r.results.map((x) => x.url), ['https://r.example.com/1', 'https://r.example.com/2'])
  assert.equal(f.calls.length, 1)
  assert.match(f.calls[0].url, /q=%E9%B1%BC%E6%B1%A4/, '查询词编码进网址')
  assert.match(f.calls[0].init.headers['user-agent'], /compatible; Lianxi/, '诚实的 UA，不冒充浏览器')
})

test('必应塞无关页面（实测会）：整家丢弃，不当结果交出去；再试 360，360 给得出就用 360', async () => {
  const f = router([['cn.bing.com', () => resp({ body: bingPage(GARBAGE) })], ['m.so.com', () => resp({ body: so360Page(GOOD) })]])
  const r = await searchWeb('鱼汤怎么做', opts(f))
  assert.equal(r.engine, '360')
  assert.deepEqual(r.results.map((x) => x.url), ['https://r.example.com/1', 'https://r.example.com/2'])
  assert.deepEqual(r.skipped, ['必应给的结果不沾边（已丢弃）'])
})

test('两家都给不出相关的：老实返回空 + 原因，不返回垃圾；reached 为 true（连上了，只是没有）', async () => {
  const f = router([['cn.bing.com', () => resp({ body: bingPage(GARBAGE) })], ['m.so.com', () => resp({ body: so360Page(GARBAGE) })]])
  const r = await searchWeb('how to make fish soup', opts(f))
  assert.deepEqual(r.results, [])
  assert.equal(r.reached, true)
  assert.equal(r.engine, null)
  assert.match(r.note, /^没有找到相关结果/)
  assert.equal(r.skipped.length, 2)
})

test('相关性按「至少一半的搜索词」：只沾到一个词的多词查询不算沾边；一个词的查询必须出现', async () => {
  const half = [{ title: '北京旅游攻略', url: 'https://a.example.com/', snippet: '' }]                       // 北京 ✓ 京天 ✗ 天气 ✗ → 1/3
  const ok = [{ title: '北京天气预报', url: 'https://b.example.com/', snippet: '' }]                          // 北京 ✓ 天气 ✓ → 2/3
  const bad = await searchWeb('北京天气', opts(router([['cn.bing.com', () => resp({ body: bingPage(half) })], ['m.so.com', () => resp({ body: '<html></html>' })]])))
  assert.deepEqual(bad.results, [])
  const good = await searchWeb('北京天气', opts(router([['cn.bing.com', () => resp({ body: bingPage(ok) })]])))
  assert.equal(good.results.length, 1)
})

test('必应部分沾边：大半不沾边整家不算；沾边的占 40% 以上才留（只留沾边的，按沾边程度排）', async () => {
  const mixed = [...GOOD, ...GARBAGE.slice(0, 1)]       // 2 沾边 / 3 条 = 67%
  const r = await searchWeb('鱼汤怎么做', opts(router([['cn.bing.com', () => resp({ body: bingPage(mixed) })]])))
  assert.equal(r.results.length, 2, '无关的那条被滤掉')
  const mostlyBad = [GOOD[0], ...GARBAGE, ...GARBAGE.map((g) => ({ ...g, url: g.url + 'x' }))]   // 1 / 7 = 14%
  const r2 = await searchWeb('鱼汤怎么做', opts(router([['cn.bing.com', () => resp({ body: bingPage(mostlyBad) })], ['m.so.com', () => resp({ body: '<html/>' })]])))
  assert.deepEqual(r2.results, [], '大半不沾边：这家整个不算')
})

test('Tavily 优先：有密钥就先用 Tavily，成功了不碰必应；Tavily 的结果按意思搜，字面不沾边也留着', async () => {
  const f = router([['tavily', () => resp({ json: { results: [{ title: '一个字面上完全不沾边的标题', url: 'https://t.example.com/', content: '内容', published_date: '2026-01-01' }] } })]])
  const r = await searchWeb('鱼汤怎么做', opts(f, { tavilyKey: 'tvly-x' }))
  assert.equal(r.provider, 'tavily')
  assert.equal(r.engine, 'Tavily')
  assert.equal(r.results.length, 1)
  assert.equal(r.results[0].published, '2026-01-01')
  assert.equal(f.calls.length, 1, '没有碰必应')
  assert.equal(f.calls[0].init.headers.authorization, 'Bearer tvly-x', '用 Bearer 鉴权（官方当前写法）')
  const body = JSON.parse(f.calls[0].init.body)
  assert.equal(body.query, '鱼汤怎么做')
  assert.equal(body.search_depth, 'basic')
  assert.ok(!('api_key' in body), '密钥不放请求体')
})

test('Tavily 不行（出错 / 没结果）就退到必应；skipped 里写明 Tavily 为什么没用', async () => {
  const bing = ['cn.bing.com', () => resp({ body: bingPage(GOOD) })]
  const cases = [
    [() => new Error('ENOTFOUND'), /Tavily：ENOTFOUND/, false],
    [() => resp({ status: 401, json: { detail: { error: 'Unauthorized: missing or invalid API key.' } } }), /Tavily API Key 不对：Unauthorized/, true],
    [() => resp({ status: 432, json: {} }), /Tavily 这个月的额度用完了/, true],
    [() => resp({ json: { results: [] } }), /Tavily没有结果/, true],
    [() => resp({ status: 200, body: '不是 JSON' }), /Tavily没有结果/, true],
  ]
  for (const [tavily, why] of cases) {
    const r = await searchWeb('鱼汤怎么做', opts(router([['tavily', tavily], bing]), { tavilyKey: 'k' }))
    assert.equal(r.provider, 'free')
    assert.equal(r.engine, '必应')
    assert.match(r.skipped[0], why)
  }
})

test('useTavily:false（searchProvider=free）：有密钥也不用 Tavily', async () => {
  const f = router([['tavily', () => { throw new Error('不该被调用') }], ['cn.bing.com', () => resp({ body: bingPage(GOOD) })]])
  const r = await searchWeb('鱼汤怎么做', opts(f, { tavilyKey: 'k', useTavily: false }))
  assert.equal(r.engine, '必应')
  assert.ok(!f.calls.some((c) => c.url.includes('tavily')))
})

test('Tavily 自己的端点（searchApiEndpoint）；乱传的 limit 夹到 1~15', async () => {
  const f = router([['search.example.com', () => resp({ json: { results: Array.from({ length: 30 }, (_, i) => ({ title: `t${i}`, url: `https://x.example.com/${i}`, content: 'c' })) } })]])
  const r = await searchWeb('猫', opts(f, { tavilyKey: 'k', tavilyEndpoint: 'https://search.example.com/q', limit: 999 }))
  assert.equal(f.calls[0].url, 'https://search.example.com/q')
  assert.equal(r.results.length, 15)
  const r2 = await searchWeb('猫', opts(f, { tavilyKey: 'k', tavilyEndpoint: 'https://search.example.com/q', limit: -5 }))
  assert.equal(r2.results.length, 1)
})

test('引擎出错：HTTP 500 / 断网 / 超时都不抛，记进 skipped；连不上和连上了没有，note 不一样', async () => {
  const down = await searchWeb('猫', opts(router([[/.*/, () => new Error('ECONNRESET')]])))
  assert.equal(down.reached, false)
  assert.match(down.note, /^连不上搜索/)
  assert.equal(down.skipped.length, 2, '必应、360 各一条')
  const s500 = await searchWeb('猫', opts(router([[/.*/, () => resp({ status: 500 })]])))
  assert.equal(s500.reached, false, '网站返回 500 不算有结果（guardedGet 抛错）')
  const hang = await searchWeb('猫', opts(never, { timeoutMs: 30 }))
  assert.equal(hang.reached, false)
  assert.match(hang.skipped[0], /必应：请求超时/)
  const fine = await searchWeb('猫', opts(router([[/.*/, () => resp({ body: '<html></html>' })]])))
  assert.equal(fine.reached, true, '连上了，只是页面里没有结果')
  assert.match(fine.note, /^没有找到相关结果/)
})

test('空查询：不发请求', async () => {
  const f = router([])
  for (const q of ['', '   ', null, undefined]) {
    const r = await searchWeb(q, opts(f))
    assert.deepEqual(r.results, [])
    assert.equal(r.reached, false)
  }
  assert.equal(f.calls.length, 0)
})

// ---------- Tavily 本身 ----------

test('tavilySearch：状态码 → 人话；缺密钥直接抛；结果字段映射、截断、过滤没有 url 的', async () => {
  await assert.rejects(tavilySearch('x', { key: '' }), /没有填 Tavily 的 API Key/)
  for (const [status, why] of [[401, 'API Key 不对'], [403, 'API Key 没有权限'], [429, '用量超了或请求太快'], [432, '这个月的额度用完了'], [433, '超出了套餐限制'], [500, '出错（500）']]) {
    await assert.rejects(tavilySearch('x', { key: 'k', fetchFn: router([['tavily', () => resp({ status, json: {} })]]) }), new RegExp(`Tavily ${why.replace(/[（）]/g, '.')}`))
  }
  const r = await tavilySearch('x', {
    key: 'k',
    fetchFn: router([['tavily', () => resp({ json: { results: [{ title: 'T'.repeat(500), url: 'https://a.example.com/', content: `  多  余\n空白 ${'字'.repeat(900)}` }, { title: '没 url' }, null, { url: 'https://b.example.com/' }] } })]]),
  })
  assert.equal(r.length, 2)
  assert.equal(r[0].title.length, 200)
  assert.ok(r[0].snippet.startsWith('多 余 空白') && r[0].snippet.length === 300)
  assert.equal(r[1].title, 'https://b.example.com/', '没有标题用网址')
  const q = JSON.parse((await (async () => { const f = router([['tavily', () => resp({ json: {} })]]); await tavilySearch('长'.repeat(1000), { key: 'k', fetchFn: f }); return f.calls[0].init })()).body)
  assert.equal(q.query.length, 400, '查询词最多 400 字')
})

// ---------- SSRF：不能访问本机和内网 ----------

test('assertPublic：本机 / 内网 / 云元数据 / IPv6 里藏的内网地址、非 http 协议都拒绝', async () => {
  for (const u of ['http://127.0.0.1/', 'http://localhost:8080/', 'http://10.0.0.5/x', 'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[fe80::1]/', 'http://0.0.0.0/', 'http://100.64.0.1/']) { // sensitive-ok
    await assert.rejects(assertPublic(u, async (h) => (h === 'localhost' ? [{ address: '127.0.0.1' }] : [{ address: '93.184.216.34' }])), /不能访问本机或内网地址/, u) // sensitive-ok
  }
  for (const u of ['file:///etc/passwd', 'ftp://example.com/', 'gopher://example.com/', 'javascript:alert(1)']) {
    await assert.rejects(assertPublic(u, publicLookup), /只能打开 http 或 https|Invalid URL/, u)
  }
  await assert.doesNotReject(assertPublic('https://cn.bing.com/search?q=x', publicLookup))
  await assert.doesNotReject(assertPublic('https://8.8.8.8/', publicLookup)) // sensitive-ok
})

test('域名解析到内网地址也拒绝（DNS 指向内网）；解析不出来 / 解析到混合地址也拒绝', async () => {
  await assert.rejects(assertPublic('https://evil.example.com/', async () => [{ address: '10.1.2.3' }]), /不能访问本机或内网地址/) // sensitive-ok
  await assert.rejects(assertPublic('https://evil.example.com/', async () => [{ address: '93.184.216.34' }, { address: '127.0.0.1' }]), /不能访问本机或内网地址/, '只要有一个是内网就拒') // sensitive-ok
  await assert.rejects(assertPublic('https://evil.example.com/', async () => []), /不能访问本机或内网地址/)
})

test('guardedGet：每一跳重定向都检查；重定向到内网被拦；跳太多次报错；非 2xx 报错', async () => {
  const lookup = async (h) => [{ address: h === 'internal.example.com' ? '10.0.0.9' : '93.184.216.34' }] // sensitive-ok
  const toInternal = router([['start.example.com', () => resp({ status: 302, headers: { location: 'http://internal.example.com/secret' } })], ['internal', () => resp({ body: 'SECRET' })]])
  await assert.rejects(guardedGet('https://start.example.com/', { fetchFn: toInternal, lookup }), /不能访问本机或内网地址/)
  assert.ok(!toInternal.calls.some((c) => c.url.includes('internal')), '根本没有去请求内网地址')
  const toLoop = router([[/.*/, (url) => resp({ status: 302, headers: { location: url + 'x' } })]])
  await assert.rejects(guardedGet('https://loop.example.com/', { fetchFn: toLoop, lookup }), /跳转次数太多/)
  const okAfter = router([[/a\.example\.com\/b$/, () => resp({ body: 'ok' })], ['a.example.com', () => resp({ status: 301, headers: { location: '/b' } })]])
  const r = await guardedGet('https://a.example.com/', { fetchFn: okAfter, lookup })
  assert.equal(r.url, 'https://a.example.com/b', '相对地址的跳转也认')
  await assert.rejects(guardedGet('https://a.example.com/', { fetchFn: router([[/.*/, () => resp({ status: 404 })]]), lookup }), /网站返回 404/)
  assert.equal(okAfter.calls[0].init.redirect, 'manual', '手动跟跳转，不让 fetch 自己跳')
})

// ---------- 下载图片 ----------

test('fetchImageBytes：下载图片；类型不对 / 太大 / 重定向到内网 都拒绝', async () => {
  const lookup = async (h) => [{ address: h === 'internal.example.com' ? '10.0.0.9' : '93.184.216.34' }] // sensitive-ok
  const ok = await fetchImageBytes('https://img.example.com/a.png', { lookup, fetchFn: router([[/.*/, () => resp({ headers: { 'content-type': 'image/png' }, bytes: PNG })]]) })
  assert.equal(ok.ext, 'png')
  assert.deepEqual(ok.buffer, PNG)
  const jpg = await fetchImageBytes('https://img.example.com/a', { lookup, fetchFn: router([[/.*/, () => resp({ headers: { 'content-type': 'image/jpeg; charset=binary' }, bytes: PNG })]]) })
  assert.equal(jpg.ext, 'jpg')
  await assert.rejects(fetchImageBytes('https://img.example.com/a', { lookup, fetchFn: router([[/.*/, () => resp({ headers: { 'content-type': 'text/html' }, body: '<html>' })]]) }), /不是支持的图片（text\/html）/)
  await assert.rejects(fetchImageBytes('https://img.example.com/a', { lookup, fetchFn: router([[/.*/, () => resp({ headers: {}, bytes: PNG })]]) }), /不是支持的图片（未知类型）/)
  await assert.rejects(fetchImageBytes('https://img.example.com/a', { lookup, maxBytes: 8, fetchFn: router([[/.*/, () => resp({ headers: { 'content-type': 'image/png' }, bytes: PNG })]]) }), /图片太大/)
  await assert.rejects(fetchImageBytes('https://img.example.com/a', { lookup, fetchFn: router([['img.example.com', () => resp({ status: 302, headers: { location: 'http://internal.example.com/x.png' } })]]) }), /不能访问本机或内网地址/)
  await assert.rejects(fetchImageBytes('http://169.254.169.254/x.png', { fetchFn: router([]) }), /不能访问本机或内网地址/, '直接给内网地址也不行') // sensitive-ok
})

test('readBody：边读边数、到上限就停（流式）；没有流就用 arrayBuffer / text；都没有返回空', async () => {
  const stream = new ReadableStream({ start(c) { for (let i = 0; i < 10; i++) c.enqueue(new Uint8Array(100).fill(i)); c.close() } })
  const body = await readBody({ body: stream }, 250)
  assert.ok(body.length >= 250 && body.length <= 250, `${body.length}`)
  assert.equal((await readBody({ arrayBuffer: async () => new Uint8Array(10).buffer }, 4)).length, 4)
  assert.equal((await readBody({ text: async () => '你好' })).toString(), '你好')
  assert.equal((await readBody({})).length, 0)
})

test('withTimeout：挂住的请求在时限内放弃；正常的照常返回；超时后 signal 被 abort', async () => {
  let signal = null
  await assert.rejects(withTimeout((u, init) => { signal = init.signal; return never() }, 'x', {}, 30), /请求超时（30ms）/)
  assert.equal(signal.aborted, true)
  assert.equal(await withTimeout(async () => 'ok', 'x', {}, 1000), 'ok')
})

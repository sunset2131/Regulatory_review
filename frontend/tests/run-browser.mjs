// npm run test:browser [-- suite-name ...] after building. No server or live API.
import { readFileSync, readdirSync, existsSync, statSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve, relative, isAbsolute, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runInThisContext } from 'node:vm'

const dir = dirname(fileURLToPath(import.meta.url))
const dist = resolve(process.env.TEST_DIST || join(dir, '../dist'))
const output = process.env.TEST_ARTIFACTS
if (output) mkdirSync(output, { recursive: true })
if (!existsSync(join(dist, 'index.html'))) throw new Error('找不到构建产物，请先运行 npm run build。')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const origin = 'http://127.0.0.1:4173'
const requested = process.argv.slice(2)
const measuring = requested.length === 1 && requested[0] === '--measure'
const suites = readdirSync(dir).filter(file => /\.e2e\.m?js$/.test(file)).flatMap(file => {
  const name = file.split('.e2e.')[0]
  const runs = [{ name, file, prefix: '' }]
  if (['dossier', 'evidence-drawer', 'extraction', 'extraction-races', 'extraction-source', 'module-loading', 'rectification-history', 'register-views'].includes(name)) {
    runs.push({ name: name + '-prefix', file, prefix: '/material-review' })
  }
  return runs
})
for (const name of measuring ? [] : requested) {
  if (!suites.some(s => s.name === name)) throw new Error('未知浏览器测试 ' + name)
}

// Simulate the reverse proxy's HTML and API path rewrites. Asset and Worker URLs
// inside modules must resolve on their own, with no fallback to the root.
async function serve(route, prefix) {
  const url = new URL(route.request().url())
  if (url.origin !== origin || !url.pathname.startsWith(prefix + '/')) return route.abort()
  const path = url.pathname.slice(prefix.length)
  if (path.startsWith('/api/')) return route.fulfill({ status: 501, body: 'Missing fixture ' + path })
  const entry = ['/', '/settings', '/settings/'].includes(path)
  const file = resolve(dist, entry ? 'index.html' : '.' + decodeURIComponent(path))
  const rel = relative(dist, file)
  if (rel.startsWith('..') || isAbsolute(rel) || !existsSync(file) || !statSync(file).isFile()) {
    return route.fulfill({ status: 404 })
  }
  if (prefix && (entry || path.endsWith('.js'))) {
    const source = readFileSync(file, 'utf8')
    const body = entry
      ? source.replaceAll('"/assets/', '"' + prefix + '/assets/').replaceAll('"/favicon.', '"' + prefix + '/favicon.')
      : source.replace(/baseURL:([`'"])\/api\1/g, 'baseURL:$1' + prefix + '/api$1')
    return route.fulfill({ contentType: entry ? 'text/html' : 'text/javascript', body })
  }
  return route.fulfill({ path: file })
}

async function run(suite) {
  const { name, file, prefix } = suite
  const filename = join(dir, file)
  // The original single-expression scripts also run standalone with a Playwright page.
  const test = file.endsWith('.mjs')
    ? (await import(pathToFileURL(filename).href)).default
    : runInThisContext(readFileSync(filename, 'utf8'), { filename })
  const context = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block' })
  const errors = []
  await context.route('**/*', route => serve(route, prefix))
  const page = await context.newPage()
  if (process.env.TEST_TRACE) {
    page.on('response', response => console.log(response.status(), response.request().method(), response.url()))
    page.on('console', message => console.log(message.type(), message.text()))
    page.on('pageerror', error => console.error(error.stack))
  }
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(12000)
  const started = Date.now()
  try {
    await test(page, prefix, output, suite.file === 'evidence-drawer.e2e.js' ? (await import('./reading-fixture.mjs')).readingFixture : undefined)
    if (errors.length) throw new Error(errors.join('\n'))
    console.log('PASS', name, Math.round((Date.now() - started) / 100) / 10 + 's')
  } catch (error) {
    console.error('FAIL', name, error.stack || error)
    if (errors.length) console.error(errors)
    if (process.env.TEST_TRACE) console.log((await page.locator('body').innerText()).slice(-500))
    if (output) await page.screenshot({ path: join(output, name + '-failed.png') }).catch(() => {})
    process.exitCode = 1
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined })
try {
  if (measuring) {
    const { measure } = await import('./measure-pages.mjs')
    await measure(browser, serve)
  } else {
    for (const suite of suites) {
      if (!requested.length || requested.includes(suite.name)) await run(suite)
    }
  }
} finally {
  await browser.close()
}

// Browser integration tests. All requests are intercepted, including upgrades.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')

async function test() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined })
  const page = await browser.newPage({ viewport: { width: 1360, height: 930 } })
  const errors = []
  const violations = []
  const api = {
    machine: {
      hostname: 'summit',
      kernel: '6.19-arch',
      desktop: 'KDE',
      session: 'wayland',
      cpu: 'AMD Ryzen 7 7700',
      cores: 8,
      services: [{ name: 'demo.service', state: 'failed', sub: 'failed', description: 'Example' }],
      volumes: [
        {
          device: '/dev/root',
          path: '/',
          fs: 'btrfs',
          used: 100 * 2 ** 30,
          total: 250 * 2 ** 30,
          available: 150 * 2 ** 30,
        },
      ],
      cache: { total: 2 ** 30, scanned: true, candidates: ['demo.pkg.tar.zst'], saving: '30 MiB' },
    },
    packages: {
      packages: [
        { name: 'demo', version: '1', orphan: false, foreign: true },
        { name: 'libc', version: '3', orphan: false, foreign: false },
      ],
      upgrades: [],
      orphans_known: true,
      foreign_known: true,
    },
    dependencies: [
      {
        name: 'demo',
        size: '102 KiB',
        reason: 'Explicitly installed',
        depends: ['libc>=2'],
        required_by: [],
        provides: [],
      },
      { name: 'libc', size: '1 MiB', reason: 'Dependency', depends: [], required_by: ['demo'], provides: [] },
    ],
    sample: {
      cpu: 30,
      temperature: 61,
      memory: { total: 8000000, available: 3000000, swap: 0, swap_free: 0 },
      uptime: 6400,
      gpu: { name: 'AMD Radeon RX 7600', temperature: '40', usage: '24', total: 4096, used: 1100 },
      graphics: [],
      network: [{ name: 'eth0', received: 10, sent: 40, state: 'up' }],
      batteries: [{ name: 'BAT1', state: 'Discharging', charge: 86, health: 94, cycles: 130 }],
    },
    readiness: { modules: true, locked: false, configs: ['/etc/test.pacnew'] },
    history: {
      saved: true,
      current: true,
      events: [
        {
          name: 'demo',
          action: 'installed',
          date: new Date().toISOString(),
          transaction: 1,
          previous: '',
          version: '1',
        },
      ],
    },
    processes: Array.from({ length: 40 }, (_, i) => ({
      pid: i + 1,
      name: 'test-' + i,
      cpu: String(i),
      rss: 400 - i,
      state: 'R',
    })),
    upgrade: { phase: 'Idle', id: 0 },
    previews: { busy: null, repository: null, news: null, aur: null },
    diagnostics: {
      boot: { time: 'Startup finished in 10s', slow: [{ unit: 'demo.service', elapsed: '1.2s' }] },
      drives: [
        {
          name: 'nvme0n1',
          model: 'Example',
          sectors: 2000000000,
          health: { passed: true, temperature: 32, wear: 3, errors: 0 },
        },
      ],
      snapshots: [{ id: 1, path: '@home/snapshots/1' }],
    },
    reports: [
      {
        id: 1700000000000,
        ended_ms: 1700000005000,
        phase: 'Finished',
        kernel_changed: true,
        failed: [],
        configs: [],
        changes: [],
      },
    ],
  }
  api.sample.graphics = [api.sample.gpu]
  const examples = [
    'linux',
    'mesa',
    'curl',
    'systemd',
    'firefox',
    'openssl',
    'python',
    'git',
    'vim',
    'pacman',
    'bash',
    'btrfs-progs',
  ]
  api.packages.upgrades = examples.slice(0, 8).map((name) => ({ name, installed: '1.1', next: '1.2' }))
  for (const [age, n] of [7, 12, 3, 17, 0, 9, 6, 2, 8, 0, 5, 13, 6, 4].entries()) {
    const time = new Date()
    time.setDate(time.getDate() - age)
    const date = time.toISOString()
    for (const name of examples.slice(0, n)) {
      api.history.events.push({
        name,
        date,
        action: 'upgraded',
        previous: '1.0',
        version: '1.1',
        transaction: age + 2,
      })
    }
    if (n > 4)
      api.history.events.push({
        name: 'ripgrep',
        date,
        action: age % 2 ? 'installed' : 'removed',
        previous: '',
        version: '14.1',
        transaction: age + 2,
      })
  }
  const posts = []
  let sequence = 0
  page.setDefaultTimeout(7000)
  page.on('pageerror', (e) => errors.push(e.message))
  const root = 'http://127.0.0.1:8787/'
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (!url.startsWith(root)) return route.abort()
    const key = url.slice(root.length).split('#')[0]
    if (key.startsWith('api/')) {
      const name = key.slice(4)
      if (route.request().method() === 'POST') {
        posts.push(name)
        const busy = { check: 'Repository', news: 'News', aur: 'Aur' }[name]
        assert.ok(busy)
        const job = busy.toLowerCase()
        api.previews[job + '_ms'] = Date.now()
        api.previews[job] =
          name === 'news'
            ? [
                {
                  title: 'Manual intervention <script>',
                  date: 'Today',
                  link: 'https://archlinux.org/news/example/',
                },
              ]
            : [{ name: name === 'aur' ? 'demo' : 'libc', installed: '1', next: '4' }]
        return route.fulfill({ status: 202, json: { ...api.previews, busy } })
      }
      if (name === 'sample') {
        api.sample.sampled_ms = 1700000000000 + ++sequence * 5000
        api.sample.network[0].received += 5120
      }
      return route.fulfill({ json: api[name] })
    }
    const file = key || 'index.html'
    assert.match(file, /^[a-z.0-9]+$/)
    return route.fulfill({ path: path.join(__dirname, '..', 'web', file) })
  })
  const go = async (hash) => {
    await page.evaluate((h) => {
      location.hash = h
    }, hash)
    await page.waitForFunction(
      (h) => document.querySelector('a[aria-current=page]')?.hash === '#' + h.split('/')[0],
      hash,
    )
  }
  async function audit(key) {
    const result = await page.evaluate(async () =>
      (
        await axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        })
      ).violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
    )
    if (result.length) violations.push([key, result])
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(overflow <= 1, key + ' overflow ' + overflow)
    if (process.env.ARCHPILOT_SCREENSHOTS)
      await page.screenshot({ path: path.join(process.env.ARCHPILOT_SCREENSHOTS, key + '.png') })
  }
  try {
    await page.goto(root)
    await page.locator('.metric').first().waitFor()
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
    await audit('overview')
    assert.deepEqual(posts, [])
    await go('updates')
    await page.locator('.check-line').first().waitFor()
    await page.locator('details summary').first().click()
    await page.getByText('/etc/test.pacnew', { exact: true }).waitFor()
    await page.getByText('diff -u -- /etc/test /etc/test.pacnew', { exact: true }).waitFor()
    await page.locator('[data-check=news]').click()
    await page.locator('.story').waitFor()
    assert.equal(await page.locator('.story script').count(), 0)
    await page.locator('a[href="#updates/aur"]').click()
    await page.locator('[data-check=aur]').click()
    await page.locator('td button').first().waitFor()
    await audit('updates')
    await page.locator('#sync').click()
    await page.getByText('libc', { exact: true }).waitFor()
    assert.deepEqual(posts, ['news', 'aur', 'check'])
    await go('monitor')
    await page.locator('#refresh').click()
    await page.getByText('1.0 KiB/s', { exact: true }).waitFor()
    await audit('performance')
    await go('processes')
    await page.locator('td button').first().waitFor()
    assert.equal((await page.locator('td button').first().textContent()).trim(), 'test-39')
    await page.locator('#process-order').selectOption('rss')
    assert.equal((await page.locator('td button').first().textContent()).trim(), 'test-0')
    await page.locator('#query').fill('test-38')
    await page.locator('td button').first().press('Enter')
    await page.locator('dialog[open]').waitFor()
    await page.keyboard.press('Escape')
    await audit('processes')
    await go('packages')
    await page.locator('td button').first().click()
    await page.locator('[data-dependency=libc]').click()
    await page.locator('[data-dependency=demo]').waitFor()
    assert.equal(await page.locator('#dialog-title').textContent(), 'libc')
    await audit('package')
    await page.keyboard.press('Escape')
    for (const key of ['services', 'storage', 'history', 'settings', 'reports', 'diagnostics']) {
      await go(key)
      await page.locator('.card').first().waitFor()
      await audit(key)
    }
    await page.setViewportSize({ width: 360, height: 780 })
    for (const key of [
      'overview',
      'monitor',
      'processes',
      'packages',
      'updates',
      'services',
      'storage',
      'history',
      'settings',
      'reports',
      'diagnostics',
    ]) {
      await go(key)
      await page.locator('.card').first().waitFor()
      await audit(key + '-phone')
    }
    await page.locator('#menu').click()
    await page.keyboard.press('Escape')
    assert.equal(await page.evaluate(() => document.activeElement.id), 'menu')
    await go('updates')
    api.readiness.locked = true
    api.readiness.configs = ['/etc/foo;id.pacnew']
    api.previews.aur = null
    api.previews.aur_ms = Date.now()
    await page.locator('#refresh').click()
    await page.getByText('Locked', { exact: true }).waitFor()
    assert.equal(await page.locator('#launch').isDisabled(), true)
    await page.locator('#configs summary').click()
    assert.equal(await page.locator('#configs [data-copy]').count(), 0)
    await page.locator('a[href="#updates/aur"]').click()
    await page.getByText(/AUR unavailable/).waitFor()
    await go('settings')
    await page.locator('#interval').selectOption('0')
    await page.locator('#unit').selectOption('F')
    await page.locator('#days').selectOption('7')
    for (const id of ['unit', 'days', 'interval']) {
      await page.locator('#' + id).evaluate((select) => {
        select.add(new Option('Unsupported', 'unsupported', false, true))
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })
    }
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('archpilot'))), {
      interval: 0,
      unit: 'F',
      days: 7,
    })
    await page.reload()
    await page.locator('#interval').waitFor()
    assert.equal(await page.locator('#interval').inputValue(), '0')
    assert.equal(await page.locator('#unit').inputValue(), 'F')
    assert.equal(await page.locator('#days').inputValue(), '7')
    await page.evaluate(() => {
      localStorage.setItem('archpilot', JSON.stringify({ interval: -1, unit: 'K', days: 999 }))
    })
    await page.reload()
    await page.locator('#unit').waitFor()
    assert.equal(await page.locator('#interval').inputValue(), '5')
    assert.equal(await page.locator('#unit').inputValue(), 'C')
    assert.equal(await page.locator('#days').inputValue(), '14')
    assert.deepEqual(errors, [])
    assert.deepEqual(violations, [])
    console.log('Browser flows and desktop/mobile axe checks passed.')
  } finally {
    await browser.close()
  }
}
test().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

const $ = (selector) => document.querySelector(selector)
const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const icon = (name, cls = '') =>
  `<svg class="icon ${cls}" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`
const pages = {
  overview: ['Overview', 'layout-dashboard'],
  packages: ['Packages', 'package'],
  updates: ['Updates', 'cloud-download'],
  services: ['Services', 'cog'],
  storage: ['Storage', 'hard-drive'],
  history: ['History', 'history'],
  settings: ['Settings', 'settings'],
}
const data = { machine: null, sample: null, packages: null, history: null }
const prefs = { interval: 5, unit: 'C', days: 14 }
try {
  const saved = JSON.parse(localStorage.getItem('archpilot'))
  if ([0, 2, 5, 10, 30].includes(saved?.interval)) prefs.interval = saved.interval
  if ([7, 14, 30].includes(saved?.days)) prefs.days = saved.days
  if (saved?.unit === 'F') prefs.unit = 'F'
} catch {
  /* Storage can be disabled by the browser. */
}

let page = 'overview',
  filter = 'all',
  query = '',
  offset = 0
let selectedDay = '',
  checkedAt = null,
  refreshedAt = null
let checking = false,
  refreshing = false,
  sampling = false,
  toastTimer
let visibleRows = []
const pageSize = 25
const count = (n) => (n == null ? '—' : n.toLocaleString())
const ratio = (a, b) => (b > 0 ? Math.max(0, Math.min(100, Math.round((100 * a) / b))) : null)
const gib = (bytes) => (bytes / 2 ** 30).toFixed(1)
const size = (bytes) => (bytes < 2 ** 30 ? `${Math.round(bytes / 2 ** 20)} MiB` : `${gib(bytes)} GiB`)
const clock = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
// Keep calendar keys independent of locale formatting and UTC offsets.
const twoDigits = (n) => String(n).padStart(2, '0')
const day = (d) => `${d.getFullYear()}-${twoDigits(d.getMonth() + 1)}-${twoDigits(d.getDate())}`
const shortDate = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const localDate = (iso) => new Date(iso.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'))
const services = () => data.machine?.services
const available = () => data.packages?.upgrades
const badge = (text, color = '') => `<span class="badge ${color}">${escape(text)}</span>`
const arrow = icon('chevron-right', 'arrow')
const empty = (text) => `<div class="empty">${escape(text)}</div>`
const link = (path, text) => `<a class="link" href="#${path}">${text} ${icon('arrow-right')}</a>`

function uptime(seconds) {
  if (seconds == null) return '—'
  const days = Math.floor(seconds / 86400)
  return `${days ? days + 'd ' : ''}${Math.floor(seconds / 3600) % 24}h ${Math.floor(seconds / 60) % 60}m`
}

function temperature(c) {
  if (!Number(c)) return ''
  return Math.round(prefs.unit === 'F' ? c * 1.8 + 32 : c) + '°' + prefs.unit
}

function toast(message) {
  clearTimeout(toastTimer)
  $('#toast').textContent = message
  $('#toast').hidden = false
  toastTimer = setTimeout(() => {
    $('#toast').hidden = true
  }, 3800)
}

async function request(endpoint, method = 'GET') {
  const response = await fetch('/api/' + endpoint, {
    method,
    headers: { 'X-ArchPilot': '1' },
    signal: AbortSignal.timeout(55000),
  })
  if (!response.ok)
    throw new Error([409, 503].includes(response.status) ? await response.text() : 'Request failed')
  return response.json()
}

// The browser can request a terminal and observe its progress. Approval and
// the entire package manager conversation stay on the terminal's TTY.
let session = { phase: 'Loading' }
let opening = false
let poll
const active = () => ['Opening', 'Confirming', 'Running'].includes(session.phase)
const statuses = {
  Loading: 'Checking the local terminal…',
  Idle: 'Run yay -Syu in your terminal. This includes eligible AUR packages, even when the list below is empty.',
  Opening: 'Opening your terminal…',
  Confirming: 'Waiting for you to confirm yay -Syu in the terminal. Press Enter there to cancel.',
  Running: 'Review the prompts in your terminal. ArchPilot will refresh when yay exits.',
  Finished: 'yay exited normally. Check the terminal for details and History for package changes.',
  Cancelled: 'Cancelled before yay started.',
  Failed: 'The upgrade did not complete. Review the terminal output before trying again.',
  Interrupted: 'The terminal closed or did not open. Check the terminal and package history before retrying.',
  Busy: 'Pacman is locked. Wait for the other package operation to finish.',
  Unavailable: 'Requires yay, xdg-terminal-exec and a regular systemd user session on this desktop.',
  Unknown: 'Cannot read the upgrade status. Check your terminal and refresh ArchPilot.',
}
function upgradePanel() {
  const phase = session.phase
  const busy = active() || opening
  const blocked = busy || ['Loading', 'Unavailable', 'Unknown'].includes(phase)
  const color = ['Interrupted', 'Busy', 'Failed', 'Unknown'].includes(phase)
    ? 'gold'
    : phase === 'Finished'
      ? 'mint'
      : 'blue'
  const since = session.id
    ? ' · Started ' + shortDate(new Date(session.id)) + ' at ' + clock(new Date(session.id))
    : ''
  return `<section class="card upgrade ${color}" id="upgrade">
    <span class="art">${icon('square-terminal')}</span>
    <div><h2>Full system upgrade</h2>
    <p role="status">${escape(statuses[phase] || statuses.Unknown)}${escape(since)}</p></div>
    <button class="primary" id="launch" ${blocked || checking || refreshing ? 'disabled' : ''}
      title="Open a terminal to confirm yay -Syu for the full system">
      ${busy ? icon('refresh-cw', 'spin') : icon('terminal')}${busy ? 'Update in progress' : 'Update with yay'}</button>
  </section>`
}

function showSession() {
  if ($('#upgrade')) $('#upgrade').outerHTML = upgradePanel()
  $('#sync').disabled = checking || refreshing || opening || active()
  $('#refresh').disabled = checking || refreshing || opening
  const banner = $('#upgrade-banner')
  banner.hidden = page === 'updates' || !active()
  banner.textContent = statuses[session.phase] || ''
}

async function trackUpgrade() {
  clearTimeout(poll)
  if (opening) return
  const wasActive = active()
  try {
    session = await request('upgrade')
  } catch {
    session = { phase: 'Unknown' }
  }
  showSession()
  if (active()) {
    poll = setTimeout(trackUpgrade, 1600)
  } else if (wasActive && session.phase !== 'Unknown') {
    if (!['Cancelled', 'Busy'].includes(session.phase)) await refresh()
    toast(statuses[session.phase])
  }
}

async function launchUpgrade() {
  if (opening || checking || refreshing || active()) return
  opening = true
  showSession()
  try {
    session = await request('upgrade', 'POST')
    $('#error').hidden = true
  } catch (error) {
    $('#error').textContent = 'Could not start yay. ' + error.message
    $('#error').hidden = false
  } finally {
    opening = false
    await trackUpgrade()
  }
}

async function refresh() {
  if (refreshing || checking) return
  refreshing = true
  showSession()
  $('#refresh').classList.add('busy')
  const missing = []
  await Promise.all(
    Object.keys(data).map(async (key) => {
      try {
        data[key] = await request(key)
      } catch {
        data[key] = null
      }
      if (!data[key]) missing.push(key)
    }),
  )
  checkedAt = null
  refreshedAt = new Date()
  refreshing = false
  $('#refresh').classList.remove('busy')
  $('#error').hidden = !missing.length
  $('#error').textContent =
    'Unavailable data — ' + missing.join(', ') + '. Check the local server and refresh.'
  render()
  if (!active()) await trackUpgrade()
}

async function checkUpdates() {
  if (checking || refreshing || active() || opening) return
  checking = true
  showSession()
  $('#sync').innerHTML = icon('refresh-cw', 'spin') + '<span>Checking…</span>'
  try {
    const changes = await request('check', 'POST')
    if (!data.packages) throw new Error('Refresh the local package list first.')
    data.packages.upgrades = changes
    checkedAt = new Date()
    if ($('#error').textContent.startsWith('Update check failed')) $('#error').hidden = true
    if (location.hash === '#updates') navigate()
    else location.hash = 'updates'
    toast(changes.length ? `${changes.length} repository updates available` : 'No repository updates found')
  } catch (error) {
    $('#error').hidden = false
    $('#error').textContent = 'Update check failed. ' + error.message + ' Refresh to reload local data.'
  } finally {
    checking = false
    showSession()
    $('#sync').innerHTML = icon('cloud-download') + '<span>Check for updates</span>'
  }
}

function navigation() {
  $('nav').innerHTML = Object.entries(pages)
    .filter(([key]) => key !== 'settings')
    .map(
      ([key, [label, name]]) => `<a href="#${key}">${icon(name)}${label}
      ${key === 'updates' && available()?.length ? badge(count(available().length), 'blue') : ''}</a>`,
    )
    .join('')
  document.querySelectorAll('aside a').forEach((el) => {
    if (el.hash === '#' + page && !el.classList.contains('brand')) el.setAttribute('aria-current', 'page')
    else el.removeAttribute('aria-current')
  })
  $('#host').innerHTML = `<span class="host-icon">${icon('monitor')}</span>
    <div><strong>${escape(data.machine?.hostname || 'Localhost')}</strong><small>Local machine</small></div>`
  $('h1').textContent = pages[page][0]
  document.title = pages[page][0] + ' · ArchPilot'
  $('#stamp').textContent = refreshedAt ? 'Refreshed ' + clock(refreshedAt) : ''
}

function hero() {
  const m = data.machine
  const env = [m?.desktop, m?.session]
    .filter(Boolean)
    .map((t) => t[0].toUpperCase() + t.slice(1))
    .join(' · ')
  return `<section class="hero">
    <div class="hero-title">Arch Linux
      <span class="status ${data.sample ? '' : 'offline'}"><i></i>${data.sample ? 'Online' : 'Offline'}</span>
    </div>
    <div class="facts">
      <span>${icon('layers')}${escape(m?.kernel || 'Kernel unavailable')}</span>
      ${env ? `<span>${icon('monitor')}${escape(env)}</span>` : ''}
      <span>${icon('clock')}<span id="uptime">${uptime(data.sample?.uptime)} uptime</span></span>
    </div>
  </section>`
}

function metrics() {
  const m = data.machine,
    s = data.sample,
    gpu = s?.gpu,
    ram = s?.memory
  const disk = m?.volumes.find((v) => v.path === '/')
  const used = ram ? (ram.total - ram.available) * 1024 : 0
  const details = [
    ['cpu', 'CPU usage', s?.cpu, 'blue', m?.cpu, temperature(s?.temperature)],
    [
      'memory-stick',
      'Memory',
      ram ? ratio(used, ram.total * 1024) : null,
      'purple',
      ram?.total ? `${gib(used)} / ${size(ram.total * 1024)}` : '',
    ],
    [
      'gpu',
      'GPU usage',
      gpu && Number.isFinite(+gpu.usage) ? +gpu.usage : null,
      'mint',
      gpu?.name.replace(/^NVIDIA GeForce /, '').replace(/ Laptop GPU$/, ''),
      temperature(gpu?.temperature),
    ],
    [
      'hard-drive',
      'Disk usage',
      ratio(disk?.used, disk?.total),
      'gold',
      disk ? `${gib(disk.used)} / ${size(disk.total)}` : '',
    ],
  ]
  return details
    .map(
      ([art, title, value, color, hint, temp]) => `
    <button class="card metric ${color}" data-metric="${art}">
      <span class="metric-name">${icon(art)}${title}</span>
      <span class="value">${value == null ? '—' : value + '<span>%</span>'}
        ${temp ? `<small>${icon('thermometer')}${temp}</small>` : ''}</span>
      <span class="meter"><i style="width:${value ?? 0}%"></i></span>
      <small>${escape(hint || 'Unavailable')}</small>
    </button>`,
    )
    .join('')
}

function maintenance() {
  const orphanCount = data.packages?.orphans_known
    ? data.packages.packages.filter((p) => p.orphan).length
    : null
  const failed = services()?.filter((s) => s.state === 'failed').length
  const updates = available()?.length
  const cache = data.machine?.cache
  const items = [
    [
      'updates',
      'cloud-download',
      checkedAt ? 'Repository updates' : 'Available updates<small>Local DB</small>',
      count(updates),
      updates ? 'blue' : 'mint',
    ],
    ['packages/orphans', 'package-x', 'Orphaned packages', count(orphanCount), orphanCount ? 'gold' : 'mint'],
    ['services/failed', 'circle-alert', 'Failed services', count(failed), failed ? 'red' : 'mint'],
    ['storage', 'database', 'Package cache', cache?.total ? size(cache.total) : '—', 'purple'],
  ]
  return `<section class="card maintenance"><div class="section-head"><h2>Maintenance</h2>${icon('wrench')}</div>
    ${items
      .map(
        ([path, art, name, amount, color]) => `<a class="task" href="#${path}">
      <span class="art ${color}">${icon(art)}</span>${name}<span class="spacer"></span>
      ${badge(amount, amount === '—' ? '' : color)}${arrow}</a>`,
      )
      .join('')}</section>`
}

const activityTypes = {
  upgraded: 'blue',
  installed: 'mint',
  removed: 'red',
  downgraded: 'gold',
  reinstalled: 'purple',
}
function activity() {
  const dates = Array.from({ length: prefs.days }, (_, i) => {
    const date = new Date()
    date.setDate(date.getDate() - prefs.days + i + 1)
    return { date, key: day(date), upgraded: 0, installed: 0, removed: 0, total: 0 }
  })
  const slots = new Map(dates.map((d) => [d.key, d]))
  // Reinstalls, downgrades and upgrades all change an existing package.
  const totals = { upgraded: 0, installed: 0, removed: 0 }
  for (const change of data.history || []) {
    const slot = slots.get(change.date.slice(0, 10))
    if (!slot) continue
    const type =
      change.action === 'removed' ? 'removed' : change.action === 'installed' ? 'installed' : 'upgraded'
    totals[type]++
    slot[type]++
    slot.total++
  }
  const maxCount = Math.max(...dates.map((d) => d.total))
  const top = maxCount > 20 ? Math.ceil(maxCount / 8) * 8 : Math.max(4, Math.ceil(maxCount / 4) * 4)
  const ticks = [4, 3, 2, 1, 0].map((n) => `<span style="bottom:${25 * n}%">${(top * n) / 4}</span>`)
  const step = Math.ceil(prefs.days / 7)
  const bars = dates.map((d, i) => {
    const tooltip = `${shortDate(d.date)} · ${d.total} changes`
    return `<a class="column" href="#history/day/${d.key}" aria-label="${tooltip}" data-tip="${tooltip}">
      <span class="stack">${Object.keys(totals)
        .filter((k) => d[k])
        .map((k) => `<i class="${activityTypes[k]}" style="height:${(100 * d[k]) / top}%"></i>`)
        .join('')}</span>
      ${i % step === 0 ? `<span class="date">${shortDate(d.date)}</span>` : ''}</a>`
  })
  return `<section class="card activity"><div class="section-head"><h2>Package activity</h2>
      <label class="period"><select aria-label="Activity period" id="period">${[7, 14, 30]
        .map((n) => `<option value="${n}" ${prefs.days === n ? 'selected' : ''}>Last ${n} days</option>`)
        .join('')}</select>${icon('chevron-down')}</label>
    </div>
    ${
      data.history
        ? `<div class="chart"><div class="grid-lines">${ticks.join('')}</div>${bars.join('')}</div>
      <div class="legend">${['upgraded', 'installed', 'removed']
        .map(
          (k, i) =>
            `<span><i class="${activityTypes[k]}"></i>${['Changed', 'Installed', 'Removed'][i]} <b>${count(totals[k])}</b></span>`,
        )
        .join('')}</div>`
        : empty('Package history is unavailable.')
    }</section>`
}

function overview() {
  const recent = data.history?.slice(0, 5) || []
  visibleRows = recent
  return `${hero()}<div id="metrics">${metrics()}</div>
    <div class="split">${maintenance()}${activity()}</div>
    <section class="card recent"><div class="section-head"><h2>Recent activity</h2>${link('history', 'View all')}</div>
    ${recent.length ? changeTable(recent) : empty('No package events available.')}</section>`
}

function table(columns, rows) {
  if (!rows.length) return empty('No matches. Try a different search or filter.')
  return `<div class="scroll"><table><thead><tr>${columns.map((c) => `<th>${c}</th>`).join('')}<th></th></tr></thead>
    <tbody>${rows
      .map(
        (row, i) =>
          `<tr data-row="${i}">${row
            .map((value, j) => `<td>${j ? value : `<button data-row="${i}">${value}</button>`}</td>`)
            .join('')}<td>${arrow}</td></tr>`,
      )
      .join('')}</tbody></table></div>`
}

function changeTable(rows) {
  return table(
    ['Package', 'Action', 'Version', 'Date'],
    rows.map((r) => {
      const date = localDate(r.date)
      const label = Number.isNaN(date.valueOf())
        ? r.date
        : `${shortDate(date)}, ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      return [
        icon('box') + escape(r.name),
        badge(r.action, activityTypes[r.action]),
        escape(r.previous ? r.previous + ' → ' + r.version : r.version),
        escape(label),
      ]
    }),
  )
}

function listConfig() {
  const pkg = data.packages
  if (page === 'packages') {
    return {
      rows: pkg?.packages,
      label: 'packages',
      tabs: { all: 'Installed', orphans: 'Orphaned', foreign: 'Foreign' },
      match: (r) => filter === 'all' || (filter === 'foreign' ? r.foreign : r.orphan),
      heading:
        filter === 'orphans'
          ? 'Installed as dependencies and no longer required, even optionally. Review before removing.'
          : filter === 'foreign'
            ? 'Packages outside your configured repositories. These can include AUR and locally built packages.'
            : 'Installed packages reported by pacman.',
      render: (rows) =>
        table(
          ['Package', 'Version', 'Source', 'Orphaned'],
          rows.map((r) => [
            icon('package') + escape(r.name),
            escape(r.version),
            pkg.foreign_known ? (r.foreign ? 'Foreign' : 'Repository') : 'Unknown',
            pkg.orphans_known ? (r.orphan ? badge('Yes', 'gold') : 'No') : 'Unknown',
          ]),
        ),
    }
  }
  if (page === 'services') {
    return {
      rows: services(),
      label: 'services',
      tabs: { all: 'All services', active: 'Active', inactive: 'Inactive', failed: 'Failed' },
      match: (r) => filter === 'all' || r.state === filter,
      heading: 'Loaded system services from systemd. Select a service for inspection commands.',
      render: (rows) =>
        table(
          ['Service', 'State', 'Substate', 'Description'],
          rows.map((r) => [
            icon('cog') + escape(r.name),
            badge(r.state, r.state === 'failed' ? 'red' : r.state === 'active' ? 'mint' : ''),
            escape(r.sub),
            escape(r.description),
          ]),
        ),
    }
  }
  if (page === 'updates') {
    const source = checkedAt
      ? 'Checked mirrors at ' + clock(checkedAt)
      : 'Local pacman database' +
        (pkg?.database_ms ? ' · core.db dated ' + new Date(pkg.database_ms).toLocaleDateString() : '')
    return {
      rows: available(),
      label: 'updates',
      tabs: { all: 'Repository updates' },
      match: () => true,
      heading:
        source +
        '. This preview covers repository packages only. The full yay upgrade also checks the AUR according to your configuration.',
      render: (rows) =>
        table(
          ['Package', 'Installed', 'Available'],
          rows.map((r) => [icon('box') + escape(r.name), escape(r.installed), badge(r.next, 'blue')]),
        ),
    }
  }
  return {
    rows: data.history,
    label: 'events',
    tabs: {
      all: 'All events',
      installed: 'Installed',
      upgraded: 'Upgraded',
      removed: 'Removed',
      reinstalled: 'Reinstalled',
      downgraded: 'Downgraded',
    },
    match: (r) =>
      (!selectedDay || r.date.startsWith(selectedDay)) && (filter === 'all' || r.action === filter),
    heading: 'Package changes from /var/log/pacman.log, newest first.',
    render: changeTable,
  }
}

function listPage() {
  const config = listConfig()
  const tabs = Object.entries(config.tabs).map(
    ([key, label]) =>
      `<a class="tab" href="#${page}/${key}${selectedDay ? '/' + selectedDay : ''}" ${filter === key ? 'aria-current="true"' : ''}>${label}</a>`,
  )
  const date = selectedDay
    ? `<a href="#history" class="tab selected">${escape(selectedDay)}${icon('x')}</a>`
    : ''
  return `${page === 'updates' ? upgradePanel() : ''}<section class="card list">
    <div class="toolbar"><label class="search">${icon('search')}
      <input id="query" type="search" autocomplete="off" placeholder="Search ${config.label}…" aria-label="Search ${config.label}" value="${escape(query)}">
    </label><span id="results"></span></div>
    <div class="tabs">${tabs.join('')}${date}</div>
    <p class="caption">${escape(config.heading)}</p>
    <div id="rows"></div>
  </section>`
}

function renderRows() {
  const config = listConfig()
  const untrusted =
    (filter === 'orphans' && !data.packages?.orphans_known) ||
    (filter === 'foreign' && !data.packages?.foreign_known)
  if (!config.rows || untrusted) {
    $('#rows').innerHTML = empty('This data source is unavailable. Refresh to try again.')
    return
  }
  const needle = query.trim().toLowerCase()
  const matches = config.rows.filter(
    (row) =>
      config.match(row) &&
      (!needle ||
        Object.values(row).some(
          (value) => typeof value === 'string' && value.toLowerCase().includes(needle),
        )),
  )
  const n = matches.length
  offset = Math.min(offset, Math.max(0, Math.floor((n - 1) / pageSize) * pageSize))
  visibleRows = matches.slice(offset, offset + pageSize)
  $('#results').textContent = count(n) + ' ' + config.label
  const next = offset + visibleRows.length
  const paging =
    n <= pageSize
      ? ''
      : `<div class="pager">
    ${count(offset + 1)}–${count(next)} of ${count(n)}<span class="spacer"></span>
    <button class="secondary" data-shift="-1" ${offset ? '' : 'disabled'}>${icon('chevron-left')}Previous</button>
    <button class="secondary" data-shift="1" ${next < n ? '' : 'disabled'}>Next${arrow}</button></div>`
  $('#rows').innerHTML =
    (page === 'updates' && !config.rows.length
      ? empty(
          checkedAt
            ? 'No newer repository packages found.'
            : 'No updates listed locally. Check the mirrors for fresh results.',
        )
      : config.render(visibleRows)) + paging
}

function command(text) {
  return `<div class="command"><code>${escape(text)}</code><button class="square" aria-label="Copy command" data-copy>${icon('copy')}</button></div>`
}

function storage() {
  const cache = data.machine?.cache
  if (!cache) return empty('Storage data unavailable.')
  return `<section class="card padded"><h2>Filesystems</h2>
    <p>Mounts on the same device can share space. Usage is shown separately for each mount.</p>
    ${
      data.machine.volumes
        .map(
          (v) => `<div class="volume blue"><b>${icon('hard-drive')}${escape(v.path)}</b>
      <span>${escape(v.device)} · ${escape(v.fs)}</span><strong>${size(v.available)} available</strong>
      <span class="meter"><i style="width:${ratio(v.used, v.total)}%"></i></span>
      <small>${size(v.used)} used of ${size(v.total)}</small></div>`,
        )
        .join('') || empty('No mount information available.')
    }
    </section><section class="card padded"><div class="section-head"><h2>Package cache</h2>${badge(cache.total ? size(cache.total) : 'Unavailable', 'purple')}</div>
      <p>${
        cache.scanned
          ? `Keeping two versions per package would free about ${escape(cache.saving || '0 B')}. This preview leaves the cache unchanged.`
          : 'Preview unavailable. Install pacman-contrib to enable paccache.'
      }</p>
      ${command('paccache -d -k 2 -v')}
      ${cache.candidates.length ? `<details><summary>Review ${cache.candidates.length} cached packages</summary>${cache.candidates.map((name) => `<code class="file">${escape(name)}</code>`).join('')}</details>` : ''}
    </section>`
}

function settings() {
  const select = (key, choices) =>
    `<select id="${key}" data-pref="${key}">${choices
      .map(([v, label]) => `<option value="${v}" ${prefs[key] === v ? 'selected' : ''}>${label}</option>`)
      .join('')}</select>`
  return `<section class="card padded"><h2>Dashboard preferences</h2>
    <p>Saved in this browser. Live sampling pauses when the tab is hidden.</p>
    <label class="setting">Hardware refresh ${select('interval', [
      [0, 'Manual'],
      [2, '2 seconds'],
      [5, '5 seconds'],
      [10, '10 seconds'],
      [30, '30 seconds'],
    ])}</label>
    <label class="setting">Temperature ${select('unit', [
      ['C', 'Celsius'],
      ['F', 'Fahrenheit'],
    ])}</label>
    <label class="setting">Package activity ${select('days', [
      [7, '7 days'],
      [14, '14 days'],
      [30, '30 days'],
    ])}</label>
  </section>
  <section class="card padded"><h2>About ArchPilot</h2>
    <p>ArchPilot 0.2.0 · Built with Blood by Mark Anthony Llego · MIT</p>
    <p>Check for updates queries repository mirrors with checkupdates. Update with yay opens a terminal where you can confirm a full upgrade. Enter passwords only in the terminal.</p>
    <p>Refresh reloads the local database, replacing any mirror results. Package cache estimates come from a paccache dry run.</p>
  </section>`
}

function detail(title, fields, extra = '') {
  const dialog = $('dialog')
  dialog.innerHTML = `<div class="section-head"><h2 id="dialog-title">${escape(title)}</h2>
    <button class="square" aria-label="Close details" data-close>${icon('x')}</button></div>
    <dl>${fields.map(([k, v]) => `<div><dt>${escape(k)}</dt><dd>${escape(v || '—')}</dd></div>`).join('')}</dl>${extra}`
  dialog.showModal()
}

function inspect(row) {
  if (!row) return
  const name = row.name
  const safeName = /^[a-zA-Z0-9_@.+:-]+$/.test(name)
  if (page === 'services') {
    detail(
      name,
      [
        ['Description', row.description],
        ['State', row.state],
        ['Substate', row.sub],
      ],
      safeName ? command('systemctl status -- ' + name) + command('journalctl -b -u ' + name) : '',
    )
  } else if (page === 'history' || page === 'overview') {
    const siblings = data.history.filter((r) => r.transaction === row.transaction)
    detail(
      name,
      [
        ['Action', row.action],
        ['Date', localDate(row.date).toLocaleString()],
        ['Previous', row.previous],
        ['Version', row.version],
      ],
      row.transaction && siblings.length > 1
        ? `<details><summary>All ${siblings.length} changes in this transaction</summary>
      ${siblings.map((r) => `<div class="file">${escape(r.action)} · ${escape(r.name)} · ${escape(r.version)}</div>`).join('')}</details>`
        : '',
    )
  } else {
    const update = available()?.find((item) => item.name === name)
    const pkg = data.packages.packages.find((p) => p.name === name)
    detail(
      name,
      [
        ['Installed', row.installed || row.version],
        ['Available update', update?.next],
        ['Source', pkg && data.packages.foreign_known ? (pkg.foreign ? 'Foreign' : 'Repository') : 'Unknown'],
        ['Orphaned', pkg && data.packages.orphans_known ? (pkg.orphan ? 'Yes' : 'No') : 'Unknown'],
      ],
      (safeName ? command('pacman -Qi -- ' + name) : '') +
        `<a class="link" data-package="${escape(name)}" href="#history">Show package history ${icon('arrow-right')}</a>`,
    )
  }
}

function hardware(kind) {
  const s = data.sample,
    m = data.machine,
    g = s?.gpu,
    r = s?.memory
  if (kind === 'hard-drive') {
    location.hash = 'storage'
    return
  }
  if (kind === 'cpu')
    detail('Processor', [
      ['Model', m?.cpu],
      ['Logical CPUs', m?.cores],
      ['Temperature', temperature(s?.temperature)],
      ['Kernel', m?.kernel],
      ['Uptime', uptime(s?.uptime)],
    ])
  if (kind === 'memory-stick')
    detail(
      'Memory',
      r?.total
        ? [
            ['Total', size(r.total * 1024)],
            ['Available', size(r.available * 1024)],
            ['Swap used', size((r.swap - r.swap_free) * 1024)],
            ['Swap total', size(r.swap * 1024)],
          ]
        : [['Source', '/proc/meminfo unavailable']],
    )
  if (kind === 'gpu')
    detail(
      'Graphics',
      g
        ? [
            ['Model', g.name],
            ['Temperature', temperature(g.temperature)],
            ['Video memory', `${g.used} / ${g.total} MiB`],
          ]
        : [['Source', 'NVIDIA telemetry unavailable']],
      command('nvidia-smi'),
    )
}

function render() {
  navigation()
  $('#content').innerHTML =
    page === 'overview'
      ? overview()
      : page === 'settings'
        ? settings()
        : page === 'storage'
          ? storage()
          : listPage()
  if ($('#rows')) renderRows()
  showSession()
}

function menu(open) {
  $('#backdrop').hidden = !open
  $('#sidebar').classList.toggle('open', open)
  $('#menu').setAttribute('aria-expanded', String(open))
}

let packageQuery = ''
function navigate() {
  const [key, tab, date] = location.hash.slice(1).split('/')
  page = Object.hasOwn(pages, key) ? key : 'overview'
  filter = 'all'
  if (['history', 'services', 'packages', 'updates'].includes(page) && Object.hasOwn(listConfig().tabs, tab))
    filter = tab
  selectedDay = page === 'history' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ''
  query = page === 'history' ? packageQuery : ''
  packageQuery = ''
  offset = 0
  menu(false)
  $('dialog').close()
  if (refreshedAt) render()
  else navigation()
  window.scrollTo(0, 0)
}

async function sample() {
  if (sampling || checking || refreshing || page !== 'overview' || document.hidden || !prefs.interval) return
  sampling = true
  try {
    data.sample = await request('sample')
  } catch {
    data.sample = null
  }
  sampling = false
  if (!$('#metrics')) return
  const focused = document.activeElement.dataset.metric
  $('#metrics').innerHTML = metrics()
  if (focused) document.querySelector(`[data-metric="${focused}"]`)?.focus({ preventScroll: true })
  $('.hero').outerHTML = hero()
}

let timer
function schedule() {
  clearInterval(timer)
  if (prefs.interval) timer = setInterval(sample, prefs.interval * 1000)
}

document.addEventListener('click', async (event) => {
  const el = event.target.closest('button, a, [data-row]')
  if (!el) return
  if (el.id === 'launch') return launchUpgrade()
  const info = el.dataset
  if (el.closest('aside')) menu(false)
  if (info.row != null) inspect(visibleRows[Number(info.row)])
  if (info.metric) hardware(info.metric)
  if (info.close != null) $('dialog').close()
  if (info.shift) {
    offset += pageSize * Number(info.shift)
    renderRows()
    window.scrollTo(0, 0)
  }
  if (info.package) packageQuery = info.package
  if (info.copy != null) {
    try {
      await navigator.clipboard.writeText(el.previousElementSibling.textContent)
      toast('Command copied')
    } catch {
      toast('Select the command to copy it manually')
    }
  }
})
document.addEventListener('input', (event) => {
  if (event.target.id !== 'query') return
  query = event.target.value
  offset = 0
  renderRows()
})
document.addEventListener('change', (event) => {
  const el = event.target
  const key = el.id === 'period' ? 'days' : el.dataset.pref
  if (!key) return
  prefs[key] = key === 'unit' ? el.value : Number(el.value)
  try {
    localStorage.setItem('archpilot', JSON.stringify(prefs))
  } catch {
    toast('Settings apply to this tab only')
  }
  schedule()
  if (el.id === 'period') {
    $('.activity').outerHTML = activity()
    $('#period').focus()
  }
})
$('#menu').onclick = () => menu(true)
$('#backdrop').onclick = () => menu(false)
$('#refresh').onclick = refresh
$('#sync').onclick = checkUpdates
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') menu(false)
})
document.addEventListener('visibilitychange', sample)
window.addEventListener('hashchange', navigate)
navigate()
refresh()
schedule()

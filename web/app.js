import {
  escape,
  icon,
  badge,
  gib,
  size,
  empty,
  readiness,
  news,
  reports,
  diagnostics,
  dependencyIndex,
  relations,
  performancePanel,
  point,
  plot,
  percent,
} from './panels.js'

const $ = (selector) => document.querySelector(selector)
const pages = {
  overview: ['Overview', 'layout-dashboard'],
  monitor: ['Performance', 'activity'],
  processes: ['Processes', 'cpu'],
  packages: ['Packages', 'package'],
  updates: ['Updates', 'cloud-download'],
  services: ['Services', 'cog'],
  storage: ['Storage', 'hard-drive'],
  diagnostics: ['Diagnostics', 'shield-check'],
  history: ['History', 'history'],
  reports: ['Reports', 'file-clock'],
  settings: ['Settings', 'settings'],
}
const data = { machine: null, sample: null, packages: null, history: null, readiness: null, previews: null }
const extra = { processes: undefined, diagnostics: undefined, reports: undefined, dependencies: undefined }
const loading = new Set()
let index = dependencyIndex([])
let archive = {}
let previous = null
const points = []
let processOrder = 'cpu'
let previewPoll
let lastSample = null
const choices = {
  interval: [
    [0, 'Manual'],
    [2, '2 seconds'],
    [5, '5 seconds'],
    [10, '10 seconds'],
    [30, '30 seconds'],
  ],
  unit: [
    ['C', 'Celsius'],
    ['F', 'Fahrenheit'],
  ],
  days: [
    [7, '7 days'],
    [14, '14 days'],
    [30, '30 days'],
  ],
}
const prefs = { interval: 5, unit: 'C', days: 14 }

// Only copy canonical values from the choices used to render the controls.
function setPreference(key, value) {
  if (!Object.hasOwn(choices, key)) return false
  const choice = choices[key].find(([option]) => String(option) === value)
  if (!choice) return false
  prefs[key] = choice[0]
  return true
}

try {
  const saved = JSON.parse(localStorage.getItem('archpilot'))
  for (const key of Object.keys(choices)) {
    const value = saved?.[key]
    if (typeof value === typeof prefs[key]) setPreference(key, String(value))
  }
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
const clock = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
// Keep calendar keys independent of locale formatting and UTC offsets.
const twoDigits = (n) => String(n).padStart(2, '0')
const day = (d) => `${d.getFullYear()}-${twoDigits(d.getMonth() + 1)}-${twoDigits(d.getDate())}`
const shortDate = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const localDate = (iso) => new Date(iso.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'))
const services = () => data.machine?.services
const available = () => (checkedAt ? data.previews.repository : data.packages?.upgrades)
const aur = () => data.previews?.aur
const arrow = icon('chevron-right', 'arrow')
const link = (path, text) => `<a class="link" href="#${path}">${text} ${icon('arrow-right')}</a>`

function uptime(seconds) {
  if (seconds == null) return '—'
  const days = Math.floor(seconds / 86400)
  return `${days ? days + 'd ' : ''}${Math.floor(seconds / 3600) % 24}h ${Math.floor(seconds / 60) % 60}m`
}

function temperature(c) {
  if (!Number.isFinite(Number(c)) || !Number(c)) return ''
  return prefs.unit === 'F' ? Math.round(c * 1.8 + 32) + '°F' : Math.round(c) + '°C'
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
  const blocked = data.readiness?.locked || busy || ['Loading', 'Unavailable', 'Unknown'].includes(phase)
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
  $('#refresh').disabled = refreshing || opening
  document.querySelectorAll('[data-check]').forEach((el) => {
    el.disabled = checking || refreshing || opening || active()
  })
  $('#sync').setAttribute('aria-label', checking ? 'Checking…' : 'Check for updates')
  $('#sync').innerHTML = checking
    ? icon('refresh-cw', 'spin') + '<span>Checking…</span>'
    : icon('cloud-download') + '<span>Check for updates</span>'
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
    if (wasActive) {
      poll = setTimeout(trackUpgrade, 4000)
      toast('Waiting to reconnect to the upgrade session…')
      return
    }
    session = { phase: 'Unknown' }
  }
  showSession()
  if (page === 'reports' && extra.reports && wasActive !== active()) loadPage(true)
  if (active()) {
    poll = setTimeout(trackUpgrade, 1600)
  } else if (wasActive && session.phase !== 'Unknown') {
    if (!['Cancelled', 'Busy'].includes(session.phase)) {
      await refresh()
      if (page === 'updates') location.hash = 'reports'
    }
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

function remember(sample) {
  data.sample = sample
  if (!sample || sample.sampled_ms <= (lastSample?.sampled_ms || 0)) return
  previous = lastSample
  lastSample = sample
  points.push(point(sample, previous))
  if (points.length > 60) points.shift()
}

const lazyPage = () => (page === 'packages' ? 'dependencies' : Object.hasOwn(extra, page) ? page : null)

async function loadPage(force = false) {
  const key = lazyPage()
  if (!key || loading.has(key) || (!force && extra[key] !== undefined)) return
  loading.add(key)
  try {
    extra[key] = await request(key)
  } catch {
    extra[key] = null
  }
  loading.delete(key)
  if (key === 'dependencies') index = dependencyIndex(extra[key])
  if (lazyPage() !== key || refreshing) return
  if (key === 'processes' && $('#rows')) {
    if (!$('dialog').open && !$('#rows').contains(document.activeElement)) renderRows()
  } else if (key !== 'dependencies') render()
  else if ($('dialog').open && $('#dependency-list')) showRelations($('#dependency-list').dataset.name)
}

function usePreviews(p) {
  data.previews = p
  checkedAt = p?.repository && p.repository_ms ? new Date(p.repository_ms) : null
  checking = Boolean(p?.busy)
  clearTimeout(previewPoll)
  if (checking) previewPoll = setTimeout(trackCheck, 900)
}

async function refresh() {
  if (refreshing) return
  refreshing = true
  showSession()
  $('#refresh').classList.add('busy')
  const missing = []
  await Promise.all(
    Object.keys(data).map(async (key) => {
      let result = null
      try {
        result = await request(key)
      } catch {
        /* Show unavailable data below. */
      }
      if (key === 'sample') remember(result)
      else if (key === 'history') {
        archive = result || {}
        data.history = archive.events
      } else if (key === 'previews') usePreviews(result)
      else data[key] = result
      if (!data[key]) missing.push(key)
    }),
  )
  for (const key of Object.keys(extra)) extra[key] = undefined
  index = dependencyIndex([])
  refreshedAt = new Date()
  refreshing = false
  $('#refresh').classList.remove('busy')
  $('#error').hidden = !missing.length
  $('#error').textContent =
    'Unavailable data — ' + missing.join(', ') + '. Check the local server and refresh.'
  render()
  loadPage()
  if (!active()) await trackUpgrade()
}

function checkError(message) {
  checking = false
  $('#error').hidden = false
  $('#error').textContent = message
  showSession()
}

async function trackCheck() {
  const job = data.previews?.busy
  try {
    const p = await request('previews')
    usePreviews(p)
    if (!checking) {
      const label = { Repository: 'Repository', Aur: 'AUR', News: 'News' }[job]
      const result = p[job?.toLowerCase()]
      if (page === 'updates' || page === 'overview') render()
      else navigation()
      if (result) toast(label + ' check finished · ' + count(result.length) + ' results')
      else checkError(label + ' check failed. Check the required tools and network access.')
    }
    showSession()
  } catch {
    checkError('Cannot read check status. Refresh to reconnect.')
  }
}

async function checkUpdates(endpoint = 'check') {
  if (checking || refreshing || active() || opening) return
  checking = true
  showSession()
  try {
    const p = await request(endpoint, 'POST')
    $('#error').hidden = true
    usePreviews(p)
    if (endpoint === 'check' && location.hash !== '#updates') location.hash = 'updates'
    else if (page === 'updates') render()
    toast('Checking ' + { Repository: 'repository mirrors', Aur: 'the AUR', News: 'Arch news' }[p.busy] + '…')
  } catch (error) {
    checkError('Could not start check. ' + error.message)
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
      percent(gpu?.usage),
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
      ${art === 'hard-drive' || points.length < 2 ? `<span class="meter"><i style="width:${value ?? 0}%"></i></span>` : plot(points, art === 'memory-stick' ? 'memory' : art)}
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
    <div class="overview-links">${link('monitor', 'Live performance')}${link('updates', 'Upgrade readiness')}${link('reports', 'Upgrade reports')}</div>
    <div class="split">${maintenance()}${activity()}</div>
    <section class="card recent"><div class="section-head"><h2>Recent activity</h2>${link('history', 'View all')}</div>
    ${recent.length ? changeTable(recent) : empty('No package events available.')}</section>`
}

function table(columns, rows) {
  if (!rows.length) return empty('No matches. Try a different search or filter.')
  return `<div class="scroll"><table><thead><tr>${columns.map((c) => `<th scope="col">${c}</th>`).join('')}<th aria-label="Details"></th></tr></thead>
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
  if (page === 'processes') {
    return {
      rows: extra.processes,
      label: 'processes',
      tabs: { all: 'All', running: 'Running', sleeping: 'Sleeping' },
      match: (r) =>
        filter === 'all' || (filter === 'running' ? r.state.startsWith('R') : /^[SDI]/.test(r.state)),
      heading:
        'CPU is the average over the lifetime of each process. Memory is resident size. Only executable names are shown.',
      render: (rows) =>
        table(
          ['Process', 'PID', 'CPU', 'Memory', 'State'],
          rows.map((r) => [escape(r.name), r.pid, escape(r.cpu) + '%', size(r.rss * 1024), escape(r.state)]),
        ),
    }
  }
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
    const failed = data.previews?.repository_ms && !data.previews.repository
    const source = checkedAt
      ? 'Checked mirrors ' + checkedAt.toLocaleString()
      : (failed ? 'Mirror check failed. Check pacman-contrib, fakeroot and network access. ' : '') +
        'Local pacman database' +
        (pkg?.database_ms ? ' · core.db dated ' + new Date(pkg.database_ms).toLocaleDateString() : '')
    return {
      rows: filter === 'aur' ? aur() : available(),
      label: 'updates',
      tabs: { all: 'Repository updates', aur: 'AUR updates' },
      match: () => true,
      heading:
        filter === 'aur'
          ? (data.previews?.aur_ms
              ? 'Last AUR check · ' + new Date(data.previews.aur_ms).toLocaleString() + '. '
              : '') +
            'Uses yay to query the AUR for installed foreign packages. This sends their names to the AUR.'
          : source +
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
    heading:
      'Package changes, newest first. ' +
      (archive.saved
        ? 'Local archive · up to 25,000 events.'
        : 'Archive unavailable. Showing the current log.') +
      (archive.current ? '' : ' Current log unavailable.'),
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
  return `${page === 'updates' ? upgradePanel() + '<div class="split">' + readiness(data, command) + news(data.previews || {}) + '</div>' : ''}<section class="card list">
    <div class="toolbar"><label class="search">${icon('search')}
      <input id="query" type="search" autocomplete="off" placeholder="Search ${config.label}…" aria-label="Search ${config.label}" value="${escape(query)}">
    </label><span id="results" role="status"></span></div>
    <div class="tabs">${tabs.join('')}${date}
      ${page === 'updates' && filter === 'aur' ? '<button class="secondary" data-check="aur">Check AUR</button>' : ''}
      ${
        page === 'processes'
          ? `<label class="sort">Sort by <select id="process-order">${Object.entries({
              cpu: 'CPU',
              rss: 'Memory',
              pid: 'PID',
              name: 'Name',
            })
              .map(([k, v]) => `<option value="${k}" ${k === processOrder ? 'selected' : ''}>${v}</option>`)
              .join('')}</select></label>`
          : ''
      }
    </div>
    <p class="caption">${escape(config.heading)}</p>
    <div id="rows"></div>
  </section>`
}

function renderRows() {
  const config = listConfig()
  if (!config.rows) $('#results').textContent = ''
  const untrusted =
    (filter === 'orphans' && !data.packages?.orphans_known) ||
    (filter === 'foreign' && !data.packages?.foreign_known)
  if (page === 'processes' && config.rows === undefined) {
    $('#rows').innerHTML = empty('Reading processes…')
    return
  }
  if (page === 'updates' && filter === 'aur' && !config.rows) {
    $('#rows').innerHTML = empty(
      data.previews?.busy === 'Aur'
        ? 'Checking AUR…'
        : data.previews?.aur_ms
          ? 'AUR unavailable. Check yay and network access.'
          : 'Select Check AUR to request a preview.',
    )
    return
  }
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
  if (page === 'processes')
    matches.sort((a, b) =>
      processOrder === 'name'
        ? a.name.localeCompare(b.name)
        : processOrder === 'pid'
          ? a.pid - b.pid
          : b[processOrder] - a[processOrder] || a.pid - b.pid,
    )
  const n = matches.length
  offset = Math.min(offset, Math.max(0, Math.floor((n - 1) / pageSize) * pageSize))
  visibleRows = matches.slice(offset, offset + pageSize)
  const singular = {
    processes: 'process',
    events: 'event',
    services: 'service',
    packages: 'package',
    updates: 'update',
  }
  $('#results').textContent = count(n) + ' ' + (n === 1 ? singular[config.label] : config.label)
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
          filter === 'aur'
            ? 'No newer AUR packages found.'
            : checkedAt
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
  const select = (key) =>
    `<select id="${key}">${choices[key]
      .map(([v, label]) => `<option value="${v}" ${prefs[key] === v ? 'selected' : ''}>${label}</option>`)
      .join('')}</select>`
  return `<section class="card padded"><h2>Dashboard preferences</h2>
    <p>Saved in this browser. Live sampling pauses when the tab is hidden.</p>
    <label class="setting">Hardware refresh ${select('interval')}</label>
    <label class="setting">Temperature ${select('unit')}</label>
    <label class="setting">Package activity ${select('days')}</label>
  </section>
  <section class="card padded"><h2>About ArchPilot</h2>
    <p>ArchPilot 1.0.0 · Built with Blood by Mark Anthony Llego · MIT</p>
    <p>Check for updates queries repository mirrors with checkupdates. Update with yay opens a terminal where you can confirm a full upgrade. Enter passwords only in the terminal.</p>
    <p>Mirror and AUR results are timestamped and held for this server session. Package cache estimates come from a paccache dry run.</p>
  </section>`
}

function detail(title, fields, extra = '') {
  const dialog = $('dialog')
  dialog.innerHTML = `<div class="section-head"><h2 id="dialog-title">${escape(title)}</h2>
    <button class="square" aria-label="Close details" data-close>${icon('x')}</button></div>
    <dl>${fields.map(([k, v]) => `<div><dt>${escape(k)}</dt><dd>${escape(v || '—')}</dd></div>`).join('')}</dl>${extra}`
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  dialog.querySelector('[data-close]').focus()
}

function showRelations(name) {
  const box = $('#dependency-list')
  if (box && box.dataset.name === name) box.innerHTML = relations(index.get(name), index)
}

function inspect(row) {
  if (!row) return
  const name = row.name
  const safeName = /^[a-zA-Z0-9_@.+:-]+$/.test(name)
  if (page === 'processes') {
    detail(name, [
      ['PID', String(row.pid)],
      ['State', row.state],
      ['Average CPU', row.cpu + '%'],
      ['Resident memory', size(row.rss * 1024)],
    ])
  } else if (page === 'services') {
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
    const update = [...(available() || []), ...(aur() || [])].find((item) => item.name === name)
    const pkg = data.packages?.packages.find((p) => p.name === name)
    detail(
      name,
      [
        ['Installed', row.installed || row.version],
        ['Available update', update?.next],
        ['Source', pkg && data.packages.foreign_known ? (pkg.foreign ? 'Foreign' : 'Repository') : 'Unknown'],
        ['Orphaned', pkg && data.packages.orphans_known ? (pkg.orphan ? 'Yes' : 'No') : 'Unknown'],
      ],
      (safeName ? command('pacman -Qi -- ' + name) : '') +
        (page === 'packages'
          ? `<div id="dependency-list" data-name="${escape(name)}">${loading.has('dependencies') ? 'Reading dependencies…' : relations(index.get(name), index)}</div>`
          : '') +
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
            ['Video memory', g.total ? `${g.used} / ${g.total} MiB` : 'Unavailable'],
          ]
        : [['Source', 'GPU telemetry unavailable']],
      (g?.name.includes('NVIDIA') ? command('nvidia-smi') : '') + link('monitor', 'All graphics devices'),
    )
}

function panel() {
  if (page === 'monitor')
    return `<div class="section-head intro"><p>Last 60 samples in this tab · ${prefs.interval ? 'Every ' + prefs.interval + ' seconds while visible' : 'Manual refresh'}</p>${link('processes', 'Processes')}</div><div class="panel-stack" id="performance">${performancePanel(data.sample, previous, points, temperature)}</div>`
  if (page === 'diagnostics' || page === 'reports') {
    if (extra[page] === undefined) return '<div class="empty" role="status">Reading ' + page + '…</div>'
    return page === 'diagnostics'
      ? diagnostics(extra.diagnostics, temperature)
      : reports(extra.reports, session)
  }
  if (page === 'overview') return overview()
  if (page === 'storage') return storage()
  if (page === 'settings') return settings()
  return listPage()
}

function render() {
  const focused = document.activeElement
  const expanded = $('#configs')?.open
  const cursor = focused?.id === 'query' ? focused.selectionStart : null
  navigation()
  $('#content').innerHTML = panel()
  if ($('#rows')) renderRows()
  if (expanded && $('#configs')) $('#configs').open = true
  if (cursor != null && $('#query')) {
    $('#query').focus({ preventScroll: true })
    $('#query').setSelectionRange(cursor, cursor)
  }
  showSession()
}

function menu(open) {
  $('#backdrop').hidden = !open
  $('#sidebar').classList.toggle('open', open)
  $('#menu').setAttribute('aria-expanded', String(open))
  $('main').inert = open
  if (open) $('#sidebar a[aria-current]')?.focus()
}

let packageQuery = ''
function navigate() {
  const [key, tab, date] = location.hash.slice(1).split('/')
  page = Object.hasOwn(pages, key) ? key : 'overview'
  filter = 'all'
  if (
    ['history', 'services', 'packages', 'updates', 'processes'].includes(page) &&
    Object.hasOwn(listConfig().tabs, tab)
  )
    filter = tab
  selectedDay = page === 'history' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ''
  query = page === 'history' ? packageQuery : ''
  packageQuery = ''
  offset = 0
  menu(false)
  $('dialog').close()
  if (refreshedAt) {
    render()
    loadPage(page === 'processes' || page === 'reports')
    $('#content').focus({ preventScroll: true })
  } else navigation()
  window.scrollTo(0, 0)
}

async function sample() {
  if (sampling || refreshing || document.hidden || !prefs.interval) return
  if (page === 'processes') return loadPage(true)
  if (page !== 'overview' && page !== 'monitor') return
  sampling = true
  try {
    remember(await request('sample'))
  } catch {
    data.sample = null
  }
  sampling = false
  if ($('#performance'))
    $('#performance').innerHTML = performancePanel(data.sample, previous, points, temperature)
  if (!$('#metrics')) return
  const focused = document.activeElement?.dataset.metric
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
  if (el.classList.contains('skip')) {
    event.preventDefault()
    $('#content').focus()
    return
  }
  if (el.id === 'launch') return launchUpgrade()
  if (el.dataset.check) return checkUpdates(el.dataset.check)
  if (el.dataset.dependency) {
    const target = data.packages?.packages.find((row) => row.name === el.dataset.dependency)
    if (target) inspect(target)
    return
  }
  const info = el.dataset
  if (el.closest('aside')) {
    menu(false)
    if (el.hash === location.hash) $('#content').focus()
  }
  if (info.row != null) inspect(visibleRows[Number(info.row)])
  if (info.metric) hardware(info.metric)
  if (info.close != null) $('dialog').close()
  if (info.shift) {
    offset += pageSize * Number(info.shift)
    renderRows()
    $('#rows td button')?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
  if (info.package) {
    packageQuery = info.package
    $('dialog').close()
  }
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
  if (el.id === 'process-order') {
    processOrder = el.value
    offset = 0
    renderRows()
    return
  }
  const key = el.id === 'period' ? 'days' : el.id
  if (!setPreference(key, el.value)) return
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
function closeMenu() {
  menu(false)
  $('#menu').focus()
}
$('#backdrop').onclick = closeMenu
$('#close-menu').onclick = closeMenu
matchMedia('(max-width:1080px)').addEventListener('change', () => menu(false))
$('#refresh').onclick = refresh
$('#sync').onclick = () => checkUpdates()
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#sidebar').classList.contains('open')) closeMenu()
})
document.addEventListener('visibilitychange', sample)
window.addEventListener('hashchange', navigate)
navigate()
refresh()
schedule()

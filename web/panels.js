export const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )

export const icon = (name, cls = '') =>
  `<svg class="icon ${cls}" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`
export const badge = (text, color = '') => `<span class="badge ${color}">${escape(text)}</span>`
export const gib = (bytes) => (bytes / 2 ** 30).toFixed(1)
export const size = (bytes) => (bytes < 2 ** 30 ? `${Math.round(bytes / 2 ** 20)} MiB` : `${gib(bytes)} GiB`)
export const empty = (text) => `<div class="empty">${escape(text)}</div>`
const when = (ms) => new Date(ms).toLocaleString()
const value = (n, unit = '') => (n == null ? 'Unavailable' : escape(n) + unit)
const tile = (name, text, color = 'blue') =>
  `<div class="datum ${color}"><span>${escape(name)}</span><strong>${escape(text)}</strong></div>`
const line = (label, text, color = '') =>
  `<div class="check-line"><span>${escape(label)}</span>${badge(text, color)}</div>`

function configuration(path, command) {
  const file = `<code class="file">${escape(path)}</code>`
  // Only offer a copyable terminal command for simple absolute paths.
  if (!/^\/[A-Za-z0-9_+@.\/-]+$/.test(path)) return file
  const original = path.replace(/\.(pacnew|pacorig|pacsave(?:\.\d+)?)$/, '')
  return file + command(`diff -u -- ${original} ${path}`)
}

export function readiness(data, command) {
  const r = data.readiness
  const failed = data.machine?.services?.filter((s) => s.state === 'failed').length
  const lock = r?.locked
  const check = (label, flag, yes, no) =>
    flag == null ? line(label, 'Unknown') : line(label, flag ? yes : no, flag ? 'gold' : 'mint')
  const disks = ['/', '/boot']
    .map((path) => {
      const v = data.machine?.volumes.find((row) => row.path === path)
      if (!v) return path === '/' ? line('Free on /', 'Unknown') : ''
      const low = v.available < (path === '/' ? 2 * 2 ** 30 : 256 * 2 ** 20)
      return line('Free on ' + path, size(v.available) + (low ? ' · Low' : ''), low ? 'gold' : 'mint')
    })
    .join('')
  return `<section class="card padded"><div class="section-head"><h2>Upgrade readiness</h2>${icon('shield-check')}</div>
    <p>Local checks at last refresh. Space warnings use 2 GiB for root and 256 MiB for a separate boot volume. Actual requirements vary.</p>
    ${check('Pacman database', lock, 'Locked', 'Unlocked')}
    ${disks}
    ${check('Running kernel modules', r?.modules == null ? null : !r.modules, 'Missing', 'Present')}
    <a href="#services/failed">${line('Failed services', failed ?? 'Unknown', failed ? 'gold' : '')}</a>
    <details id="configs"><summary>Configuration files · ${r?.configs?.length ?? 'Unknown'}</summary>
    ${r?.configs ? r.configs.map((path) => configuration(path, command)).join('') || '<p>No pending files found.</p>' : '<p>Install pacman-contrib to scan with pacdiff.</p>'}
    <p>Compare files in a terminal. Review merges separately with <code>pacdiff</code>. The dashboard only reads file names.</p></details>
  </section>`
}

export function news(previews) {
  const p = previews
  return `<section class="card padded"><div class="section-head"><h2>Arch news</h2>
    <button class="secondary" data-check="news">${icon('refresh-cw')} ${p.news_ms ? 'Refresh news' : 'Load news'}</button></div>
    <p>Check official announcements for manual steps before upgrading. Loading contacts archlinux.org.</p>
    ${p.news_ms ? `<small>Last attempt · ${when(p.news_ms)}</small>` : ''}
    <div class="stories">${
      p.news
        ?.map(
          (item) => `<a class="story" href="${escape(item.link)}" target="_blank" rel="noopener noreferrer">
      ${/manual intervention|action required/i.test(item.title) ? badge('Review', 'gold') : ''}
      ${escape(item.title)} ${icon('external-link')}<small>${escape(item.date)}</small></a>`,
        )
        .join('') ?? (p.news_ms ? '<p>News unavailable. Check curl and network access.</p>' : '')
    }</div>
    <a class="link" href="https://archlinux.org/news/" target="_blank" rel="noopener noreferrer">All announcements ${icon('external-link')}</a>
  </section>`
}

export function relations(row, index) {
  if (!row) return '<p class="muted">Dependency details unavailable.</p>'
  const chips = (label, names) => `<section class="relations"><h3>${label} · ${names.length}</h3>
    ${
      names
        .map((raw) => {
          const name = raw.split(/[<>=]/)[0]
          const choices = index.has(name) ? [name] : index.providers.get(name) || []
          if (!choices.length) return `<span class="chip">${escape(raw)}</span>`
          return choices
            .map(
              (target) =>
                `<button class="chip" data-dependency="${escape(target)}">${escape(raw)}${name === target ? '' : ' · ' + escape(target)}</button>`,
            )
            .join('')
        })
        .join('') || '<span class="muted">None</span>'
    }</section>`
  return `<p class="muted">${escape(row.reason)} · ${escape(row.size)}</p>
    ${chips('Depends on', row.depends)}${chips('Required by', row.required_by)}`
}

export function dependencyIndex(rows) {
  const index = new Map()
  index.providers = new Map()
  for (const row of rows || []) {
    index.set(row.name, row)
    for (const raw of row.provides) {
      const name = raw.split(/[<>=]/)[0]
      const choices = index.providers.get(name) || []
      if (!choices.includes(row.name)) choices.push(row.name)
      index.providers.set(name, choices)
    }
  }
  return index
}

const speed = (n) =>
  n == null
    ? '—'
    : n < 1024
      ? Math.round(n) + ' B/s'
      : n < 2 ** 20
        ? (n / 1024).toFixed(1) + ' KiB/s'
        : (n / 2 ** 20).toFixed(1) + ' MiB/s'
export function rates(sample, previous) {
  const seconds = (sample.sampled_ms - previous?.sampled_ms) / 1000
  return sample.network.map((row) => {
    const before = previous?.network.find((old) => old.name === row.name)
    const rate = (key) =>
      before && seconds > 0 && row[key] >= before[key] ? (row[key] - before[key]) / seconds : null
    return { ...row, down: rate('received'), up: rate('sent') }
  })
}

export function point(sample, previous) {
  const links = rates(sample, previous).filter((row) => row.name !== 'lo')
  function sum(key) {
    const available = links.filter((row) => row[key] != null)
    return available.length ? available.reduce((total, row) => total + row[key], 0) : null
  }
  const m = sample.memory
  return {
    at: sample.sampled_ms,
    cpu: sample.cpu,
    memory: m.total ? Math.round((100 * (m.total - m.available)) / m.total) : null,
    gpu: percent(sample.gpu?.usage),
    temp: sample.temperature || null,
    down: sum('down'),
    up: sum('up'),
  }
}

export function percent(raw) {
  return raw != null && String(raw).trim() && Number.isFinite(Number(raw)) && +raw >= 0 && +raw <= 100
    ? +raw
    : null
}

export function plot(points, key, max = 100) {
  const values = points.map((p) => p[key])
  const top = max || Math.max(1, ...values)
  const path = values
    .map((v, i) => {
      if (v == null) return ''
      const x = values.length === 1 ? 150 : 2 + (296 * i) / (values.length - 1)
      const y = 56 - Math.min(1, Math.max(0, v / top)) * 52
      return `${values[i - 1] == null ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}h.3`
    })
    .join('')
  return `<svg aria-hidden="true" class="plot" viewBox="0 0 300 60" preserveAspectRatio="none"><path vector-effect="non-scaling-stroke" d="${path}"/></svg>`
}

export function performancePanel(sample, previous, points, temperature) {
  if (!sample) return empty('Live readings unavailable. Refresh to retry.')
  const last = points.at(-1)
  const chart = (label, key, color, format, max) => {
    const series = points.map((p) => p[key]).filter((v) => v != null)
    return `<div class="card padded trend ${color}"><div class="section-head"><h2>${label}</h2>
      <strong>${last?.[key] == null ? '—' : format(last[key])}</strong></div>
      ${plot(points, key, max)}
      <small>${series.length ? 'Low ' + format(Math.min(...series)) + ' · High ' + format(Math.max(...series)) : 'Waiting for readings'}</small></div>`
  }
  const pct = (v) => v + '%'
  return `<div class="trend-grid">
    ${chart('CPU', 'cpu', 'blue', pct)}${chart('Memory', 'memory', 'purple', pct)}
    ${chart('GPU', 'gpu', 'mint', pct)}${chart('CPU temperature', 'temp', 'gold', temperature, 120)}
    ${chart('Receive', 'down', 'blue', speed, 0)}${chart('Send', 'up', 'mint', speed, 0)}
  </div><section class="card padded"><h2>Network interfaces</h2>
    <p>Rates use consecutive samples. Charts sum interfaces other than loopback.</p>
    ${
      rates(sample, previous)
        .map(
          (row) => `<div class="reading"><b>${escape(row.name)} ${badge(row.state || 'unknown')}</b>
       <span>↓ ${speed(row.down)} · ${size(row.received)}</span><span>↑ ${speed(row.up)} · ${size(row.sent)}</span></div>`,
        )
        .join('') || empty('No interfaces visible.')
    }
    </section>
    <section class="card padded"><h2>Graphics &amp; power</h2>
    ${
      sample.graphics
        .map(
          (
            g,
          ) => `<div class="reading"><b>${escape(g.name)}</b><span>${value(percent(g.usage), '% load')} ${temperature(g.temperature)}</span>
      <span>${g.total ? g.used + ' / ' + g.total + ' MiB' : ''} ${g.clock ? g.clock + ' MHz' : ''}</span></div>`,
        )
        .join('') || '<p>No GPU detected.</p>'
    }
    ${
      sample.batteries
        .map(
          (
            b,
          ) => `<div class="reading"><b>${escape(b.name)} · ${escape(b.state)}</b><span>Charge ${value(b.charge, '%')}</span>
      <span>Health ${value(b.health, '%')} · Cycles ${value(b.cycles)}</span></div>`,
        )
        .join('') || '<p>No battery detected.</p>'
    }
    </section>`
}

export function diagnostics(data, temperature) {
  if (!data) return empty('Diagnostics unavailable.')
  const { boot, drives, snapshots } = data
  return `<section class="card padded"><div class="section-head"><h2>Boot time</h2>${icon('timer')}</div>
    <p class="multiline">${escape(boot.time || 'Boot timing unavailable. Check systemd access.')}</p>
    ${
      boot.slow?.length
        ? `<h3>Slowest units</h3><p>Startup durations can overlap.</p>
    ${boot.slow.map((u) => line(u.unit, u.elapsed)).join('')}`
        : '<p>Unit timing unavailable.</p>'
    }</section>
    <section class="card padded"><div class="section-head"><h2>Drive health</h2>${icon('hard-drive')}</div>
    <p>Up to eight NVMe and sd devices. SMART readings require smartmontools and device access.</p>
    ${
      drives
        ?.map((d) => {
          const h = d.health
          return `<div class="drive">${line(d.model + ' · /dev/' + d.name, h.passed == null ? 'SMART unavailable' : h.passed ? 'SMART passed' : 'SMART failed', h.passed == null ? '' : h.passed ? 'mint' : 'red')}
      <div class="datums">${tile('Capacity', d.sectors ? size(d.sectors * 512) : '—')}${tile('Temperature', temperature(h.temperature) || '—', 'gold')}
        ${tile('Power-on hours', h.hours ?? '—')}${tile('Endurance used', h.wear == null ? '—' : h.wear + '%')}${tile('Media errors', h.errors ?? '—', h.errors ? 'red' : 'mint')}</div></div>`
        })
        .join('') || empty('No supported drives visible.')
    }</section>
    <section class="card padded"><div class="section-head"><h2>Btrfs snapshots</h2>${icon('layers')}</div>
      <p>Snapshots visible on the root filesystem. Verify your recovery plan independently.</p>
      ${snapshots ? snapshots.map((s) => line(s.path, 'ID ' + s.id)).join('') || empty('No snapshots listed.') : empty('Unavailable. Requires Btrfs, btrfs-progs and permission to list subvolumes.')}
    </section>`
}

export function reports(rows, session) {
  if (!rows) return empty('Report storage unavailable. Check your state directory.')
  if (!rows.length) return empty('Reports appear after a confirmed upgrade through ArchPilot.')
  const group = (label, items) => `<details><summary>${label} · ${items?.length ?? 'Unknown'}</summary>
    ${items ? items.map((v) => `<span class="file">${escape(v)}</span>`).join('') || 'None' : 'Comparison unavailable.'}</details>`
  return rows
    .map((row) => {
      const phase =
        row.phase === 'Running' && !(session.id === row.id && session.phase === 'Running')
          ? 'Incomplete'
          : row.phase
      return `<section class="card padded"><div class="section-head"><h2>${when(row.id)}</h2>
      ${badge(phase, phase === 'Finished' ? 'mint' : 'gold')}</div>
      <p>${row.ended_ms ? 'Ended ' + when(row.ended_ms) : 'No end time recorded'}. Changes observed during this session.</p>
      ${row.kernel_changed ? '<p class="notice">Kernel packages changed. Review whether to reboot.</p>' : ''}
      <div class="datums">${tile('Package changes', row.changes?.length ?? '—')}${tile('New failures', row.failed?.length ?? '—', 'gold')}${tile('New config files', row.configs?.length ?? '—', 'purple')}</div>
      ${group(
        'Packages',
        row.changes?.map(
          (c) => c.action + ' · ' + c.name + ' · ' + (c.previous ? c.previous + ' → ' : '') + c.version,
        ),
      )}
      ${group('Newly failed services', row.failed)}${group('New configuration files', row.configs)}
    </section>`
    })
    .join('')
}

const $ = id => document.getElementById(id)
const themeButtons = document.querySelectorAll('.theme button')

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme
  for (const button of themeButtons) {
    button.setAttribute('aria-pressed', button.dataset.theme === theme)
  }
}

applyTheme(load('theme') === 'light' ? 'light' : 'dark')
for (const button of themeButtons) {
  button.onclick = () => {
    applyTheme(button.dataset.theme)
    store('theme', button.dataset.theme)
  }
}

let timer
function load(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || '[]')
  } catch {
    return []
  }
}
function store(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify(data))
  } catch {
    notify('Browser storage unavailable. Changes are in memory only.')
  }
}
function notify(message) {
  $('toast').textContent = message
  $('toast').hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => $('toast').hidden = true, 3500)
}
function node(tag, text, className = '') {
  const item = document.createElement(tag)
  item.textContent = text
  item.className = className
  return item
}
sessionStorage.removeItem('exchangeSession')
let session = sessionStorage.getItem('exchangeCsrf')
let lockTimer
function lock() {
  sessionStorage.removeItem('exchangeCsrf')
  document.body.hidden = true
  location.reload()
}

function resetLock() {
  clearTimeout(lockTimer)
  lockTimer = setTimeout(lock, 30 * 60 * 1000)
}

async function api(path, data = {}, signal) {
  const result = await fetch(path, {
    method: 'POST', signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Exchange-Client': 'local',
      'X-CSRF': session || ''
    },
    body: JSON.stringify(data)
  })
  const payload = await result.json()
  if (result.status === 401 && session) {
    lock()
  }
  if (!result.ok) {
    throw Object.assign(Error(payload.error), { status: result.status })
  }
  if (path !== '/changes') {
    resetLock()
  }
  return payload
}


async function start() {
  const result = await api('/workspace')
  $('loginPanel').remove()
  $('toast').insertAdjacentHTML('beforebegin', result.html)
  $('workspace').hidden = $('shortcuts').hidden = $('logout').hidden = false
  $('import').hidden = !load('saved').length
  $('library').innerHTML = result.entries
  workspace(result.item, result.team, result.revision)
}

$('login').onsubmit = async event => {
  event.preventDefault()
  $('enter').disabled = true
  try {
    const form = event.currentTarget
    const result = await api(form.getAttribute('action'), {
      username: $('username').value.trim(), password: $('password').value, repeat: $('repeat').value, invite: $('invite').value.trim()
    })
    session = result.csrf
    sessionStorage.setItem('exchangeCsrf', session)
    await start()
  } catch (error) {
    if ($('enter')) {
      $('enter').disabled = false
      $('loginError').textContent = error.message
    } else {
      notify(error.message)
    }
  }
}
if (session) {
  $('loginPanel').hidden = true
  start().catch(error => {
    $('loginPanel').hidden = false
    notify(error.message)
  })
}

function workspace(initial, team, revision) {
  function tabs(id, onChange) {
    const buttons = [...$(id).children]
    buttons.forEach((button, i) => {
      button.setAttribute('aria-pressed', i === 0)
      button.onclick = () => {
        buttons.forEach(other => {
          other.classList.toggle('active', other === button)
          other.setAttribute('aria-pressed', other === button)
        })
        onChange(i)
      }
    })
  }
  tabs('tabs', index => {
    Array.from($('panes').children).forEach((panel, i) => panel.hidden = index !== i)
  })
  tabs('views', index => {
    view = index
    display()
  })
  tabs('libraryTabs', index => {
    historyMode = index === 1
    renderLibrary()
  })

  let shared, current, requestOrigin, historyMode = false, view = 0, response, pending

  // Team tools share one dialog. Render user content only as text.
  const modal = $('teamDialog')
  const content = $('teamContent')
  const environment = () => team.environments.find(row => row.name === $('environment').value)
  for (const env of team.environments) {
    $('environment').add(new Option(env.name, env.name))
  }
  function panel(title, description = '') {
    $('teamTitle').textContent = title
    $('teamError').textContent = ''
    content.replaceChildren()
    if (description) {
      content.append(node('p', description))
    }
    if (!modal.open) {
      modal.showModal()
    }
  }
  modal.onclose = () => content.replaceChildren()
  function handle(fn) {
    return async () => {
      try {
        await fn()
      } catch (error) {
        if (modal.open) {
          $('teamError').textContent = error.message
        } else {
          notify(error.message)
        }
      }
    }
  }
  function button(label, fn, parent = content) {
    const action = node('button', label)
    action.onclick = handle(fn)
    parent.append(action)
    return action
  }
  function field(label, value = '', type = 'text') {
    const wrapper = node('label', label)
    const input = document.createElement(type === 'textarea' ? 'textarea' : 'input')
    if (type !== 'textarea') {
      input.type = type
    }
    input.autocomplete = 'off'
    input.value = value
    wrapper.append(input)
    content.append(wrapper)
    return input
  }
  function showEnvironment() {
    $('base').textContent = environment().base || 'Direct URL'
    $('environment').classList.toggle('bad', environment().name === 'Production')
  }
  $('environment').onchange = () => {
    showEnvironment()
    $('url').oninput()
  }
  showEnvironment()
  // Refresh the sidebar without replacing an open draft or extending the session.
  setInterval(() => {
    if (!document.hidden && !pending && !modal.open) {
      update('/changes', { revision })
    }
  }, 15000)
  $('refresh').onclick = () => update('/refresh')
  $('settings').onclick = handle(async () => {
    await update('/refresh')
    const env = environment()
    panel(env.name + ' · ' + team.username + ' · ' + team.role, 'Use {{baseUrl}}/path in a request. Changing the base requires everyone to re-enter their credentials.')
    if (team.admin) {
      button('Members & access', members)
      button('Security log', async () => {
        const rows = await api('/audit')
        panel('Security log', 'Latest 100 events')
        for (const row of rows) {
          content.append(node('p', new Date(row.time).toLocaleString() + ' · ' + row.actor + ' · ' + row.event + ' ' + row.subject))
        }
      })
      const base = field('Team base URL', env.base)
      button('Update URL for everyone', async () => {
        team = await api('/environment', { environment: env.name, base: base.value, previous: env.base })
        showEnvironment()
        modal.close()
        notify('Team URL saved')
      })
      button('Invite teammate', async () => {
        const { code } = await api('/invite')
        panel('One-time invitation', 'Send this code privately. Your teammate enters it on the sign-in page with a new username and password. Expires in 24 hours. New members start as viewers.')
        field('Invitation code', code).select()
      })
    }
    if (!env.base) {
      content.append(node('p', 'The owner must set an HTTPS base URL before credentials can be saved.'))
      return
    }
    content.append(node('h3', 'My credentials · ' + env.base))
    content.append(node('p', 'Use these placeholders as header values, e.g. Bearer {{accessToken}}. Saving replaces all four fields.'))
    const inputs = {}
    for (const name of ['accessToken','clientId','apiKey','password']) {
      inputs[name] = field('{{' + name + '}}', '', 'password')
    }
    async function credentials(clear) {
      const data = { environment: env.name, base: env.base, clear }
      for (const [name, input] of Object.entries(inputs)) {
        data[name] = input.value
      }
      team = await api('/credentials', data)
      modal.close()
      notify(clear ? 'Credentials removed' : 'Personal credentials saved')
    }
    button(env.configured ? 'Replace my credentials' : 'Save my credentials', () => credentials(false))
    if (env.configured) {
      button('Clear mine', () => credentials(true))
    }
  })

  async function publish(data) {
    try {
      const result = await api('/publish', data)
      modal.close()
      $('filter').value = ''
      $('libraryTabs').firstElementChild.click()
      await update('/select', { id: result.id })
      notify(data.archive ? 'Archived · restore from Activity' : 'Team version saved')
    } catch (error) {
      if (error.status === 409) {
        await versions(data.id, data)
        $('teamError').textContent = error.message
      } else {
        throw error
      }
    }
  }
  async function members() {
    const rows = await api('/members')
    panel('Members & access', 'Viewers can send requests. Editors can also publish. Changing permissions signs the member out everywhere.')
    button('Cancel pending invitations', async () => {
      await api('/cancel-invites')
      modal.close()
      notify('Pending invitations canceled')
    })
    for (const row of rows) {
      const line = node('div', '', 'teamBar')
      const role = document.createElement('select')
      role.setAttribute('aria-label', 'Role for ' + row.username)
      for (const name of ['Viewer','Editor','Disabled']) {
        role.add(new Option(name, name))
      }
      role.value = row.role
      const label = node('label', 'Production')
      const production = document.createElement('input')
      production.type = 'checkbox'
      production.checked = !!row.production
      label.append(production)
      line.append(node('b', row.username), role, label)
      button('Apply', async () => {
        await api('/permissions', { username: row.username, role: role.value, production: production.checked })
        await members()
        $('teamError').textContent = 'Access updated for ' + row.username
      }, line)
      content.append(line)
    }
  }

  function share() {
    if (team.role === 'Viewer') {
      notify('Editor access required.')
      return
    }
    if (pending) {
      return
    }
    panel(shared ? 'Save team version' : 'Publish a team copy',
      'Everyone can read all versions forever. Review the URL, headers, body and notes for secrets or personal data. Use header placeholders for credentials.')
    const collection = field('Collection / folder', shared?.collection || 'Team')
    const docs = field('Documentation', shared?.documentation || '', 'textarea')
    const comment = field('What changed? (optional)', shared?.comment || '')
    button(shared ? 'Save version' : 'Publish to team', () => publish({
      ...fields(), id: shared?.id, version: shared?.version, collection: collection.value,
      documentation: docs.value, comment: comment.value
    }))
    if (shared) {
      button('Archive', () => publish({ id: current, version: shared.version, archive: true }))
    }
  }
  $('publish').onclick = share
  $('versions').onclick = handle(() => versions(current))
  function compare(before, after) {
    const box = node('div', '', 'difference')
    for (const key of Object.keys(before)) {
      const old = JSON.stringify(before[key], null, 2)
      const next = JSON.stringify(after[key], null, 2)
      if (old !== next) {
        box.append(node('b', key), node('code', '− ' + old, 'bad'), node('code', '+ ' + next, 'success'))
      }
    }
    if (!box.children.length) {
      box.append(node('p', 'No changes to the definition.'))
    }
    content.append(box)
  }
  const when = row => row.author + ' · ' + new Date(row.time).toLocaleString()
  async function versions(id, draft) {
    const rows = await api('/versions', { id })
    const latest = rows[0]
    panel(latest.item.name + ' · v' + latest.version, latest.archived ? 'Archived' : when(latest))
    if (draft) {
      content.append(node('h3', 'Latest → your draft'))
      compare(latest.item, draft)
      if (!draft.archive && !draft.restore) {
        button('Keep editing my draft against v' + latest.version, () => {
          modal.close()
          openRequest({ ...draft, id, shared: true, version: latest.version, group: draft.collection })
        })
      }
    }
    button('Load latest', async () => {
      modal.close()
      await update('/select', { id })
    }).hidden = !!latest.archived
    const choices = rows.map(row => new Option('v' + row.version, row.version))
    const from = document.createElement('select')
    const to = document.createElement('select')
    from.setAttribute('aria-label', 'Compare from')
    to.setAttribute('aria-label', 'Compare to')
    from.append(...choices)
    to.append(...choices.map(option => option.cloneNode(true)))
    from.selectedIndex = Math.min(1, rows.length - 1)
    content.append(from, ' → ', to)
    button('Compare', () => {
      content.querySelector('.comparison')?.remove()
      compare(rows[from.selectedIndex].item, rows[to.selectedIndex].item)
      const diff = content.lastChild
      diff.classList.add('comparison')
      to.nextSibling.after(diff)
    })
    if (team.admin) {
      button('Redact entire history', async () => {
        if (!confirm('Permanently erase the contents and comments of every version of this request? Rotate exposed credentials separately.')) {
          return
        }
        await api('/redact', { id, version: latest.version })
        modal.close()
        if (current === id) {
          openRequest({})
        }
        await update('/refresh')
      })
    }
    for (const row of rows) {
      const details = document.createElement('details')
      details.append(node('summary', 'v' + row.version + ' · ' + when(row) + ' · ' + row.comment),
        node('code', JSON.stringify(row.item, null, 2)))
      if (team.role !== 'Viewer') {
        button('Restore as new version', () => publish({ id, version: latest.version, restore: row.version }), details)
      }
      content.append(details)
    }
  }
  async function activity(runs = false, offset = 0) {
    const rows = await api('/activity', { runs, offset })
    panel('Team activity', runs ? 'Executions · newest first' : 'Changes · select a request to review its versions')
    button('Changes', () => activity())
    button('Executions', () => activity(true))
    for (const row of rows.slice(0, 50)) {
      const line = node('div', '', 'event')
      const label = row.name + (row.version ? ' · v' + row.version : '')
      if (runs) {
        line.append(node('b', row.method + ' ' + label), node('span',
          row.environment + ' · ' + row.status + ' · ' + row.duration + ' ms'))
      } else {
        button(label, () => versions(row.id), line)
        line.append(node('span', row.comment))
      }
      line.append(node('small', when(row)))
      content.append(line)
    }
    if (!rows.length) {
      content.append(node('p', 'No activity yet.'))
    }
    if (offset) {
      button('Newer', () => activity(runs, offset - 50))
    }
    if (rows.length > 50) {
      button('Older', () => activity(runs, offset + 50))
    }
  }
  $('activity').onclick = handle(() => activity())

  function renderLibrary() {
    const query = $('filter').value.toLowerCase()
    let count = 0
    let heading
    for (const entry of $('library').children) {
      if (entry.tagName === 'H3') {
        heading = entry
        heading.hidden = true
        continue
      }
      const matches = (heading.textContent + ' ' + entry.textContent + ' ' + entry.title).toLowerCase().includes(query)
      entry.hidden = !matches || heading.dataset.history !== String(historyMode)
      entry.classList.toggle('chosen', current === entry.dataset.id)
      entry.setAttribute('aria-current', String(current === entry.dataset.id))
      if (!entry.hidden) {
        heading.hidden = false
        count++
      }
    }
    $('empty').textContent = query ? 'No matching requests' : historyMode ? 'No recent requests' : 'No saved requests yet'
    $('empty').hidden = count > 0
    $('clear').hidden = !historyMode || !$('library').querySelector('[data-history="true"]')
  }

  async function update(path, data = {}) {
    try {
      const result = await api(path, data)
      if (path === '/changes' && !result.team) {
        return true
      }
      revision = result.revision
      team = result.team
      showEnvironment()
      $('library').innerHTML = result.entries
      if (shared && !result.item) {
        const selected = [...$('library').querySelectorAll('.entry')].find(row => row.dataset.id === current)
        if (Number(selected?.dataset.version) !== shared.version) {
          $('versions').textContent = 'Updated · review versions'
        }
      }
      if (result.item) {
        openRequest(result.item)
      } else {
        renderLibrary()
      }
      return true
    } catch (error) {
      notify(error.message)
      return false
    }
  }
  $('library').after(Object.assign(node('small','No matching requests'), {id:'empty'}))
  $('library').onclick = event => {
    const button = event.target.closest('.entry')
    if (button && !pending) {
      update('/select', { id: button.dataset.id })
    }
  }
  $('filter').oninput = renderLibrary
  $('clear').onclick = () => update('/clear')

  // Query parameters stay in sync with the URL. Keep duplicate keys in order.
  function pairs(id) {
    const entries = []
    for (const row of $(id).querySelectorAll('.pair')) {
      const [enabled, key, value] = row.querySelectorAll('input')
      if (enabled.checked && key.value) {
        entries.push([key.value, value.value])
      }
    }
    return entries
  }
  function changed(id) {
    const entries = pairs(id)
    $(id === 'params' ? 'pc' : 'hc').textContent = entries.length || ''
    if (id === 'params') {
      const [path, fragment] = $('url').value.split(/#(.*)/s)
      const query = new URLSearchParams(entries).toString()
      $('url').value = path.split('?')[0] + (query ? '?' + query : '') + (fragment ? '#'+fragment : '')
    }
  }
  function table(id, entries) {
    const fragment = $('gridTemplate').content.cloneNode(true)
    const grid = fragment.querySelector('.table')
    const plus = fragment.querySelector('.add')
    function add(key = '', value = '') {
      const row = $('pairTemplate').content.firstElementChild.cloneNode(true)
      const [, name, field] = row.querySelectorAll('input')
      name.value = key
      field.value = value
      name.oninput = () => {
        field.type = /auth|cookie|token|key|secret|pass|client.?id/i.test(name.value) ? 'password' : 'text'
      }
      name.oninput()
      row.querySelector('button').onclick = () => {
        row.remove()
        changed(id)
      }
      row.oninput = () => changed(id)
      grid.append(row)
    }
    for (const [key, value] of entries) {
      add(key, value)
    }
    add()
    plus.textContent = id === 'params' ? '+ Add parameter' : '+ Add header'
    plus.onclick = () => {
      add()
      grid.lastChild.children[1].focus()
    }
    $(id).replaceChildren(fragment)
    $(id === 'params' ? 'pc' : 'hc').textContent = entries.length || ''
  }
  let tokenOrigin
  function destination() {
    try {
      return new URL($('url').value.replace(/^\{\{baseUrl\}\}/, environment().base)).origin
    } catch {
      return null
    }
  }
  $('token').oninput = () => {
    tokenOrigin = destination()
  }
  $('url').oninput = () => {
    if ($('token').value && tokenOrigin !== destination()) {
      $('token').value = ''
      notify('Destination changed. Bearer token cleared.')
    }
    const raw = $('url').value.split('#')[0]
    table('params', raw.includes('?') ? [...new URLSearchParams(raw.slice(raw.indexOf('?')+1))] : [])
  }
  $('method').onchange = () => {
    const method = $('method').value
    $('method').className = method
    $('body').disabled = ['GET','HEAD'].includes(method)
    $('bodyInfo').textContent = $('body').disabled ? method+' sends no body' : 'Content-Type is set automatically unless specified'
  }
  function openRequest(item) {
    if (pending) {
      notify('Cancel the active request first.')
      return
    }
    current = item.id
    shared = item.shared ? item : null
    $('publish').hidden = team.role === 'Viewer'
    $('versions').hidden = !shared
    $('versions').textContent = 'Versions · v' + item.version
    $('notes').textContent = item.documentation || ''
    $('save').hidden = !!shared
    $('publish').textContent = shared ? 'Save team version' : 'Publish to team'
    $('duplicate').hidden = $('remove').hidden = !item.editable
    $('crumb').textContent = item.group || 'Workspace'
    $('name').value = item.name || ''
    $('method').value = item.method || 'GET'
    $('method').onchange()
    $('token').value = ''
    $('url').value = item.url || ''
    requestOrigin = destination()
    $('url').oninput()
    table('headers', item.headers || [])
    $('token').value = item.token || ''
    tokenOrigin = destination()
    $('keepToken').checked = Boolean(item.token)
    $('clientId').value = item.clientId || ''
    $('body').value = item.body || ''
    $('format').value = item.format || 'JSON'
    $('tabs').children[item.body ? 2 : 0].click()
    response = null
    $('views').firstElementChild.click()
    renderLibrary()
  }
  $('new').onclick = () => {
    openRequest({})
    $('url').focus()
  }
  function fields() {
    const data = {
      environment: environment().name, base: environment().base,
      sharedId: shared?.id, sharedVersion: shared?.version,
      headers: pairs('headers'), tokenOrigin, keepToken: $('keepToken').checked
    }
    for (const id of ['clientId', 'token', 'name', 'method', 'url', 'body', 'format']) {
      data[id] = $(id).value
    }
    return data
  }

  async function save(asNew) {
    if ($('url').value.startsWith('{{baseUrl}}')) {
      notify('Use Publish to team for templates or enter a direct URL for private saves.')
      return
    }
    const id = asNew || $('remove').hidden ? null : current
    if (!pending && await update('/store', { ...fields(), id })) {
      $('filter').value = ''
      $('libraryTabs').firstElementChild.click()
      notify('Saved to your encrypted library')
    }
  }
  $('save').onclick = () => save(false)
  $('duplicate').onclick = () => save(true)
  $('remove').onclick = () => {
    if (!pending && confirm('Delete this saved request?')) {
      update('/discard', { id: current })
    }
  }

  // Render untrusted response data as text. Never insert response HTML.
  function display() {
    const output = $('output')
    output.replaceChildren()
    output.classList.toggle('bad', Boolean(response?.error))
    $('metrics').replaceChildren()
    $('copy').disabled = !response || !!response.error
    $('rc').textContent = response?.headers?.length || ''
    if (!response || response.error) {
      if (response?.error) {
        $('metrics').append(node('strong', 'Request failed', 'bad'))
      }
      output.textContent = response?.error || (pending ? 'Sending request…' : 'Send a request to inspect its response.')
      return
    }
    const {status,reason,headers,body,size,ms,truncated} = response
    $('metrics').append(node('strong',status+' '+reason,status >= 400 ? 'bad' : status >= 300 ? 'redirect' : 'success'),
      node('span',ms+' ms'),node('span',size+' B'+(truncated?' (truncated)':'')))
    if (view !== 0 || !response.lines) {
      const text = view === 2 ? headers.map(pair => pair.join(': ')).join('\n') : view === 1 ? body : response.pretty
      output.textContent = text || '(empty)'
      return
    }
    for (const line of response.lines) {
      const row = node('div', '')
      for (const part of line) {
        row.append(typeof part === 'string' ? part : node('span', ...part))
      }
      output.append(row)
    }
  }
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(view===1 ? response.body : $('output').innerText)
      notify('Copied')
    } catch {
      notify('Clipboard unavailable. Select the text to copy it.')
    }
  }

  async function send() {
    if (pending) {
      pending.abort()
      return
    }
    try {
      if (environment().name === 'Production' && !confirm('Send this request with Production selected?')) {
        return
      }
      if (requestOrigin && requestOrigin !== destination() &&
          !confirm('The destination changed. Send this request and its headers to ' + destination() + '?')) {
        return
      }
      pending = new AbortController()
      $('send').textContent = 'Cancel'
      $('send').formNoValidate = true
      response = null
      display()
      response = await api('/send', fields(), pending.signal)
      await update('/refresh')
    } catch (error) {
      response = {error: error.name === 'AbortError' ? 'Request canceled.' : error.message}
    } finally {
      pending = null
      $('send').formNoValidate = false
      $('send').replaceChildren('Send', node('span','↗'))
      display()
    }
  }
  $('request').onsubmit = event => {
    event.preventDefault()
    send()
  }
  $('shortcuts').onclick = () => document.querySelector('dialog').showModal()
  document.onkeydown = event => {
    if ($('workspace').hidden || document.querySelector('dialog[open]')) {
      return
    }
    if (event.key === 'Escape' && pending) {
      pending.abort()
    }
    if (event.ctrlKey || event.metaKey) {
      const action = {Enter:'send',s:shared ? 'publish' : 'save',k:'filter'}[event.key]
      if (action) {
        event.preventDefault()
        if (action === 'filter') {
          $('filter').focus()
        } else {
          $(action).click()
        }
      }
    }
  }
  $('logout').onclick = async () => {
    pending?.abort()
    try {
      await api('/logout')
    } finally {
      lock()
    }
  }

  $('import').onclick = async () => {
    if (!confirm('Move your old browser requests into this encrypted library? The browser copies will be removed after the import succeeds.')) {
      return
    }
    $('import').disabled = true
    try {
      await api('/import', load('saved'))
      await update('/refresh')
      localStorage.removeItem('saved')
      $('import').hidden = true
      notify('Requests imported')
    } catch (error) {
      notify(error.message)
    } finally {
      $('import').disabled = false
    }
  }

  openRequest(initial)
}

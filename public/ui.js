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
let session = sessionStorage.getItem('exchangeSession')
let lockTimer
function lock() {
  sessionStorage.removeItem('exchangeSession')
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
      'X-Session': session || ''
    },
    body: JSON.stringify(data)
  })
  const payload = await result.json()
  if (result.status === 401 && session) {
    lock()
  }
  if (!result.ok) {
    throw Error(payload.error)
  }
  resetLock()
  return payload
}


async function start() {
  const result = await api('/workspace')
  $('loginPanel').remove()
  $('toast').insertAdjacentHTML('beforebegin', result.html)
  $('workspace').hidden = $('shortcuts').hidden = $('logout').hidden = false
  $('import').hidden = !load('saved').length
  $('library').innerHTML = result.entries
  workspace(result.item)
}

$('login').onsubmit = async event => {
  event.preventDefault()
  $('enter').disabled = true
  try {
    const form = event.currentTarget
    const result = await api(form.getAttribute('action'), {
      username: $('username').value.trim(), password: $('password').value, repeat: $('repeat').value
    })
    session = result.token
    sessionStorage.setItem('exchangeSession', session)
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

function workspace(initial) {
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

  let current, requestOrigin, historyMode = false, view = 0, response, pending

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
      const matches = (entry.textContent + ' ' + entry.title).toLowerCase().includes(query)
      entry.hidden = !matches || heading.dataset.history !== String(historyMode)
      entry.classList.toggle('chosen', current === entry.dataset.id)
      entry.setAttribute('aria-current', String(current === entry.dataset.id))
      if (!entry.hidden) {
        heading.hidden = false
        count++
      }
    }
    $('empty').hidden = count > 0
    $('clear').hidden = !historyMode || !$('library').querySelector('[data-history="true"]')
  }

  async function update(path, data = {}) {
    try {
      const result = await api(path, data)
      $('library').innerHTML = result.entries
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
      return new URL($('url').value).origin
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
    const data = { headers: pairs('headers'), tokenOrigin, keepToken: $('keepToken').checked }
    for (const id of ['clientId', 'token', 'name', 'method', 'url', 'body', 'format']) {
      data[id] = $(id).value
    }
    return data
  }

  async function save(asNew) {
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

  async function send(example = false) {
    if (pending) {
      pending.abort()
      return
    }
    try {
      if (requestOrigin && requestOrigin !== destination() &&
          !confirm('The destination changed. Send this request and its headers to ' + destination() + '?')) {
        return
      }
      pending = new AbortController()
      $('send').textContent = 'Cancel'
      $('send').formNoValidate = true
      response = null
      display()
      response = await api('/send', { ...fields(), example }, pending.signal)
      if (!example) {
        await update('/refresh')
      }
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
    if ($('workspace').hidden || document.querySelector('dialog').open) {
      return
    }
    if (event.key === 'Escape' && pending) {
      pending.abort()
    }
    if (event.ctrlKey || event.metaKey) {
      const action = {Enter:'send',s:'save',k:'filter'}[event.key]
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
  send(true)
}

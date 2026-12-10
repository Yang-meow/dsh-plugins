/**
 * Host half of @local/notes: Agent tools + HTTP routes over a local
 * Markdown note library. Notebooks are directories; notes are `.md` files with
 * YAML front-matter exported from Leanote.
 *
 * Self-contained: registers raw ToolDefinitions on ctx.tools and JSON routes on
 * ctx.webServer, importing no third-party packages.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const name = 'notes'
export const inject = ['tools', 'webServer']

const MAX_BODY = 8000
const DEFAULT_LIMIT = 50

function defaultNotesDir() {
  return path.join(os.homedir(), 'Documents', 'Notes')
}

function resolveStore(config) {
  let dir = config && typeof config.notesDir === 'string' && config.notesDir
    ? config.notesDir
    : defaultNotesDir()
  if (dir === '~') dir = os.homedir()
  else if (dir.startsWith('~/')) dir = path.join(os.homedir(), dir.slice(2))
  return path.resolve(dir)
}

// --- front-matter parsing (values emitted by the Leanote exporter) ---
function parseScalar(raw) {
  const v = String(raw).trim()
  if (v === 'true') return true
  if (v === 'false') return false
  if (v === 'null') return null
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith('[') && v.endsWith(']'))) {
    try { return JSON.parse(v) } catch { /* fall through */ }
  }
  return v
}

function parseNote(content) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!m) return { meta: {}, body: content }
  const meta = {}
  for (const line of m[1].split(/\r?\n/)) {
    const idx = line.indexOf(':')
    if (idx < 0) continue
    const key = line.slice(0, idx).trim()
    if (!key) continue
    meta[key] = parseScalar(line.slice(idx + 1))
  }
  return { meta, body: content.slice(m[0].length) }
}

// --- YAML front-matter writing ---
function yamlValue(v) { return JSON.stringify(String(v)) }

function sanitizeName(name) {
  let s = String(name || 'Untitled')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
  if (!s) s = 'Untitled'
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) s = '_' + s
  if (s.length > 120) s = s.slice(0, 120).replace(/[. ]+$/g, '')
  return s
}

function writeFrontMatter(meta) {
  const lines = ['---']
  if (meta.title != null) lines.push(`title: ${yamlValue(meta.title)}`)
  if (Array.isArray(meta.tags) && meta.tags.length) lines.push(`tags: [${meta.tags.map(yamlValue).join(', ')}]`)
  if (meta.created) lines.push(`created: ${yamlValue(meta.created)}`)
  if (meta.updated) lines.push(`updated: ${yamlValue(meta.updated)}`)
  if (meta.leanote_note_id) lines.push(`leanote_note_id: ${yamlValue(meta.leanote_note_id)}`)
  if (meta.leanote_notebook) lines.push(`leanote_notebook: ${yamlValue(meta.leanote_notebook)}`)
  if (meta.trashed) lines.push(`trashed: true`)
  if (meta.description) lines.push(`description: ${yamlValue(meta.description)}`)
  lines.push('---', '')
  return lines.join('\n')
}

function isExcludedDir(relDir) {
  const parts = relDir.split(path.sep).filter(Boolean)
  return parts.some(p => p === 'assets' || p === '_trash' || p.startsWith('_') || p.startsWith('.'))
}

function walkMd(root) {
  const out = []
  const stack = ['']
  while (stack.length) {
    const rel = stack.pop()
    const abs = path.join(root, rel)
    let entries = []
    try { entries = fs.readdirSync(abs, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      const relPath = rel ? path.join(rel, e.name) : e.name
      if (e.isDirectory()) {
        if (!isExcludedDir(relPath)) stack.push(relPath)
      } else if (e.isFile() && e.name.endsWith('.md')) {
        out.push(relPath)
      }
    }
  }
  return out
}

function safeJoin(root, rel) {
  const clean = String(rel).replace(/\\/g, '/').replace(/^\/+/, '').replace(/(^|\/)\.\.(\/|$)/g, '$1')
  const abs = path.resolve(root, clean)
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw new Error(`path escapes the notes directory: ${rel}`)
  }
  return abs
}

function titleOf(relPath) {
  const base = path.basename(relPath, '.md')
  return base.replace(/\s*\(\d+\)$/, '').trim()
}

function snippet(text, query, radius = 90) {
  const lower = text.toLowerCase()
  const q = query.toLowerCase()
  const i = lower.indexOf(q)
  if (i < 0) return text.slice(0, radius * 2)
  const start = Math.max(0, i - radius)
  const end = Math.min(text.length, i + q.length + radius)
  const s = text.slice(start, end).replace(/\s+/g, ' ').trim()
  return (start > 0 ? '…' : '') + s + (end < text.length ? '…' : '')
}

// --- structured store readers ---
function listNotebooks(root) {
  const counts = new Map()
  const dirs = new Set()
  for (const rel of walkMd(root)) {
    const d = path.dirname(rel)
    if (d && d !== '.') { counts.set(d, (counts.get(d) || 0) + 1); dirs.add(d) }
    let p = d
    while (p && p !== '.') {
      const parent = path.dirname(p)
      if (parent === p) break
      dirs.add(parent)
      p = parent
    }
  }
  return [...dirs].filter(d => d && d !== '.')
    .sort((a, b) => a.localeCompare(b))
    .map(d => ({ path: d, noteCount: counts.get(d) || 0 }))
}

function listNotes(root, notebook, sort = 'title') {
  let rels = walkMd(root).filter(r => !isExcludedDir(path.dirname(r)))
  if (notebook) rels = rels.filter(r => path.dirname(r) === notebook)
  const rows = rels.map(rel => {
    let updated = null
    let created = null
    let title = titleOf(rel)
    try {
      const { meta } = parseNote(fs.readFileSync(path.join(root, rel), 'utf8'))
      if (meta.title) title = String(meta.title)
      if (meta.updated) updated = String(meta.updated)
      if (meta.created) created = String(meta.created)
    } catch { /* keep filename title */ }
    return { title, path: rel, updated, created }
  })
  const sorters = {
    title: (a, b) => a.title.localeCompare(b.title, 'zh'),
    updated: (a, b) => String(b.updated || '').localeCompare(String(a.updated || '')),
    created: (a, b) => String(b.created || '').localeCompare(String(a.created || '')),
  }
  rows.sort(sorters[sort] || sorters.title)
  return rows
}

function readNote(root, rel) {
  const abs = safeJoin(root, rel)
  const { meta, body } = parseNote(fs.readFileSync(abs, 'utf8'))
  return {
    title: meta.title ? String(meta.title) : titleOf(rel),
    path: rel,
    tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
    updated: meta.updated ? String(meta.updated) : null,
    body,
  }
}

function searchNotes(root, q, limit) {
  const hits = []
  for (const rel of walkMd(root)) {
    if (isExcludedDir(path.dirname(rel))) continue
    let content
    try { content = fs.readFileSync(path.join(root, rel), 'utf8') } catch { continue }
    const { meta, body } = parseNote(content)
    const title = meta.title ? String(meta.title) : titleOf(rel)
    const inTitle = title.toLowerCase().includes(q.toLowerCase())
    const inBody = body.toLowerCase().includes(q.toLowerCase())
    if (inTitle || inBody) {
      hits.push({ title, path: rel, snippet: inBody ? snippet(body, q) : '' })
      if (hits.length >= limit * 2) break
    }
  }
  return hits
}

// --- store writers ---
function createNote(root, notebook, title, body, tags) {
  const nb = String(notebook || '').replace(/^\/+|\/+$/g, '')
  const dir = nb ? safeJoin(root, nb) : root
  fs.mkdirSync(dir, { recursive: true })
  const base = sanitizeName(title)
  let fname = base + '.md'
  let i = 2
  while (fs.existsSync(path.join(dir, fname))) fname = `${base} (${i++}).md`
  const now = new Date().toISOString()
  const rel = nb ? path.posix.join(nb, fname) : fname
  const meta = { title: String(title), tags: Array.isArray(tags) ? tags.map(String) : [], created: now, updated: now }
  fs.writeFileSync(path.join(dir, fname), writeFrontMatter(meta) + '\n' + (body ? String(body) : ''), 'utf8')
  return rel
}

function updateNote(root, relPath, patch) {
  const abs = safeJoin(root, relPath)
  const { meta, body } = parseNote(fs.readFileSync(abs, 'utf8'))
  const next = { ...meta }
  if (patch.title !== undefined) next.title = String(patch.title)
  if (patch.tags !== undefined) next.tags = Array.isArray(patch.tags) ? patch.tags.map(String) : []
  next.updated = new Date().toISOString()
  if (!next.created) next.created = next.updated
  const nextBody = patch.body !== undefined ? String(patch.body) : body
  fs.writeFileSync(abs, writeFrontMatter(next) + '\n' + nextBody, 'utf8')
  return readNote(root, relPath)
}

function deleteNote(root, relPath) {
  const abs = safeJoin(root, relPath)
  const trashDir = path.join(root, '_trash')
  fs.mkdirSync(trashDir, { recursive: true })
  const stem = path.basename(relPath, '.md')
  let target = path.join(trashDir, path.basename(relPath))
  let i = 2
  while (fs.existsSync(target)) target = path.join(trashDir, `${stem} (${i++}).md`)
  fs.renameSync(abs, target)
  return path.relative(root, target)
}

function createNotebook(root, name) {
  const seg = sanitizeName(String(name || '').replace(/[\\/]/g, '_'))
  if (!seg) throw new Error('notebook name is empty')
  const dir = path.join(root, seg)
  fs.mkdirSync(dir, { recursive: true })
  return seg
}

const IMAGE_TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
}

/** Rewrite relative image markdown to the served image route, resolved against the note's directory. */
function rewriteImages(body, noteRel) {
  const noteDir = path.dirname(noteRel)
  return String(body).replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt, src) => {
    if (/^(?:https?:|data:|leanote:|#|\/|mailto:)/.test(src)) return m
    const resolved = path.posix.normalize(path.posix.join(noteDir === '.' ? '' : noteDir, src))
    if (!/\.(png|jpe?g|gif|webp|svg)$/i.test(resolved)) return m
    return `![${alt}](/api/notes/image?path=${encodeURIComponent(resolved)})`
  })
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

/** Raw-Node helpers for handler routes (write methods). */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function sendJson(res, data, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

/** Register one string-returning tool (raw ToolDefinition, no imports). */
function textTool(ctx, name, description, parameters, execute) {
  ctx.tools.register({
    name,
    description,
    parameters,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) { return execute(args, exec) },
  })
}

export function apply(ctx, config) {
  const root = resolveStore(config)

  // ---- read tools ----
  textTool(ctx, 'note_list_notebooks',
    'List the notebooks (folders) in the note library with their relative paths and direct note counts.',
    { type: 'object', properties: {} },
    async () => {
      const rows = listNotebooks(root)
      if (rows.length === 0) return `No notes found under ${root}`
      return `${rows.length} notebooks:\n` + rows.map(d => `  ${d.path} (${d.noteCount})`).join('\n')
    })

  textTool(ctx, 'note_list_notes',
    'List notes. Optionally restrict to one notebook by its relative path (for example "LeetCode"); omit to list all notes.',
    {
      type: 'object',
      properties: {
        notebook: { type: 'string', description: 'Optional notebook relative path. Omit to list every note.' },
        limit: { type: 'integer', description: `Maximum notes to return (default ${DEFAULT_LIMIT}).` },
      },
    },
    async (args) => {
      const notebook = args && args.notebook ? String(args.notebook).replace(/^\/+|\/+$/g, '') : null
      const limit = args && Number.isInteger(args.limit) && args.limit > 0 ? args.limit : DEFAULT_LIMIT
      const rows = listNotes(root, notebook)
      if (rows.length === 0) return notebook ? `No notes in notebook "${notebook}"` : 'No notes found'
      const shown = rows.slice(0, limit)
      const lines = shown.map(r => `  [${r.title}] ${r.path}${r.updated ? `  (${String(r.updated).slice(0, 10)})` : ''}`)
      const more = rows.length > limit ? `\n  …and ${rows.length - limit} more` : ''
      return `${rows.length} notes${notebook ? ` in "${notebook}"` : ''}:\n${lines.join('\n')}${more}`
    })

  textTool(ctx, 'note_read',
    'Read one note by its relative path (for example "LeetCode/189. Rotate Array.md"), returning its metadata and body.',
    {
      type: 'object',
      properties: { path: { type: 'string', description: 'Relative path to the note file, as shown by note_list_notes.' } },
      required: ['path'],
    },
    async (args) => {
      let note
      try { note = readNote(root, args.path) } catch { return `Note not found: ${args.path}` }
      const head = [`# ${note.title}`, `path: ${note.path}`]
      if (note.tags.length) head.push(`tags: ${note.tags.join(', ')}`)
      if (note.updated) head.push(`updated: ${note.updated}`)
      let text = head.join('\n') + '\n\n' + note.body
      if (text.length > MAX_BODY) text = text.slice(0, MAX_BODY) + `\n\n…(truncated, ${text.length - MAX_BODY} more chars)`
      return text
    })

  textTool(ctx, 'note_search',
    'Full-text search across note titles and bodies. Returns matching notes with a snippet around the first match.',
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Case-insensitive text to search for.' },
        limit: { type: 'integer', description: `Maximum matches to return (default ${DEFAULT_LIMIT}).` },
      },
      required: ['query'],
    },
    async (args) => {
      const q = String((args && args.query) || '')
      if (!q) return 'Provide a non-empty query'
      const limit = args && Number.isInteger(args.limit) && args.limit > 0 ? args.limit : DEFAULT_LIMIT
      const hits = searchNotes(root, q, limit)
      if (hits.length === 0) return `No matches for "${q}"`
      const shown = hits.slice(0, limit)
      const lines = shown.map(h => {
        const s = h.snippet ? `\n    ${h.snippet}` : ''
        return `  [${h.title}] ${h.path}${s}`
      })
      const more = hits.length > shown.length ? `\n  …and ${hits.length - shown.length} more matches` : ''
      return `${hits.length} match${hits.length === 1 ? '' : 'es'} for "${q}":\n${lines.join('\n')}${more}`
    })

  // ---- write tools ----
  textTool(ctx, 'note_create_notebook',
    'Create a new notebook (a folder) in the note library.',
    {
      type: 'object',
      properties: { name: { type: 'string', description: 'Notebook name (a single folder name, no slashes).' } },
      required: ['name'],
    },
    async (args) => {
      try { return `Created notebook: ${createNotebook(root, args.name)}` }
      catch (e) { return `Failed: ${e && e.message ? e.message : e}` }
    })

  textTool(ctx, 'note_create',
    'Create a new note (a Markdown file) inside a notebook.',
    {
      type: 'object',
      properties: {
        notebook: { type: 'string', description: 'Notebook relative path to create the note in.' },
        title: { type: 'string', description: 'Note title (used as the file name).' },
        body: { type: 'string', description: 'Note body in Markdown. Optional.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional tag names.' },
      },
      required: ['notebook', 'title'],
    },
    async (args) => {
      try {
        const rel = createNote(root, args.notebook, args.title, args.body, args.tags)
        return `Created note: ${args.title} at ${rel}`
      } catch (e) { return `Failed: ${e && e.message ? e.message : e}` }
    })

  textTool(ctx, 'note_update',
    'Update an existing note. Provide only the fields to change; the file path stays the same.',
    {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path to the note, as shown by note_list_notes.' },
        title: { type: 'string', description: 'New title. Optional.' },
        body: { type: 'string', description: 'New Markdown body. Optional.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'New tag list. Optional.' },
      },
      required: ['path'],
    },
    async (args) => {
      try { updateNote(root, args.path, args); return `Updated: ${args.path}` }
      catch (e) { return `Failed: ${e && e.message ? e.message : e}` }
    })

  textTool(ctx, 'note_delete',
    'Move a note to the trash folder (soft delete). It can be restored from there.',
    {
      type: 'object',
      properties: { path: { type: 'string', description: 'Relative path to the note.' } },
      required: ['path'],
    },
    async (args) => {
      try { return `Deleted: ${args.path} (moved to ${deleteNote(root, args.path)})` }
      catch (e) { return `Failed: ${e && e.message ? e.message : e}` }
    })

  // ---- HTTP routes ----
  ctx.effect(() => {
    const routes = [
      ctx.webServer.register({
        kind: 'exact',
        path: '/api/notes/notebooks',
        resource: async () => jsonResponse(listNotebooks(root)),
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: '/api/notes/notebook',
        handler: async (req, res) => {
          if ((req.method || 'GET').toUpperCase() !== 'POST') {
            res.writeHead(405, { allow: 'POST' })
            res.end()
            return
          }
          try {
            const data = JSON.parse(await readBody(req) || '{}')
            if (!data.name) return sendJson(res, { error: 'name required' }, 400)
            sendJson(res, { path: createNotebook(root, data.name) })
          } catch (e) { sendJson(res, { error: String(e && e.message || e) }, 400) }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: '/api/notes/notes',
        resource: async (request) => {
          const url = new URL(request.url)
          const notebook = url.searchParams.get('notebook')
          const sort = url.searchParams.get('sort') || 'title'
          return jsonResponse(listNotes(root, notebook ? notebook.replace(/^\/+|\/+$/g, '') : null, sort))
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: '/api/notes/note',
        handler: async (req, res) => {
          const url = new URL(req.url || '/', 'http://localhost')
          const method = (req.method || 'GET').toUpperCase()
          try {
            if (method === 'POST') {
              const data = JSON.parse(await readBody(req) || '{}')
              if (!data.title) return sendJson(res, { error: 'title required' }, 400)
              const rel = createNote(root, data.notebook, data.title, data.body, data.tags)
              const note = readNote(root, rel)
              note.body = rewriteImages(note.body, note.path)
              return sendJson(res, note)
            }
            if (method === 'PUT') {
              const data = JSON.parse(await readBody(req) || '{}')
              if (!data.path) return sendJson(res, { error: 'path required' }, 400)
              const note = updateNote(root, data.path, data)
              note.body = rewriteImages(note.body, note.path)
              return sendJson(res, note)
            }
            if (method === 'DELETE') {
              const p = url.searchParams.get('path') || ''
              return sendJson(res, { deleted: p, movedTo: deleteNote(root, p) })
            }
            // GET
            const p = url.searchParams.get('path') || ''
            const note = readNote(root, p)
            note.body = rewriteImages(note.body, note.path)
            return sendJson(res, note)
          } catch (e) {
            const msg = String(e && e.message || e)
            const status = /ENOENT|no such file|not found/i.test(msg) ? 404 : 400
            return sendJson(res, { error: msg }, status)
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: '/api/notes/search',
        resource: async (request) => {
          const url = new URL(request.url)
          const q = url.searchParams.get('q') || ''
          const limit = Number.parseInt(url.searchParams.get('limit') || String(DEFAULT_LIMIT), 10) || DEFAULT_LIMIT
          return jsonResponse(searchNotes(root, q, limit))
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: '/api/notes/image',
        resource: async (request) => {
          const url = new URL(request.url)
          const p = url.searchParams.get('path') || ''
          const type = IMAGE_TYPES[path.extname(p).toLowerCase()]
          if (!type) return new Response('not an image', { status: 400 })
          try {
            const abs = safeJoin(root, p)
            return new Response(fs.readFileSync(abs), { headers: { 'content-type': type } })
          } catch { return new Response('not found', { status: 404 }) }
        },
      }),
    ]
    return () => { for (const dispose of routes) dispose() }
  })
}

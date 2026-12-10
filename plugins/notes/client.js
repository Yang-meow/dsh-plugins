/**
 * Client half of @local/notes: a right-sidebar "笔记" panel that lists
 * notebooks and notes, renders note content as Markdown, and creates / edits /
 * deletes notes, backed by the Host HTTP routes.
 */
window.__ModuleLoader__.load({
  id: '@local/notes',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    async function getJSON(url) {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.json()
    }
    async function sendJSON(url, method, data) {
      const res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json' },
        body: data === undefined ? undefined : JSON.stringify(data),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.json()
    }

    // ---- minimal Markdown renderer (escapes input, so its HTML is safe) ----
    function escapeHtml(s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    }
    function inlineMd(s) {
      s = escapeHtml(s)
      s = s.replace(/`([^`]+)`/g, '<code>$1</code>')
      s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1" />')
      s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>')
      s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>')
      s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*(?!\*)/g, '$1<em>$2</em>')
      return s
    }
    function tableToHtml(rows) {
      const cells = rows.map(r => r.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim()))
      const header = cells[0]
      const body = cells.slice(2)
      let html = '<table><thead><tr>' + header.map(c => `<th>${inlineMd(c)}</th>`).join('') + '</tr></thead><tbody>'
      for (const r of body) html += '<tr>' + r.map(c => `<td>${inlineMd(c)}</td>`).join('') + '</tr>'
      return html + '</tbody></table>'
    }
    function isBlockStart(line) {
      return /^(#{1,6}\s)/.test(line) || /^\s*```/.test(line) || /^\s*~~~/.test(line)
        || /^\s*([-*+]|\d+\.)\s+/.test(line) || /^\s*>/.test(line)
        || /^\s*([-*_])\s*(\1\s*){2,}$/.test(line) || /^\s*\|.*\|\s*$/.test(line)
    }
    function mdToHtml(md) {
      const lines = String(md || '').split(/\r?\n/)
      const out = []
      let i = 0
      while (i < lines.length) {
        const line = lines[i]
        const fence = line.match(/^\s*(```+|~~~+)(.*)$/)
        if (fence) {
          const lang = fence[2].trim()
          const marker = fence[1][0]
          const code = []
          i++
          while (i < lines.length && !lines[i].trim().startsWith(marker)) { code.push(lines[i]); i++ }
          i++
          out.push(`<pre><code${lang ? ` class="language-${escapeHtml(lang)}"` : ''}>${escapeHtml(code.join('\n'))}</code></pre>`)
          continue
        }
        const hh = line.match(/^\s*(#{1,6})\s+(.*)$/)
        if (hh) { out.push(`<h${hh[1].length}>${inlineMd(hh[2])}</h${hh[1].length}>`); i++; continue }
        if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) { out.push('<hr />'); i++; continue }
        if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1])) {
          const rows = []
          while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(lines[i]); i++ }
          out.push(tableToHtml(rows))
          continue
        }
        if (/^\s*>/.test(line)) {
          const q = []
          while (i < lines.length && /^\s*>/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, '')); i++ }
          out.push(`<blockquote>${q.map(l => inlineMd(l)).join('<br />')}</blockquote>`)
          continue
        }
        const li = line.match(/^\s*([-*+]|\d+\.)\s+(.*)$/)
        if (li) {
          const ordered = /^\s*\d+\./.test(line)
          const items = []
          while (i < lines.length) {
            const m = lines[i].match(/^\s*([-*+]|\d+\.)\s+(.*)$/)
            if (!m) break
            items.push(`<li>${inlineMd(m[2])}</li>`)
            i++
          }
          out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`)
          continue
        }
        if (line.trim() === '') { i++; continue }
        const para = []
        while (i < lines.length && lines[i].trim() !== '' && !isBlockStart(lines[i])) { para.push(lines[i]); i++ }
        if (para.length) out.push(`<p>${para.map(inlineMd).join('<br />')}</p>`)
      }
      return out.join('\n')
    }

    const CSS = `
.lnn-note { font-size: 13px; line-height: 1.6; word-break: break-word; }
.lnn-note h1,.lnn-note h2,.lnn-note h3,.lnn-note h4,.lnn-note h5,.lnn-note h6 { margin: 14px 0 6px; line-height: 1.3; }
.lnn-note h1 { font-size: 20px; } .lnn-note h2 { font-size: 17px; } .lnn-note h3 { font-size: 15px; }
.lnn-note p { margin: 6px 0; }
.lnn-note pre { background: rgba(128,128,128,0.10); padding: 10px; border-radius: 6px; overflow: auto; margin: 8px 0; }
.lnn-note code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: rgba(128,128,128,0.12); padding: 1px 4px; border-radius: 4px; }
.lnn-note pre code { background: transparent; padding: 0; }
.lnn-note table { border-collapse: collapse; margin: 8px 0; width: 100%; font-size: 12px; }
.lnn-note th,.lnn-note td { border: 1px solid rgba(128,128,128,0.25); padding: 4px 8px; text-align: left; }
.lnn-note img { max-width: 100%; border-radius: 6px; }
.lnn-note blockquote { border-left: 3px solid rgba(128,128,128,0.35); margin: 6px 0; padding: 2px 10px; opacity: .9; }
.lnn-note ul,.lnn-note ol { margin: 6px 0; padding-left: 22px; }
.lnn-note a { color: inherit; }
.lnn-note hr { border: 0; border-top: 1px solid rgba(128,128,128,0.25); margin: 12px 0; }
.lnn-input { width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 6px; border: 1px solid rgba(128,128,128,0.25); background: transparent; color: inherit; font-size: 13px; font-family: inherit; }
.lnn-btn { border: 1px solid rgba(128,128,128,0.25); background: transparent; color: inherit; border-radius: 6px; padding: 4px 12px; cursor: pointer; font-size: 12px; }
.lnn-btn:hover { background: rgba(128,128,128,0.10); }
.lnn-tb { border: 1px solid rgba(128,128,128,0.25); background: transparent; color: inherit; border-radius: 5px; padding: 3px 8px; cursor: pointer; font-size: 12px; font-family: inherit; min-width: 26px; }
.lnn-tb:hover { background: rgba(128,128,128,0.12); }
.lnn-tb-on { background: rgba(128,128,128,0.18); }
.lnn-note-item { padding: 6px 8px; cursor: pointer; border-radius: 6px; }
.lnn-note-item:hover { background: rgba(128,128,128,0.08); }
.lnn-help { font-size: 12px; opacity: 0.85; line-height: 1.7; padding: 6px 8px; border-radius: 6px; background: rgba(128,128,128,0.08); white-space: pre-wrap; }
`

    const border = '1px solid rgba(128,128,128,0.22)'

    const TOOLBAR = [
      { key: 'bold', label: 'B', title: '加粗', prefix: '**', suffix: '**', ph: '加粗文字', style: { fontWeight: 700 } },
      { key: 'italic', label: 'I', title: '斜体', prefix: '*', suffix: '*', ph: '斜体文字', style: { fontStyle: 'italic' } },
      { key: 'strike', label: 'S', title: '删除线', prefix: '~~', suffix: '~~', ph: '删除文字', style: { textDecoration: 'line-through' } },
      { key: 'h2', label: 'H2', title: '二级标题', prefix: '## ', suffix: '', ph: '标题' },
      { key: 'h3', label: 'H3', title: '三级标题', prefix: '### ', suffix: '', ph: '标题' },
      { key: 'code', label: '`x', title: '行内代码', prefix: '`', suffix: '`', ph: '代码' },
      { key: 'pre', label: '{ }', title: '代码块', prefix: '```\n', suffix: '\n```', ph: '代码' },
      { key: 'ul', label: '•', title: '无序列表', prefix: '- ', suffix: '', ph: '列表项' },
      { key: 'ol', label: '1.', title: '有序列表', prefix: '1. ', suffix: '', ph: '列表项' },
      { key: 'quote', label: '❝', title: '引用', prefix: '> ', suffix: '', ph: '引用' },
      { key: 'link', label: '链', title: '链接', prefix: '[', suffix: '](url)', ph: '链接文字' },
      { key: 'img', label: '图', title: '图片', prefix: '![', suffix: '](url)', ph: '图片说明' },
    ]

    const HELP_TEXT = '# 标题1     ## 标题2     ### 标题3\n**加粗**     *斜体*     ~~删除线~~\n`行内代码`\n- 无序列表      1. 有序列表\n> 引用\n[链接文字](网址)     ![图片说明](图片地址)'

    function buildTree(notebooks) {
      const root = { name: '', path: '', noteCount: 0, children: new Map() }
      for (const nb of notebooks) {
        const parts = nb.path.split('/')
        let node = root
        let acc = ''
        for (const part of parts) {
          acc = acc ? acc + '/' + part : part
          if (!node.children.has(part)) {
            node.children.set(part, { name: part, path: acc, noteCount: 0, children: new Map() })
          }
          node = node.children.get(part)
        }
        node.noteCount = nb.noteCount
      }
      return root
    }

    function parentPaths(notebooks) {
      const parents = new Set()
      for (const nb of notebooks) {
        const parts = nb.path.split('/')
        for (let i = 1; i < parts.length; i++) parents.add(parts.slice(0, i).join('/'))
      }
      return parents
    }

    function renderTree(node, depth, expanded, selected, onSelect, onToggle) {
      const rows = []
      for (const [name, child] of node.children) {
        const hasChildren = child.children.size > 0
        const isOpen = expanded.has(child.path)
        const isSel = selected === child.path
        const onName = () => {
          if (child.noteCount > 0) onSelect(child.path)
          else if (hasChildren) onToggle(child.path)
        }
        rows.push(h('div', {
          key: child.path,
          style: { display: 'flex', alignItems: 'center', gap: 2, padding: '3px 4px', paddingLeft: 6 + depth * 14, cursor: 'pointer', borderRadius: 5, background: isSel ? 'rgba(128,128,128,0.16)' : 'transparent', fontSize: 13 },
          onClick: onName,
        },
          hasChildren
            ? h('span', { onClick: e => { e.stopPropagation(); onToggle(child.path) }, style: { width: 14, flexShrink: 0, textAlign: 'center', opacity: 0.7 } }, isOpen ? '▾' : '▸')
            : h('span', { style: { width: 14, flexShrink: 0 } }, ''),
          h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, name),
          child.noteCount > 0 ? h('span', { style: { fontSize: 11, opacity: 0.5, flexShrink: 0 } }, child.noteCount) : null,
        ))
        if (hasChildren && isOpen) rows.push(...renderTree(child, depth + 1, expanded, selected, onSelect, onToggle))
      }
      return rows
    }

    function NotesBody() {
      const [notebooks, setNotebooks] = useState([])
      const [notebook, setNotebook] = useState('')
      const [notes, setNotes] = useState([])
      const [note, setNote] = useState(null)          // viewed note (mode 'view')
      const [mode, setMode] = useState('list')        // 'list' | 'view' | 'edit'
      const [draft, setDraft] = useState(null)        // { path, title, body, notebook }
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState('')
      const [expanded, setExpanded] = useState(new Set())

      const toggleExpand = useCallback((p) => {
        setExpanded(prev => { const next = new Set(prev); if (next.has(p)) next.delete(p); else next.add(p); return next })
      }, [])

      const [editView, setEditView] = useState('edit')
      const [showHelp, setShowHelp] = useState(false)
      const bodyRef = useRef(null)
      const [sortBy, setSortBy] = useState('title')

      const applyFormat = useCallback((item) => {
        if (!draft) return
        const ta = bodyRef.current
        const body = draft.body || ''
        const start = ta && ta.selectionStart != null ? ta.selectionStart : body.length
        const end = ta && ta.selectionEnd != null ? ta.selectionEnd : body.length
        const selected = body.slice(start, end) || item.ph
        const next = body.slice(0, start) + item.prefix + selected + item.suffix + body.slice(end)
        setDraft({ ...draft, body: next })
        requestAnimationFrame(() => {
          if (ta) {
            ta.focus()
            const pos = start + item.prefix.length + selected.length + item.suffix.length
            ta.setSelectionRange(pos, pos)
          }
        })
      }, [draft])

      const loadNotebooks = useCallback(async (keepSel) => {
        try {
          const nbs = await getJSON('/api/notes/notebooks')
          setNotebooks(nbs)
          if (!keepSel) {
            setExpanded(parentPaths(nbs))
            if (nbs.length) setNotebook(nbs[0].path)
          }
        } catch (e) { setError(String(e && e.message ? e.message : e)) }
      }, [])

      useEffect(() => { loadNotebooks(false) }, [loadNotebooks])

      const loadNotes = useCallback(async (nb) => {
        if (!nb) { setNotes([]); return }
        setLoading(true)
        setError('')
        try {
          const r = await getJSON('/api/notes/notes?notebook=' + encodeURIComponent(nb) + '&sort=' + encodeURIComponent(sortBy))
          setNotes(r)
        } catch (e) { setError(String(e && e.message ? e.message : e)) }
        finally { setLoading(false) }
      }, [sortBy])

      useEffect(() => {
        setNote(null)
        if (notebook) loadNotes(notebook)
        else setNotes([])
      }, [notebook, loadNotes])

      const openNote = useCallback((p) => {
        setLoading(true)
        setError('')
        getJSON('/api/notes/note?path=' + encodeURIComponent(p))
          .then(r => { setNote(r); setMode('view') })
          .catch(e => setError(String(e && e.message ? e.message : e)))
          .finally(() => setLoading(false))
      }, [])

      const startNew = useCallback(() => {
        setDraft({ path: null, title: '', body: '', notebook: notebook || '' })
        setMode('edit')
        setEditView('edit')
        setError('')
      }, [notebook])

      const startEdit = useCallback(() => {
        setDraft({ path: note.path, title: note.title, body: note.body, notebook: null })
        setMode('edit')
        setEditView('edit')
        setError('')
      }, [note])

      const save = useCallback(async () => {
        if (!draft) return
        setLoading(true)
        setError('')
        try {
          const saved = draft.path
            ? await sendJSON('/api/notes/note', 'PUT', { path: draft.path, title: draft.title, body: draft.body })
            : await sendJSON('/api/notes/note', 'POST', { notebook: draft.notebook, title: draft.title, body: draft.body })
          setNote(saved)
          setMode('view')
          await loadNotes(draft.path ? notebook : draft.notebook)
          if (!draft.path) { setNotebook(draft.notebook); await loadNotebooks(true) }
        } catch (e) { setError(String(e && e.message ? e.message : e)) }
        finally { setLoading(false) }
      }, [draft, notebook, loadNotes, loadNotebooks])

      const del = useCallback(async () => {
        if (!note) return
        if (!window.confirm(`删除「${note.title}」？(会移入回收站)`)) return
        setLoading(true)
        setError('')
        try {
          await sendJSON('/api/notes/note?path=' + encodeURIComponent(note.path), 'DELETE')
          setNote(null)
          setMode('list')
          await loadNotes(notebook)
        } catch (e) { setError(String(e && e.message ? e.message : e)) }
        finally { setLoading(false) }
      }, [note, notebook, loadNotes])

      const addNotebook = useCallback(async () => {
        const name = window.prompt('新笔记本名称：')
        if (!name || !name.trim()) return
        setLoading(true)
        setError('')
        try {
          const r = await sendJSON('/api/notes/notebook', 'POST', { name: name.trim() })
          await loadNotebooks(true)
          setNotebook(r.path)
          setMode('list')
          setNote(null)
        } catch (e) { setError(String(e && e.message ? e.message : e)) }
        finally { setLoading(false) }
      }, [loadNotebooks])

      const treeEl = h('div', { style: { maxHeight: 220, overflowY: 'auto', marginBottom: 6 } },
        h('div', {
          onClick: () => setNotebook(''),
          style: { display: 'flex', alignItems: 'center', gap: 2, padding: '3px 4px', cursor: 'pointer', borderRadius: 5, background: notebook === '' ? 'rgba(128,128,128,0.16)' : 'transparent', fontSize: 13 },
        },
          h('span', { style: { width: 14, flexShrink: 0 } }, ''),
          h('span', { style: { flex: 1 } }, '全部笔记'),
        ),
        ...renderTree(buildTree(notebooks), 0, expanded, notebook, setNotebook, toggleExpand),
      )

      let content
      if (mode === 'edit' && draft) {
        const toolbar = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 3 } },
          ...TOOLBAR.map(item => h('button', {
            key: item.key, title: item.title, type: 'button', className: 'lnn-tb',
            onClick: () => applyFormat(item),
          }, h('span', { style: item.style }, item.label))),
        )
        const bodyArea = editView === 'preview'
          ? h('div', {
              className: 'lnn-note',
              style: { flex: 1, minHeight: 200, overflow: 'auto', padding: '6px 8px', border: '1px solid rgba(128,128,128,0.25)', borderRadius: 6 },
              dangerouslySetInnerHTML: { __html: mdToHtml(draft.body) },
            })
          : h('textarea', {
              ref: bodyRef, className: 'lnn-input', value: draft.body, placeholder: '正文（Markdown）',
              onChange: e => setDraft({ ...draft, body: e.target.value }),
              style: { flex: 1, minHeight: 200, resize: 'vertical', lineHeight: 1.5, fontFamily: 'inherit' },
            })
        content = h('div', { style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 6 } },
          h('input', {
            className: 'lnn-input', value: draft.title, placeholder: '标题',
            onChange: e => setDraft({ ...draft, title: e.target.value }),
          }),
          draft.path === null ? h('select', {
            className: 'lnn-input', value: draft.notebook,
            onChange: e => setDraft({ ...draft, notebook: e.target.value }),
          },
            h('option', { value: '' }, '选择笔记本'),
            ...notebooks.map(nb => h('option', { value: nb.path }, nb.path)),
          ) : null,
          toolbar,
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
            h('button', { className: 'lnn-tb' + (editView === 'edit' ? ' lnn-tb-on' : ''), onClick: () => setEditView('edit'), type: 'button' }, '编辑'),
            h('button', { className: 'lnn-tb' + (editView === 'preview' ? ' lnn-tb-on' : ''), onClick: () => setEditView('preview'), type: 'button' }, '预览'),
            h('button', { className: 'lnn-tb', onClick: () => setShowHelp(v => !v), type: 'button', style: { marginLeft: 'auto' } }, showHelp ? '收起语法' : '语法提示'),
          ),
          showHelp ? h('div', { className: 'lnn-help' }, HELP_TEXT) : null,
          bodyArea,
          h('div', { style: { display: 'flex', gap: 8 } },
            h('button', { className: 'lnn-btn', onClick: save, disabled: !draft.title || loading || (draft.path === null && !draft.notebook) }, '保存'),
            h('button', { className: 'lnn-btn', onClick: () => { setMode(note ? 'view' : 'list') } }, '取消'),
          ),
        )
      } else if (mode === 'view' && note) {
        const tags = Array.isArray(note.tags) && note.tags.length
          ? h('div', { style: { fontSize: 11, opacity: 0.6, marginBottom: 8 } }, note.tags.join(' · '))
          : null
        content = h('div', { style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
            h('button', { className: 'lnn-btn', onClick: () => setMode('list') }, '‹ 返回'),
            h('div', { style: { fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 } }, note.title),
            h('button', { className: 'lnn-btn', onClick: startEdit }, '编辑'),
            h('button', { className: 'lnn-btn', onClick: del }, '删除'),
          ),
          tags,
          h('div', {
            className: 'lnn-note',
            style: { overflow: 'auto', flex: 1, minHeight: 0 },
            dangerouslySetInnerHTML: { __html: mdToHtml(note.body) },
          }),
        )
      } else {
        const rows = notes.map(n => h('div', {
          key: n.path, onClick: () => openNote(n.path), className: 'lnn-note-item',
        },
          h('div', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, n.title),
          h('div', { style: { fontSize: 11, opacity: 0.6, marginTop: 2 } }, (n.updated || '').slice(0, 10)),
        ))
        content = h('div', { style: { flex: 1, overflow: 'auto', minHeight: 0, display: 'flex', flexDirection: 'column' } },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '4px 2px' } },
            h('div', { style: { fontSize: 12, opacity: 0.6, flex: 1 } }, notes.length ? `${notes.length} 篇笔记` : (notebook ? '无笔记，点上方「新建笔记」' : '选择一个笔记本')),
            h('select', {
              className: 'lnn-input', value: sortBy, onChange: e => setSortBy(e.target.value),
              style: { width: 'auto', padding: '2px 6px', fontSize: 12, flexShrink: 0 },
            },
              h('option', { value: 'title' }, '按标题'),
              h('option', { value: 'updated' }, '按更新时间'),
              h('option', { value: 'created' }, '按创建时间'),
            ),
          ),
          rows,
        )
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', height: '100%', padding: 10, boxSizing: 'border-box', gap: 4, overflow: 'hidden' } },
        h('style', null, CSS),
        h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 4 } }, '笔记'),
        treeEl,
        h('div', { style: { display: 'flex', gap: 6, marginBottom: 6 } },
          h('button', { className: 'lnn-btn', onClick: startNew, style: { flex: 1 } }, '＋ 新建笔记'),
          h('button', { className: 'lnn-btn', onClick: addNotebook }, '＋ 笔记本'),
        ),
        error ? h('div', { style: { color: '#d14', fontSize: 12, padding: '4px 2px' } }, String(error)) : null,
        loading ? h('div', { style: { fontSize: 12, opacity: 0.6, padding: '4px 2px' } }, '加载中…') : null,
        content,
      )
    }

    return {
      inject: ['slots', 'sidebarRightTabs'],
      apply(ctx) {
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: '@local/notes',
          kind: 'notes',
          multiple: false,
          priority: 'extension',
          title: () => '笔记',
          guide: [{ id: 'notes', order: 10, title: () => '笔记', description: () => '浏览本地 Markdown 笔记库' }],
        }), 'notes.type')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: '@local/notes', inject: () => ({}) },
          NotesBody,
        )), 'notes.body')
      },
    }
  },
})

/*
 * A document. Type, and it's just words; start a line with #, -, [] or > and it takes shape; press / to
 * see what else there is. @ brings in a person, [[ a card or another document. Everyone in the space
 * can write at once, and it works offline.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EditorContent, Extension, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type Editor, type NodeViewProps } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import Image from '@tiptap/extension-image'
import Mention from '@tiptap/extension-mention'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import { TableKit } from '@tiptap/extension-table'
import Suggestion, { type SuggestionOptions, type SuggestionProps } from '@tiptap/suggestion'
import { PluginKey } from '@tiptap/pm/state'
import { RoomConn } from '../rooms/conn'
import { getAuth } from '../lib/auth'
import { addCard, addThing, cardById, cardsOf, colsOf, deleteThing, getState, thingById, thingsOf, undo, updateThing, useAppState } from '../lib/store'
import { canEdit, membersOf, useSync } from '../lib/sync'
import { addFile } from '../lib/files'
import type { ID } from '../lib/types'
import { feel } from '../lib/feel'
import { Avatar } from './account'
import { ago, HoldButton, Icon, lab } from './bits'
import { Picture } from './Files'
import { go } from './route'
import { why } from './signin'
import { setUI, toast } from './ui'
import { Problem } from './States'

type Pick = { id: string; label: string; hint?: string; run?: (e: Editor) => void; kind?: 'person' | 'card' | 'doc' }
/** The little list that follows what you're typing, for /, @ and [[. */
function suggest(char: string, items: (q: string) => Pick[], act?: SuggestionOptions<Pick>['command']): Omit<SuggestionOptions<Pick>, 'editor'> {
  return {
    char, pluginKey: new PluginKey('s' + char), allowSpaces: char === '[[', startOfLine: false, items: ({ query }) => items(query.toLowerCase()).slice(0, 9), ...(act ? { command: act } : {}),
    render: () => {
      let el: HTMLDivElement | null = null, p: SuggestionProps<Pick>, at = 0
      const draw = () => { if (!el) return; el.replaceChildren(...p.items.map((it, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = i === at ? 'on' : ''; b.append(it.label); if (it.hint) { const s = document.createElement('small'); s.append(it.hint); b.append(s) } b.onmousedown = e => { e.preventDefault(); p.command(it) }; b.onmousemove = () => { if (at !== i) { at = i; draw() } }; return b })); el.hidden = !p.items.length; const r = p.clientRect?.(); if (r) { el.style.left = `${Math.min(r.left, innerWidth - 270)}px`; el.style.top = r.bottom + 260 > innerHeight ? `${r.top - el.offsetHeight - 6}px` : `${r.bottom + 6}px` } }
      return { onStart: x => { p = x; at = 0; el = document.createElement('div'); el.className = 'pop pick list dsug'; document.body.append(el); draw() }, onUpdate: x => { p = x; at = Math.min(at, Math.max(0, x.items.length - 1)); draw() }, onExit: () => { el?.remove(); el = null },
        onKeyDown: ({ event: e }) => { if (!p.items.length) return false; if (e.key === 'ArrowDown') at = (at + 1) % p.items.length; else if (e.key === 'ArrowUp') at = (at + p.items.length - 1) % p.items.length; else if (e.key === 'Enter' || e.key === 'Tab') { p.command(p.items[at]); return true } else if (e.key === 'Escape') { el?.remove(); return true } else return false; draw(); return true } }
    },
  }
}
const put = (a: { editor: Editor; range: { from: number; to: number } }, it: Pick) => a.editor.chain().focus().deleteRange(a.range).insertContent([{ type: 'mention', attrs: { id: `${it.kind}:${it.id}`, label: it.label } }, { type: 'text', text: ' ' }]).run()

function Chip({ node }: NodeViewProps) {
  const s = useAppState(), [kind, id] = String(node.attrs.id ?? '').split(/:(.*)/), c = kind === 'card' ? cardById(s, id) : undefined, d = kind === 'doc' ? thingById(s, id) : undefined, name = c?.title ?? d?.name ?? node.attrs.label
  return <NodeViewWrapper as="span" className={'dchip ' + kind + (c?.doneAt ? ' done' : '')} role={kind === 'person' ? undefined : 'link'} onClick={() => { if (c) setUI({ card: c.id }); else if (d) go(`d-${d.id}`) }}>{kind === 'person' ? '@' : <Icon n={kind === 'doc' ? 'note' : c?.doneAt ? 'checks' : 'board'} s={13} />}{name}</NodeViewWrapper>
}
function Pic({ node }: NodeViewProps) { return <NodeViewWrapper className="dpic"><Picture f={{ id: String(node.attrs.src).replace('desk-file:', ''), name: node.attrs.alt ?? 'Picture', type: 'image/png' }} /></NodeViewWrapper> }

const BLOCKS: Pick[] = [
  { id: 'h1', label: 'Big heading', hint: '#', run: e => e.chain().focus().setHeading({ level: 1 }).run() }, { id: 'h2', label: 'Heading', hint: '##', run: e => e.chain().focus().setHeading({ level: 2 }).run() }, { id: 'h3', label: 'Small heading', hint: '###', run: e => e.chain().focus().setHeading({ level: 3 }).run() },
  { id: 'ul', label: 'List', hint: '-', run: e => e.chain().focus().toggleBulletList().run() }, { id: 'ol', label: 'Numbered list', hint: '1.', run: e => e.chain().focus().toggleOrderedList().run() }, { id: 'task', label: 'To-do list', hint: '[]', run: e => e.chain().focus().toggleTaskList().run() },
  { id: 'quote', label: 'Quote', hint: '>', run: e => e.chain().focus().toggleBlockquote().run() }, { id: 'code', label: 'Code', hint: '```', run: e => e.chain().focus().toggleCodeBlock().run() }, { id: 'table', label: 'Table', run: e => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() }, { id: 'line', label: 'Line', hint: '---', run: e => e.chain().focus().setHorizontalRule().run() },
  { id: 'pic', label: 'Picture', run: () => dispatchEvent(new Event('desk:doc-picture')) },
]

/** Paper for one document: connected if its space is shared, on this device either way. */
function usePaper(id: ID, shared: boolean) {
  const [c, setC] = useState<RoomConn | null>(null)
  useEffect(() => { const conn = new RoomConn(`doc-${id}`, shared ? getAuth()?.token ?? null : null, false); let on = true; void conn.restore(`doc:${id}`).then(() => { if (!on) return; if (shared) conn.start(); setC(conn) }); return () => { on = false; conn.destroy() } }, [id, shared])
  return c
}

export default function DocPage({ id }: { id: ID }) {
  const s = useAppState(), d = thingById(s, id), shared = !!s.spaces.find(x => x.id === d?.spaceId)?.shared, paper = usePaper(id, shared)
  if (!d) return <div className="page"><Problem says="This document isn’t here." fix="It may have been removed, or its space isn’t shared with you yet." action={{ label: 'Back to my desk', run: () => { location.hash = 'desk' } }} /></div>
  return <div className="page read docp" key={id}><DocHead id={id} conn={paper} />{paper && <Paper id={id} conn={paper} shared={shared} />}</div>
}
function DocHead({ id, conn }: { id: ID; conn: RoomConn | null }) {
  const s = useAppState(), d = thingById(s, id)!, sp = s.spaces.find(x => x.id === d.spaceId), can = !sp?.shared || canEdit(sp.id), [, again] = useState(0)
  useEffect(() => conn?.subscribe(() => again(n => n + 1)), [conn])
  const who = conn ? [...new Map([...conn.awareness.getStates()].filter(([k, v]) => k !== conn.doc.clientID && v?.user?.uid && v.user.uid !== getAuth()?.user.id).map(([, v]) => [v.user.uid, { id: v.user.uid as string, name: v.user.name as string, color: v.user.n as number }])).values()] : []
  return <header className="doc-h"><button className="linkish quiet" onClick={() => go(`s-${d.spaceId}`)}>{sp?.name ?? 'Space'}</button><span className="grow" />{who.map(u => <Avatar key={u.id} u={u} size={24} ring />)}{sp?.shared && conn && conn.status !== 'online' && <small className="sub">Offline. It’ll catch up.</small>}{can && <span className="soft"><HoldButton onDone={() => { deleteThing(id); toast('Document removed', undo); go(`s-${d.spaceId}`) }}><Icon n="trash" s={15} /></HoldButton></span>}
    <textarea className="doc-t" rows={1} value={d.name} readOnly={!can} placeholder="Untitled" aria-label="Title" autoFocus={!d.name} maxLength={200} ref={e => { if (e) { e.style.height = '0'; e.style.height = `${e.scrollHeight}px` } }} onChange={e => updateThing(id, { name: e.target.value.replace(/\n/g, ' ') })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); document.querySelector<HTMLElement>('.doc .ProseMirror')?.focus() } }} /></header>
}
function Paper({ id, conn, shared }: { id: ID; conn: RoomConn; shared: boolean }) {
  useSync(); const d = thingById(getState(), id)!, space = d.spaceId!, me = getAuth()?.user, can = !shared || canEdit(space), file = useRef<HTMLInputElement>(null), ref = useRef<Editor | null>(null), [sel, setSel] = useState<{ x: number; y: number } | null>(null), [linking, setLinking] = useState(false)
  const picture = async (list: File[]) => { for (const f of list.filter(f => f.type.startsWith('image/'))) try { const r = await addFile(space, f); ref.current?.chain().focus().setImage({ src: `desk-file:${r.id}`, alt: r.name }).run() } catch (e) { toast(why(e)) } }
  const ext = useMemo(() => [
    StarterKit.configure({ undoRedo: false, link: { openOnClick: true, autolink: true, HTMLAttributes: { rel: 'noreferrer noopener', target: '_blank' } } }), TaskList, TaskItem.configure({ nested: true }), TableKit.configure({ table: { resizable: false } }),
    Image.extend({ addNodeView: () => ReactNodeViewRenderer(Pic) }), Placeholder.configure({ placeholder: 'Write, or press / for more' }), Collaboration.configure({ document: conn.doc }),
    ...(shared && me ? [CollaborationCaret.configure({ provider: conn, user: { name: me.name, color: lab(me.color), uid: me.id, n: me.color }, render: (u: Record<string, string>) => { const c = document.createElement('span'), l = document.createElement('div'); c.className = 'collaboration-carets__caret'; l.className = 'collaboration-carets__label'; c.style.borderColor = u.color; l.style.background = u.color; l.append(u.name); c.append(l); return c } })] : []),
    Mention.extend({ addNodeView: () => ReactNodeViewRenderer(Chip, { as: 'span' }) }).configure({ suggestions: [
      suggest('@', q => membersOf(space).filter(m => m.name.toLowerCase().includes(q)).map(m => ({ id: m.id, label: m.name, kind: 'person' as const })), ({ editor, range, props }) => put({ editor, range }, props)),
      suggest('[[', q => [...cardsOf(getState(), space).filter(c => c.title.toLowerCase().includes(q)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6).map(c => ({ id: c.id, label: c.title, hint: 'card', kind: 'card' as const })), ...thingsOf(getState(), space, 'doc').filter(x => x.id !== id && x.name.toLowerCase().includes(q)).slice(0, 4).map(x => ({ id: x.id, label: x.name || 'Untitled', hint: 'document', kind: 'doc' as const }))], ({ editor, range, props }) => put({ editor, range }, props)),
    ] as never }),
    Extension.create({ name: 'slash', addProseMirrorPlugins() { return [Suggestion<Pick>({ editor: this.editor, ...suggest('/', q => BLOCKS.filter(b => b.label.toLowerCase().includes(q)), ({ editor, range, props }) => { editor.chain().focus().deleteRange(range).run(); props.run?.(editor as Editor) }) })] } }),
  ], [conn]) // eslint-disable-line react-hooks/exhaustive-deps
  const links = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const editor = useEditor({
    extensions: ext, editable: can, immediatelyRender: true, editorProps: { attributes: { 'aria-label': 'Document', role: 'textbox', 'aria-multiline': 'true' }, handlePaste: (_v, e) => { const f = [...(e.clipboardData?.files ?? [])]; if (f.some(x => x.type.startsWith('image/'))) { void picture(f); return true } return false }, handleDrop: (_v, e) => { const f = [...((e as DragEvent).dataTransfer?.files ?? [])]; if (f.length) { e.preventDefault(); void picture(f); return true } return false } },
    onSelectionUpdate: ({ editor: e }) => { const { from, to, empty } = e.state.selection; if (empty || e.isActive('image') || e.isActive('codeBlock')) return setSel(null); const a = e.view.coordsAtPos(from), b = e.view.coordsAtPos(to); setSel({ x: (a.left + b.left) / 2, y: Math.min(a.top, b.top) }) }, onBlur: () => setTimeout(() => setSel(x => (document.activeElement?.closest('.dbar') ? x : null)), 120),
    // Remember which cards this mentions, so a card can say where it's written about.
    onUpdate: ({ editor: e, transaction }) => { if (!transaction.docChanged) return; clearTimeout(links.current); links.current = setTimeout(() => { const l = new Set<string>(); e.state.doc.descendants(n => { if (n.type.name === 'mention') l.add(String(n.attrs.id)) }); const now = [...l].slice(0, 300), t = thingById(getState(), id); if (t && can && JSON.stringify(t.data.links ?? []) !== JSON.stringify(now)) updateThing(id, { data: { links: now } }) }, 1200) },
  }, [ext, can])
  ref.current = editor
  useEffect(() => { const f = () => file.current?.click(); addEventListener('desk:doc-picture', f); return () => { removeEventListener('desk:doc-picture', f); clearTimeout(links.current) } }, [])
  const B = (l: string, on: boolean, run: () => void, text: string, cls = '') => <button type="button" aria-label={l} title={l} aria-pressed={on} className={(on ? 'on ' : '') + cls} onMouseDown={e => { e.preventDefault(); run() }}>{text}</button>
  /** Turn what's selected into work: a card in this space, linked from here. */
  const toCard = () => { if (!editor) return; const { from, to } = editor.state.selection, t = editor.state.doc.textBetween(from, to, ' ').trim().slice(0, 200); if (!t) return; const c = addCard({ title: t, spaceId: space, columnId: colsOf(getState(), space)[0]?.id, atEnd: true }); editor.chain().focus().insertContentAt({ from, to }, { type: 'mention', attrs: { id: `card:${c}`, label: t } }).run(); feel('stick'); toast('Now it’s a card', undo) }
  return <div className="doc">
    <EditorContent editor={editor} /><input ref={file} type="file" accept="image/*" multiple hidden onChange={e => { void picture([...(e.target.files ?? [])]); e.target.value = '' }} />
    {sel && editor && linking && createPortal(<form className="dbar" style={{ left: sel.x, top: sel.y }} onSubmit={e => { e.preventDefault(); const v = (e.currentTarget.elements[0] as HTMLInputElement).value.trim(), u = /^(https?:\/\/|mailto:)/i.test(v) ? v : /^[\w-]+(\.[\w-]+)+/.test(v) ? `https://${v}` : ''; setLinking(false); if (u) editor.chain().focus().setLink({ href: u }).run(); else editor.commands.focus() }}><input autoFocus placeholder="Paste a link" aria-label="Link" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setLinking(false); editor.commands.focus() } }} /></form>, document.body)}
    {sel && editor && !linking && createPortal(<div className="dbar" role="toolbar" aria-label="Format" style={{ left: sel.x, top: sel.y }}>{B('Bold', editor.isActive('bold'), () => editor.chain().focus().toggleBold().run(), 'B', 'b')}{B('Italic', editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run(), 'i', 'i')}{B('Strike', editor.isActive('strike'), () => editor.chain().focus().toggleStrike().run(), 'S', 's')}{B('Code', editor.isActive('code'), () => editor.chain().focus().toggleCode().run(), '<>')}{B('Heading', editor.isActive('heading', { level: 2 }), () => editor.chain().focus().toggleHeading({ level: 2 }).run(), 'H')}{B('Link', editor.isActive('link'), () => { if (editor.isActive('link')) editor.chain().focus().unsetLink().run(); else setLinking(true) }, 'Link')}{B('Make it a card', false, toCard, 'Make it a card')}</div>, document.body)}
  </div>
}

/** All of a space's documents. */
export function DocList({ spaceId }: { spaceId: ID }) {
  const s = useAppState(), list = [...thingsOf(s, spaceId, 'doc')].sort((a, b) => b.updatedAt - a.updatedAt), make = () => { const id = addThing('doc', spaceId, '', {}, getAuth()?.user.id); feel('tap'); go(`d-${id}`) }
  return <div className="page"><section className="sec"><h2>Documents{list.length > 0 && <span className="c num">{list.length}</span>}<button className="sec-act" onClick={make}>New document</button></h2>{list.map(d => <button key={d.id} className="doc-r" onClick={() => go(`d-${d.id}`)}><Icon n="note" s={17} /><span>{d.name || 'Untitled'}</span><small>{ago(d.updatedAt)}</small></button>)}{!list.length && <div className="calm"><p>Plans, notes, how things work. Written together, linked to the cards.</p><button className="btn primary" onClick={make}>Start one</button></div>}</section></div>
}

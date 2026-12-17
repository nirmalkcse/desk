/* A document as Markdown, for the API, for AI, and for taking away. Pure. */
import * as Y from 'yjs'
const marks = (t: string, a: Record<string, any> = {}) => { if (!t.trim()) return t; let s = t; if (a.code) s = `\`${s}\``; if (a.bold) s = `**${s}**`; if (a.italic) s = `*${s}*`; if (a.strike) s = `~~${s}~~`; if (a.link?.href) s = `[${s}](${a.link.href})`; return s }
const inline = (n: Y.XmlElement | Y.XmlFragment): string => n.toArray().map(x => (x instanceof Y.XmlText ? x.toDelta().map((d: { insert: unknown; attributes?: Record<string, any> }) => (typeof d.insert === 'string' ? marks(d.insert, d.attributes) : '')).join('') : x instanceof Y.XmlElement ? (x.nodeName === 'mention' ? (String(x.getAttribute('id')).startsWith('person:') ? `@${x.getAttribute('label')}` : `[[${x.getAttribute('label')}]]`) : x.nodeName === 'hardBreak' ? '  \n' : inline(x)) : '')).join('')
export function markdown(root: Y.XmlFragment | Y.XmlElement, pad = ''): string {
  const els = root.toArray().filter((x): x is Y.XmlElement => x instanceof Y.XmlElement), list = (l: Y.XmlElement, mark: (i: number, it: Y.XmlElement) => string) => l.toArray().filter((x): x is Y.XmlElement => x instanceof Y.XmlElement).map((it, i) => `${pad}${mark(i, it)} ${markdown(it, pad + '  ').trim()}`).join('\n')
  return els.map(e => { switch (e.nodeName) {
    case 'heading': return `${'#'.repeat(Number(e.getAttribute('level')) || 1)} ${inline(e)}`
    case 'bulletList': return list(e, () => '-'); case 'orderedList': return list(e, i => `${i + 1}.`); case 'taskList': return list(e, (_i, it) => `- [${String(it.getAttribute('checked')) === 'true' ? 'x' : ' '}]`)
    case 'blockquote': return markdown(e).split('\n').map(l => `> ${l}`).join('\n'); case 'codeBlock': return `\`\`\`${e.getAttribute('language') ?? ''}\n${e.toArray().map(x => (x instanceof Y.XmlText ? x.toDelta().map((d: any) => d.insert).join('') : '')).join('')}\n\`\`\``; case 'horizontalRule': return '---'; case 'image': return `![${e.getAttribute('alt') ?? ''}](${e.getAttribute('src')})`
    case 'table': { const r = e.toArray().filter((x): x is Y.XmlElement => x instanceof Y.XmlElement).map(tr => tr.toArray().filter((x): x is Y.XmlElement => x instanceof Y.XmlElement).map(td => markdown(td).replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim())); return r.length ? [`| ${r[0].join(' | ')} |`, `|${r[0].map(() => ' --- ').join('|')}|`, ...r.slice(1).map(c => `| ${c.join(' | ')} |`)].join('\n') : '' }
    default: return pad && root instanceof Y.XmlElement && root.nodeName.endsWith('Item') ? inline(e) : pad + inline(e)
  } }).filter(x => x !== '').join(root instanceof Y.XmlElement && root.nodeName.endsWith('Item') ? '\n' : '\n\n')
}

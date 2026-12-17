/*
 * Email, through any SMTP server you already have (SMTP_URL=smtps://user:pass@mail.example.com).
 * Without one Desk works just the same: admins hand out links themselves, and nothing pretends to send.
 */
import { log } from './http'
import { config } from './config'

let sender: Promise<{ sendMail(m: object): Promise<unknown> }> | null = null
export const canMail = () => !!process.env.SMTP_URL
/** For tests: see what would have been sent. */
export const outbox: { to: string; subject: string; text: string }[] = []
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export async function mail(to: string, subject: string, lines: string[], button?: { label: string; href: string }): Promise<boolean> {
  const text = [...lines, ...(button ? [`${button.label}: ${button.href}`] : [])].join('\n\n')
  if (process.env.SMTP_URL === 'test:') { outbox.push({ to, subject, text }); return true }
  if (!canMail()) return false
  const html = `<div style="font:16px/1.6 system-ui,sans-serif;color:#1c1a17;max-width:480px;margin:0 auto;padding:32px 20px">${lines.map(l => `<p>${esc(l)}</p>`).join('')}${button ? `<p style="margin:28px 0"><a href="${esc(button.href)}" style="background:#2f4f86;color:#fff;text-decoration:none;padding:12px 20px;border-radius:11px;font-weight:600">${esc(button.label)}</a></p><p style="color:#6b6963;font-size:13px">Or open ${esc(button.href)}</p>` : ''}</div>`
  try {
    sender ??= import('nodemailer').then(m => m.createTransport(process.env.SMTP_URL!) as never)
    await (await sender).sendMail({ from: process.env.SMTP_FROM ?? `Desk <desk@${new URL(config.url || 'http://localhost').hostname}>`, to, subject, text, html }); return true
  } catch (e) { log('could not send email', (e as Error).message); return false }
}

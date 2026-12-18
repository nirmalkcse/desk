/*
 * The front door: where Desk opens when you're signed out, and #signin. Nothing else on screen and no words
 * that aren't needed. The lamp comes on, the desk is drawn, a note is set down on it, the name is written out;
 * then the mark rises to its place and the card with the form settles beneath it. Behind it all, silk in one of six
 * deep shades, a new one each time Desk opens (Silk.tsx); the card is a pane of frosted glass over it. While the server is asked how people get in, the entrance is the wait.
 */
import { useEffect, useRef } from 'react'
import { useAuth } from '../lib/auth'
import { useWays } from '../lib/ways'
import { Wordmark, wordmarkMask } from './Logo'
import { Icon } from './bits'
import { goBack } from './back'
import { AccountForm } from './signin'
import { Silk, silkVars } from './Silk'

/** When the card arrives, counted from the door opening: the entrance takes this long. */
const CARD_AT = 2.85

export function Door({ gate }: { gate: boolean }) {
  const ways = useWays(), auth = useAuth(), born = useRef(performance.now())
  useEffect(() => { if (auth && !gate) goBack() }, [auth, gate])
  useEffect(() => { if (gate) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') goBack() }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [gate])
  const open = ways !== null
  // If the server answers late, the card still waits for the entrance, but no longer than that.
  const delay = `${Math.max(0, CARD_AT - (performance.now() - born.current) / 1000).toFixed(2)}s`
  return (
    <div className="frontdoor" style={silkVars()}>
      <div className="fd-bg" aria-hidden="true"><Silk /><i className="fd-grain" /><i className="fd-dark" /></div>
      {!gate && <button type="button" className="fd-close" aria-label="Close" onClick={() => goBack()}><Icon n="x" s={18} /></button>}
      <div className="fd-col">
        <h1 className="fd-mark" style={{ '--mark': wordmarkMask() } as React.CSSProperties}><Wordmark height={36} intro /></h1>
        <div className={'fd-card' + (open ? ' in' : '')} style={open ? { animationDelay: delay } : undefined}>
          {open && ways !== false && <AccountForm logo={false} minimal start={gate ? 'in' : 'up'} onDone={gate ? undefined : goBack} />}
          {ways === false && <p className="fd-off">Desk can’t reach its server just now, so accounts aren’t available. Everything on this device still works.</p>}
        </div>
      </div>
    </div>
  )
}

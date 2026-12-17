/* If a part of Desk breaks, the rest carries on, and you're told plainly. Your work is already saved. */
import { Component, type ReactNode } from 'react'
import { oops } from '../lib/oops'
import { Mark } from './Logo'

export class Safe extends Component<{ children: ReactNode; whole?: boolean; reset?: unknown }, { broke: boolean; at?: unknown }> {
  state = { broke: false, at: undefined as unknown }
  static getDerivedStateFromError() { return { broke: true } }
  componentDidCatch(e: unknown) { oops(e); this.setState({ at: this.props.reset }) }
  // Going somewhere else is a fresh start.
  componentDidUpdate() { if (this.state.broke && this.state.at !== undefined && this.props.reset !== this.state.at) this.setState({ broke: false, at: undefined }) }
  render() {
    if (!this.state.broke) return this.props.children
    return (
      <div className={'broke' + (this.props.whole ? ' whole' : '')} role="alert">
        <Mark size={44} />
        <h2>This part of Desk stopped</h2>
        <p>Your work is saved. Reloading usually fixes it.</p>
        <button className="btn primary" onClick={() => location.reload()}>Reload</button>
      </div>
    )
  }
}

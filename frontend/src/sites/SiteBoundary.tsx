import {Component, type ReactNode} from 'react'

/**
 * Keeps a failure in the optional website builder (a chunk that did not load, a render error) from reaching the
 * page around it. It renders nothing instead, so the local examples keep working exactly as before.
 */
export default class SiteBoundary extends Component<{children: ReactNode}, {failed: boolean}> {
  state = {failed: false}

  static getDerivedStateFromError() {
    return {failed: true}
  }

  componentDidCatch(error: Error) {
    console.error('Website builder hidden after an error:', error?.name)
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}

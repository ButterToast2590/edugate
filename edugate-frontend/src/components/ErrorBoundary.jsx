import { Component } from 'react'
import shared from 'edugate-shared'

export default class ErrorBoundary extends Component {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error, errorInfo) {
    console.error('A rendering error occurred:', error, errorInfo)
  }

  handleRecovery = () => {
    if (this.props.onRecover) {
      this.props.onRecover()
      return
    }
    this.setState({ hasError: false })
  }

  render() {
    if (!this.state.hasError) return this.props.children

    return (
      <section
        role="alert"
        className="mx-auto mt-8 max-w-2xl rounded-card border border-red-200 bg-red-50 p-6 text-red-800"
      >
        <h2 className="text-lg font-semibold">
          {this.props.title || 'This page could not be displayed.'}
        </h2>
        <p className="mt-2 text-sm">{shared.MESSAGES.misunderstood}</p>
        <button
          type="button"
          onClick={this.handleRecovery}
          className="mt-4 rounded-full bg-ios-blue px-5 py-2 text-sm font-semibold text-white hover:bg-ios-blue-dark"
        >
          {this.props.recoveryLabel || 'Try again'}
        </button>
      </section>
    )
  }
}

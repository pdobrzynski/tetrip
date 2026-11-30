import { useEffect, useState } from 'react'
import HowItWorksDiagram from '../components/HowItWorksDiagram'

const FEATURES = [
  {
    icon: '',
    title: 'Auto-wait',
    desc: 'Actions wait until the element is visible and enabled. Assertions retry until the expected state appears. No sleeps.',
  },
  {
    icon: '',
    title: 'Live UI events',
    desc: 'A daemon inside the device sends every change of the screen to your test as it happens. Waits end the moment the UI is ready.',
  },
  {
    icon: '',
    title: 'One connection',
    desc: 'The test run connects to the device once. No proxy server and no reconnect between actions.',
  },
  {
    icon: '',
    title: 'Built on Vitest',
    desc: 'Fixtures, hooks, parallel workers and reporters come from Vitest. Use the tools you already know.',
  },
  {
    icon: '',
    title: 'Many devices',
    desc: 'Run one suite on several devices and emulators in parallel, or write tests that use two devices at once.',
  },
  {
    icon: '',
    title: 'Traces and inspector',
    desc: 'Failed tests save a trace with steps, screenshots and UI events. The live inspector suggests locators.',
  },
]

// The two arrows of public/logo.svg, same coordinates (origin = logo centre)
const BLUE_ARROW = '-147.6,48 -32.4,-48 39.6,-48 -75.6,48 20.4,128 -51.6,128'
const ORANGE_ARROW = '147.6,-48 32.4,48 -39.6,48 75.6,-48 -20.4,-128 51.6,-128'

type Watermark = 'right' | 'split' | 'none'

// Experiment: switch with ?watermark=right|split|none
const WATERMARK: Watermark = (() => {
  const v = new URLSearchParams(window.location.search).get('watermark')
  return v === 'split' || v === 'none' ? v : 'right'
})()

function HeroWatermark({ variant }: { variant: Watermark }) {
  const base: React.CSSProperties = { position: 'absolute', top: '50%', pointerEvents: 'none' }

  if (variant === 'right') {
    // Whole logo, fully inside the hero, its right edge on the right edge of the content column
    return (
      <svg
        aria-hidden
        viewBox="-156 -136 312 272"
        style={{ ...base, right: 'max(24px, calc((100% - 64rem) / 2))', height: '80%', transform: 'translateY(-50%)', opacity: 0.12 }}
      >
        <polygon points={BLUE_ARROW} fill="#2596be" />
        <polygon points={ORANGE_ARROW} fill="#e0774f" />
      </svg>
    )
  }

  if (variant === 'split') {
    // The arrows pulled apart into < … >, framing the hero; each viewBox is its arrow's bounding box
    return (
      <>
        <svg
          aria-hidden
          viewBox="-147.6 -48 187.2 176"
          style={{ ...base, left: '-4%', height: '115%', transform: 'translateY(-42%)', opacity: 0.1 }}
        >
          <polygon points={BLUE_ARROW} fill="#2596be" />
        </svg>
        <svg
          aria-hidden
          viewBox="-39.6 -128 187.2 176"
          style={{ ...base, right: '-4%', height: '115%', transform: 'translateY(-58%)', opacity: 0.1 }}
        >
          <polygon points={ORANGE_ARROW} fill="#e0774f" />
        </svg>
      </>
    )
  }

  return null
}

export default function HomePage() {
  const [visible, setVisible] = useState(false)
  useEffect(() => { setTimeout(() => setVisible(true), 50) }, [])

  return (
    // One background for the whole page, hero included (--home-bg)
    <main style={{ background: 'var(--home-bg)' }}>
      {/* Hero */}
      <section
        className="relative overflow-hidden px-6 pt-24 pb-24"
        style={{ opacity: visible ? 1 : 0, transition: 'opacity 0.4s ease' }}
      >
        {/* Thin line under the navbar in the logo's two colours, blue blending into orange */}
        <div
          aria-hidden
          className="absolute inset-x-0 top-0"
          style={{ height: '3px', background: 'linear-gradient(90deg, #2596be 0%, #e0774f 100%)' }}
        />
        <HeroWatermark variant={WATERMARK} />
        <div className="relative max-w-5xl mx-auto">
          <h1
            className="text-5xl sm:text-6xl font-bold mb-5 tracking-tight"
            style={{ color: 'var(--text-strong)', letterSpacing: '-1px', lineHeight: '1.1' }}
          >
            Tetrip
          </h1>
          <p
            className="text-xl sm:text-2xl max-w-2xl mb-10 leading-relaxed"
            style={{ color: 'var(--text)' }}
          >
            End-to-end test automation for Android apps.
            <br />
            UI, API, network and device conditions from one place.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <a
              href="/docs"
              className="px-5 py-2.5 rounded-lg text-sm font-semibold transition-colors"
              style={{ background: 'var(--btn-primary)', color: '#ffffff', textDecoration: 'none' }}
              onMouseEnter={e => ((e.currentTarget as HTMLElement).style.background = 'var(--btn-primary-hover)')}
              onMouseLeave={e => ((e.currentTarget as HTMLElement).style.background = 'var(--btn-primary)')}
            >
              Get started
            </a>
            <a
              href="/api"
              className="px-5 py-2.5 rounded-lg text-sm font-semibold transition-colors"
              style={{ background: 'var(--bg-subtle)', color: 'var(--text-strong)', textDecoration: 'none', border: '1px solid var(--border)' }}
              onMouseEnter={e => ((e.currentTarget as HTMLElement).style.borderColor = 'var(--accent-warm)')}
              onMouseLeave={e => ((e.currentTarget as HTMLElement).style.borderColor = 'var(--border)')}
            >
              API reference
            </a>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="px-6 pb-16">
        <div className="max-w-5xl mx-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {FEATURES.map(f => (
              <div
                key={f.title}
                className="rounded-xl p-6 transition-colors"
                style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}
                onMouseEnter={e => ((e.currentTarget as HTMLElement).style.borderColor = 'var(--accent-warm)')}
                onMouseLeave={e => ((e.currentTarget as HTMLElement).style.borderColor = 'var(--border)')}
              >
                <div className="text-2xl mb-3">{f.icon}</div>
                <div className="font-semibold mb-2 text-lg" style={{ color: 'var(--text-strong)' }}>{f.title}</div>
                <div className="text-base leading-relaxed" style={{ color: 'var(--text)' }}>{f.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="px-6 pb-20">
        <div className="max-w-5xl mx-auto">
          <div
            className="rounded-xl p-6 sm:p-8"
            style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}
          >
            <HowItWorksDiagram />
          </div>
          <p
            className="mt-6 pl-4 text-base leading-relaxed"
            style={{ color: 'var(--text)', borderLeft: '3px solid var(--accent-warm)' }}
          >
            Most tools poll the device and guess how long to wait. Tetrip is told the moment the screen changes, so tests need no sleeps and no retries.
          </p>
        </div>
      </section>

      {/* Open source + Sponsorship */}
      <section className="px-6 py-16" style={{ borderTop: '1px solid var(--border-soft)' }}>
        <div className="max-w-3xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6">
          <div
            className="rounded-xl p-6"
            style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}
          >
            <div className="flex items-center gap-2 mb-3">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" strokeWidth="2" style={{ stroke: 'var(--accent)' }}>
                <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22" />
              </svg>
              <h3 className="font-semibold text-base" style={{ color: 'var(--text-strong)' }}>Open source</h3>
            </div>
            <p className="text-sm leading-relaxed mb-4" style={{ color: 'var(--text)' }}>
              Tetrip is open source under the MIT license. Bug reports, ideas and pull requests
              are welcome on GitHub.
            </p>
            <a
              href="https://github.com/pdobrzynski/tetrip"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm font-medium transition-colors"
              style={{ color: 'var(--accent)', textDecoration: 'none' }}
              onMouseEnter={e => ((e.currentTarget as HTMLElement).style.color = 'var(--accent-strong)')}
              onMouseLeave={e => ((e.currentTarget as HTMLElement).style.color = 'var(--accent)')}
            >
              View on GitHub
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M5 12h14M12 5l7 7-7 7" />
              </svg>
            </a>
          </div>

          <div
            className="rounded-xl p-6"
            style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}
          >
            <div className="flex items-center gap-2 mb-3">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" strokeWidth="2" style={{ stroke: 'var(--accent-warm)' }}>
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
              </svg>
              <h3 className="font-semibold text-base" style={{ color: 'var(--text-strong)' }}>Sponsorship</h3>
            </div>
            <p className="text-sm leading-relaxed mb-4" style={{ color: 'var(--text)' }}>
              Tetrip is built and maintained by a small team. If it saves you time, consider
              sponsoring the project. Sponsors fund maintenance, new features and documentation.
            </p>
            <a
              href="https://github.com/sponsors/pdobrzynski"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm font-medium transition-colors"
              style={{ color: 'var(--accent-warm-text)', textDecoration: 'none' }}
              onMouseEnter={e => ((e.currentTarget as HTMLElement).style.color = 'var(--accent-warm)')}
              onMouseLeave={e => ((e.currentTarget as HTMLElement).style.color = 'var(--accent-warm-text)')}
            >
              Become a sponsor
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M5 12h14M12 5l7 7-7 7" />
              </svg>
            </a>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer
        className="px-6 py-6 text-center text-xs"
        // Logo blue in both themes, white text on top
        style={{ background: '#2596be', color: 'rgba(255,255,255,0.9)' }}
      >
        Tetrip: open source end-to-end testing for Android
      </footer>
    </main>
  )
}

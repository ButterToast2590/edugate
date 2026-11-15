import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import LoginModal from '../components/LoginModal'

const img = (name) => '/images/landing/' + name

const slides = [
  {
    image: img('hero-1.jpg'),
    title: 'Online Registration',
    text: 'New freshmen, transferees and shiftees can start their application from anywhere, on any device.',
  },
  {
    image: img('hero-2.jpg'),
    title: 'No queues. No paperwork.',
    text: 'Upload your requirements, choose a payment plan and track every step of your enrollment online.',
  },
  {
    image: img('hero-3.jpg'),
    title: 'Your schedule, sorted',
    text: 'EduGate checks your prerequisites and suggests a conflict-free timetable in minutes.',
  },
]

const features = [
  {
    image: img('feature-1.jpg'),
    title: 'Paperless registration',
    text: 'Fill out your application and upload requirements online, then track their status anytime.',
  },
  {
    image: img('feature-2.jpg'),
    title: 'Automatic prerequisite checks',
    text: 'EduGate checks your passed subjects and unlocks only the subjects you can take.',
  },
  {
    image: img('feature-3.jpg'),
    title: 'Conflict-free schedules',
    text: 'Choose your preferred days and times and get suggested timetables without overlaps.',
  },
  {
    image: img('feature-4.jpg'),
    title: 'Instant assessment form',
    text: 'Once your payment is verified, download your official Registration Assessment Form.',
  },
]

const steps = ['Register online', 'Upload requirements', 'Pay and get verified', 'Download your RAF']

export default function Landing({ openLogin = false }) {
  const [showLogin, setShowLogin] = useState(openLogin)
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const many = slides.length > 1

  useEffect(() => {
    if (paused || !many) return
    const id = setInterval(() => setIndex((i) => (i + 1) % slides.length), 6000)
    return () => clearInterval(id)
  }, [paused, many])

  const prev = () => setIndex((i) => (i - 1 + slides.length) % slides.length)
  const next = () => setIndex((i) => (i + 1) % slides.length)

  return (
    <div className="min-h-screen bg-white">
      {/* Header */}
      <header className="glass sticky top-0 z-40 border-b border-line">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink text-lg font-bold text-white">
              E
            </div>
            <div className="leading-tight">
              <p className="text-lg font-bold">EduGate</p>
              <p className="text-xs text-muted">APSO University</p>
            </div>
          </div>
          <nav className="flex items-center gap-6 text-sm font-medium">
            <a href="#" className="hidden hover:text-ios-blue sm:inline">Campus Helpdesk</a>
            <a href="#" className="hidden hover:text-ios-blue sm:inline">FAQ</a>
            <button
              onClick={() => setShowLogin(true)}
              className="rounded-full bg-ios-blue px-5 py-2 font-semibold text-white hover:bg-ios-blue-dark"
            >
              Log In
            </button>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="relative h-[70vh] min-h-[420px] overflow-hidden bg-neutral-800">
        {slides.map((s, i) => (
          <div
            key={s.title}
            className={`absolute inset-0 transition-opacity duration-700 ${
              i === index ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <img src={s.image} alt="" className="absolute inset-0 h-full w-full object-cover" />
            <div className="absolute inset-0 bg-linear-to-r from-black/65 via-black/35 to-transparent" />
            <div className="relative mx-auto flex h-full max-w-6xl flex-col justify-center px-6 text-white">
              <h1 className="text-4xl font-bold sm:text-5xl">{s.title}</h1>
              <p className="mt-4 max-w-xl text-lg/relaxed text-white/90">{s.text}</p>
              <Link
                to="/register"
                className="mt-8 w-fit rounded-full bg-white px-6 py-3 font-semibold text-ink hover:bg-white/90"
              >
                Register now
              </Link>
            </div>
          </div>
        ))}
        {many && (
          <div className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/40 px-2 py-1 text-white backdrop-blur">
            <button onClick={prev} aria-label="Previous slide" className="px-3 py-1 text-xl">‹</button>
            <button
              onClick={() => setPaused(!paused)}
              aria-label={paused ? 'Play slides' : 'Pause slides'}
              className="px-3 py-1 text-sm"
            >
              {paused ? '▶' : '❚❚'}
            </button>
            <button onClick={next} aria-label="Next slide" className="px-3 py-1 text-xl">›</button>
          </div>
        )}
      </section>

      {/* Features */}
      <section className="mx-auto max-w-6xl px-6 py-16">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
          {features.map((f) => (
            <div key={f.title}>
              <div className="aspect-[4/3] overflow-hidden rounded-card bg-neutral-200">
                <img src={f.image} alt={f.title} className="h-full w-full object-cover" />
              </div>
              <h3 className="mt-5 font-bold">{f.title}</h3>
              <p className="mt-2 text-sm text-muted">{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Dark band */}
      <section className="bg-ink text-white">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-6 py-16 md:grid-cols-2">
          <div className="aspect-[4/3] overflow-hidden rounded-card bg-neutral-700">
            <img src={img('band.jpg')} alt="Students" className="h-full w-full object-cover" />
          </div>
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-white/60">How it works</p>
            <ol className="mt-4 space-y-3">
              {steps.map((s, i) => (
                <li key={s} className="flex items-center gap-4">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/40 text-sm font-semibold">
                    {i + 1}
                  </span>
                  <span className="text-lg">{s}</span>
                </li>
              ))}
            </ol>
            <a
              href="#"
              className="mt-8 inline-block rounded-full border border-white/70 px-6 py-2 font-semibold hover:bg-white/10"
            >
              Learn more
            </a>
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className="relative overflow-hidden bg-neutral-800 py-24 text-center text-white">
        <img src={img('stats.jpg')} alt="" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-black/60" />
        <div className="relative flex flex-wrap items-center justify-center gap-20">
          <div>
            <p className="text-6xl font-light">4</p>
            <p className="mt-2">Steps to enroll</p>
          </div>
          <div>
            <p className="text-6xl font-light">24/7</p>
            <p className="mt-2">Online access</p>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-line bg-white py-8 text-center text-sm text-muted">
        © {new Date().getFullYear()} EduGate · APSO University
      </footer>

      {showLogin && <LoginModal onClose={() => setShowLogin(false)} />}
    </div>
  )
}
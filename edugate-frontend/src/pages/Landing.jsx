import { Link, useLocation, useNavigate } from 'react-router-dom'
import APSOUniversityLogo from '../components/APSOUniversityLogo'
import CloudWaveDivider from '../components/CloudWaveDivider'
import LoginPortalModal from '../components/LoginPortalModal'
import apsoClassroom from '../assets/apso/apso-classroom.png'
import apsoClassroomPanorama from '../assets/apso/apso-classroom-panorama.jpg'
import apsoLaptopEnrollment from '../assets/apso/apso-laptop-enrollment.jpg'
import apsoLaptop from '../assets/apso/apso-laptop.png'
import apsoLibrary from '../assets/apso/apso-library.png'
import apsoLibraryResearch from '../assets/apso/apso-library-research.jpg'
import apsoMobileEnrollment from '../assets/apso/apso-mobile-enrollment.jpg'
import apsoPhone from '../assets/apso/apso-phone.png'
import apsoStudentDocuments from '../assets/apso/apso-student-documents.jpg'
import apsoStudentHero from '../assets/apso/apso-student-hero.jpg'
import apsoStudentsStudyingTogether from '../assets/apso/apso-students-studying-together.jpg'
import apsoStudentBoy from '../assets/apso/apso-student-boy.png'
import apsoStudentCourses from '../assets/apso/apso-student-courses.png'
import apsoStudentSmiling from '../assets/apso/apso-student-smiling.png'
import apsoStudentsStudying from '../assets/apso/apso-students-studying.png'
import apsoUniversityCampus from '../assets/apso/apso-university-campus.png'

const enrollmentPathways = [
  {
    number: '01',
    tag: 'Starting out',
    title: 'Regular batch enrollment',
    description:
      'Review your curriculum, compare complete batch schedules, and choose one that fits your week.',
    image: apsoStudentsStudyingTogether,
    imageAlt: 'APSO students studying together',
    imageAspectClass: 'aspect-[1.75/1]',
    link: '/login/student',
    action: 'Explore the Student Portal',
  },
  {
    number: '02',
    tag: 'Your own pace',
    title: 'Irregular & transferee enrollment',
    description:
      'Start an application or continue your academic journey with a path shaped around your records.',
    image: apsoStudentDocuments,
    imageAlt: 'APSO applicant holding enrollment documents',
    imageAspectClass: 'aspect-[1.25/1]',
    link: '/register',
    action: 'Start an application',
  },
  {
    number: '03',
    tag: 'Clear next steps',
    title: 'Payment & assessment',
    description:
      'Follow your payment plan and enrollment status through the appropriate review steps.',
    image: apsoLaptopEnrollment,
    imageAlt: 'Laptop displaying the APSO online enrollment portal',
    imageAspectClass: 'aspect-[1.46/1]',
    link: '/login/student',
    action: 'View your account',
  },
]

const portalFeatures = [
  {
    iconType: 'checklist',
    title: 'Know what comes next',
    description: 'See your curriculum checklist and the next step in your enrollment journey.',
  },
  {
    iconType: 'calendar',
    title: 'Find a schedule that fits',
    description: 'Compare available class schedules before choosing a batch.',
  },
  {
    iconType: 'documents',
    title: 'Keep requirements together',
    description: 'Follow application, approval, and enrollment records in one place.',
  },
  {
    iconType: 'payment',
    title: 'Understand your payment steps',
    description: 'Review your payment plan and follow its status through the Cashier.',
  },
]

const campusGallery = [
  {
    image: apsoUniversityCampus,
    imageAlt: 'APSO University campus framed by trees',
    title: 'A welcoming first step',
    description: 'Get started with a clear application path.',
  },
  {
    image: apsoClassroom,
    imageAlt: 'Students following a lecture in an APSO classroom',
    title: 'Learning together',
    description: 'Keep your focus on the people and learning that matter.',
  },
  {
    image: apsoLibrary,
    imageAlt: 'APSO student using a library scanner',
    title: 'A week that works for you',
    description: 'Compare schedules and make an informed choice.',
  },
]

const sampleStudentJourneys = [
  {
    quote: 'I can see what to finish before I move on to choosing classes.',
    attribution: 'New enrollee - Althea O. Pancho',
    image: apsoStudentSmiling,
    imageAlt: 'Smiling student holding books on campus',
    backgroundClass: 'bg-card-surface',
  },
  {
    quote: 'Comparing batch schedules makes it easier to find a good fit.',
    attribution: 'Continuing student - Kacy Aliana Hufemia',
    image: apsoStudentsStudying,
    imageAlt: 'Four students working together around a laptop',
    backgroundClass: 'bg-warm-beige',
  },
  {
    quote: 'My enrollment and payment steps are easier to follow in one place.',
    attribution: 'Regular student - Gemmalyn Pielago',
    image: apsoStudentCourses,
    imageAlt: 'APSO students from different programs standing together on campus',
    backgroundClass: 'bg-pale-oat',
  },
  {
    quote: 'My irregular study plan gives me a clear next step each semester.',
    attribution: 'Super Irregular - Gilbert Adriane P. Tica',
    image: apsoStudentBoy,
    imageAlt: 'Student holding a folder in a campus hallway',
    backgroundClass: 'bg-pale-oat',
  },
]

function LandingFeatureIcon({ iconType }) {
  const sharedSvgProps = {
    'aria-hidden': true,
    className: 'h-6 w-6',
    fill: 'none',
    stroke: 'currentColor',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    strokeWidth: 1.8,
    viewBox: '0 0 24 24',
  }

  if (iconType === 'checklist') {
    return (
      <svg {...sharedSvgProps}>
        <path d="M9 5h10M9 12h10M9 19h10" />
        <path d="m4 5 1.2 1.2L7.5 4M4 12l1.2 1.2L7.5 11M4 19l1.2 1.2L7.5 18" />
      </svg>
    )
  }

  if (iconType === 'calendar') {
    return (
      <svg {...sharedSvgProps}>
        <rect x="3.5" y="5" width="17" height="16" rx="2.5" />
        <path d="M7.5 3v4M16.5 3v4M3.5 10h17M8 14h2M14 14h2M8 17h2" />
      </svg>
    )
  }

  if (iconType === 'documents') {
    return (
      <svg {...sharedSvgProps}>
        <path d="M7 3.5h7l4 4v13H7z" />
        <path d="M14 3.5v4h4M10 12h5M10 16h5M4 7v14h3" />
      </svg>
    )
  }

  return (
    <svg {...sharedSvgProps}>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M3 10h18M7 15h4" />
      <circle cx="17" cy="15" r="1.5" />
    </svg>
  )
}

export default function Landing({ openLogin = false }) {
  const location = useLocation()
  const navigate = useNavigate()
  const isLoginModalOpen = openLogin || location.pathname.startsWith('/login')
  const initialPortalRole =
    location.pathname === '/login/student'
      ? 'student'
      : location.pathname === '/login/staff'
        ? 'personnel'
        : null

  function openLoginModal(portalRole) {
    navigate(portalRole ? `/login/${portalRole}` : '/login')
  }

  function closeLoginModal() {
    navigate('/')
  }

  return (
    <div className="playful-page-background min-h-screen">
      <main>
        <section className="playful-hero relative overflow-hidden bg-navy-primary text-card-surface">
          <header className="relative z-10">
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-5 px-6 py-5 lg:px-10">
              <a href="#home" className="flex items-center gap-3" aria-label="APSO University home">
                <APSOUniversityLogo
                  surface="dark"
                  className="h-14 w-14 rounded-2xl bg-card-surface/10 p-1 shadow-sm"
                />
                <span className="leading-tight">
                  <span className="block text-lg font-bold tracking-wide text-card-surface">
                    APSO University
                  </span>
                  <span className="block text-xs font-medium text-card-surface/70">
                    EduGate enrollment portal
                  </span>
                </span>
              </a>

              <nav
                aria-label="Main navigation"
                className="flex items-center gap-5 text-sm font-semibold text-card-surface/85"
              >
                <a href="#about" className="hidden transition-colors hover:text-soft-gold md:inline">
                  About
                </a>
                <a href="#pathways" className="hidden transition-colors hover:text-soft-gold sm:inline">
                  Enrollment
                </a>
                <a href="#campus-life" className="hidden transition-colors hover:text-soft-gold lg:inline">
                  Campus life
                </a>
                <button
                  type="button"
                  onClick={() => openLoginModal()}
                  className="rounded-full bg-soft-gold px-6 py-3 font-bold text-navy-primary shadow-md hover:brightness-95"
                >
                  Log In
                </button>
              </nav>
            </div>
          </header>

          <div
            id="home"
            className="relative z-10 mx-auto grid min-h-[560px] max-w-7xl items-center gap-12 px-6 pb-32 pt-10 lg:grid-cols-[1.05fr_0.95fr] lg:px-10 lg:pb-36 lg:pt-12"
          >
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-card-surface">
                A brighter way to begin
              </p>
              <h1 className="mt-7 max-w-2xl text-5xl font-black leading-[1.04] tracking-tight text-card-surface sm:text-6xl lg:text-7xl">
                Your next chapter starts <span className="text-soft-gold">here.</span>
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-8 text-card-surface/80 sm:text-xl">
                Take the guesswork out of enrollment. EduGate brings your application, class
                choices, and next steps into one welcoming place.
              </p>
              <div className="mt-9 flex flex-wrap items-center gap-4">
                <Link
                  to="/register"
                  className="inline-flex items-center gap-3 rounded-full bg-soft-gold px-7 py-4 font-bold text-navy-primary shadow-lg transition hover:-translate-y-0.5 hover:shadow-xl"
                >
                  Start your application <span aria-hidden="true">→</span>
                </Link>
                <a
                  href="#pathways"
                  className="rounded-full border border-card-surface/35 px-6 py-4 font-semibold text-card-surface transition hover:border-soft-gold hover:text-soft-gold"
                >
                  Explore enrollment
                </a>
              </div>
              <div className="mt-9 flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium text-card-surface/70">
                <span>Freshmen</span>
                <span aria-hidden="true" className="text-soft-gold">•</span>
                <span>Continuing students</span>
                <span aria-hidden="true" className="text-soft-gold">•</span>
                <span>Transferees</span>
              </div>
            </div>

            <div className="relative mx-auto w-full max-w-[540px] pb-7 sm:px-7">
              <div className="absolute -left-2 top-10 h-24 w-24 rounded-full border-[10px] border-soft-gold/25 sm:-left-3 sm:h-32 sm:w-32" />
              <div className="absolute -right-2 bottom-16 h-20 w-20 rotate-12 rounded-[28px] border-2 border-card-surface/30 sm:-right-1 sm:h-28 sm:w-28" />
              <div className="relative rotate-1 overflow-hidden rounded-[32px] border-[7px] border-card-surface bg-warm-beige shadow-2xl">
                <img
                  src={apsoStudentHero}
                  alt="Smiling APSO student working on a laptop"
                  className="aspect-[1.12/1] w-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-navy-deep/85 to-transparent px-6 pb-6 pt-16 text-card-surface">
                  <p className="text-sm font-semibold uppercase tracking-[0.18em] text-soft-gold">
                    Your journey, made clearer
                  </p>
                  <p className="mt-2 text-2xl font-bold">Your next step.</p>
                </div>
              </div>

              <div className="absolute -left-1 top-4 max-w-[215px] rounded-[20px] border border-border-subtle bg-card-surface p-4 text-navy-primary shadow-xl sm:-left-5 sm:top-8">
                <p className="text-xs font-bold uppercase tracking-wide text-text-secondary">
                  A good place to begin
                </p>
                <p className="mt-1 font-bold">Review your checklist</p>
                <div className="mt-3 flex gap-1.5" aria-hidden="true">
                  <span className="h-1.5 flex-1 rounded-full bg-soft-gold" />
                  <span className="h-1.5 flex-1 rounded-full bg-soft-gold/40" />
                  <span className="h-1.5 flex-1 rounded-full bg-border-subtle" />
                </div>
              </div>

              <div className="absolute -right-1 bottom-0 max-w-[230px] rounded-[20px] bg-soft-gold p-4 text-navy-primary shadow-xl sm:-right-4">
                <p className="text-sm font-bold">A schedule that fits</p>
                <p className="mt-1 text-xs leading-5 text-navy-primary/80">
                  Compare available batches before you choose.
                </p>
              </div>
            </div>
          </div>

          <CloudWaveDivider
            fillColor="var(--color-warm-beige)"
            className="absolute inset-x-0 bottom-0 z-10 h-20 w-full sm:h-24"
          />
        </section>

        <section aria-label="EduGate at a glance" className="bg-warm-beige px-6 py-10 sm:py-14">
          <div className="mx-auto grid max-w-6xl gap-4 sm:grid-cols-3">
            <div className="rounded-[24px] border border-border-subtle bg-card-surface/80 px-5 py-6 text-center shadow-sm">
              <p className="text-4xl font-black text-navy-primary sm:text-5xl">
                4<span className="text-soft-gold">.</span>
              </p>
              <p className="mt-2 font-semibold text-text-secondary">guided enrollment steps</p>
            </div>
            <div className="rounded-[24px] border border-border-subtle bg-card-surface/80 px-5 py-6 text-center shadow-sm">
              <p className="text-4xl font-black text-navy-primary sm:text-5xl">
                3<span className="text-soft-gold">.</span>
              </p>
              <p className="mt-2 font-semibold text-text-secondary">connected staff teams</p>
            </div>
            <div className="rounded-[24px] border border-border-subtle bg-card-surface/80 px-5 py-6 text-center shadow-sm">
              <p className="text-4xl font-black text-navy-primary sm:text-5xl">
                1<span className="text-soft-gold">.</span>
              </p>
              <p className="mt-2 font-semibold text-text-secondary">place to follow your progress</p>
            </div>
          </div>
        </section>

        <section id="about" className="bg-card-surface px-6 py-20 sm:py-28">
          <div className="mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-[0.75fr_1.15fr_1fr] lg:gap-14">
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-soft-gold">
                Welcome to APSO
              </p>
              <h2 className="mt-4 text-4xl font-black leading-tight text-navy-primary sm:text-5xl">
                A little more clarity. A lot more possibility.
              </h2>
              <div className="mt-6 h-1.5 w-20 rounded-full bg-soft-gold" />
            </div>

            <div className="relative mx-auto h-[360px] w-full max-w-[460px]">
              <div className="absolute left-2 top-3 h-[285px] w-[72%] -rotate-6 overflow-hidden rounded-[28px] border-[7px] border-card-surface shadow-xl">
                <img
                  src={apsoLibraryResearch}
                  alt="APSO student scanning a book in the library"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="absolute bottom-1 right-2 h-[270px] w-[46%] rotate-6 overflow-hidden rounded-[28px] border-[7px] border-card-surface shadow-xl">
                <img
                  src={apsoPhone}
                  alt="APSO University enrollment portal displayed on a smartphone"
                  className="h-full w-full object-cover object-center"
                />
              </div>
              <span className="absolute right-8 top-2 h-14 w-14 rounded-full border-[5px] border-soft-gold/70" />
              <span className="absolute bottom-8 left-4 h-10 w-10 rotate-12 rounded-xl bg-warm-beige" />
            </div>

            <div>
              <p className="text-lg leading-8 text-text-secondary">
                Starting university should feel exciting, not confusing. EduGate helps APSO
                students and staff keep applications, curriculum steps, class schedules, and
                enrollment progress connected from the first sign-in onward.
              </p>
              <Link
                to="/register"
                className="mt-7 inline-flex items-center gap-3 rounded-full bg-navy-primary px-6 py-3.5 font-bold text-card-surface shadow-md transition hover:bg-navy-deep"
              >
                See how to get started <span aria-hidden="true">→</span>
              </Link>
            </div>
          </div>
        </section>

        <section id="pathways" className="landing-pattern-surface relative overflow-hidden bg-warm-beige px-6 py-20 sm:py-28">
          <span aria-hidden="true" className="absolute -right-12 top-16 h-40 w-40 rounded-full border-[18px] border-soft-gold/20" />
          <span aria-hidden="true" className="absolute -bottom-12 left-[8%] h-32 w-32 rotate-12 rounded-[32px] bg-card-surface/35" />
          <div className="relative mx-auto max-w-7xl">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-text-secondary">
                Find your way
              </p>
              <h2 className="mt-3 text-4xl font-black text-navy-primary sm:text-5xl">
                Your path, your next step
              </h2>
              <p className="mt-4 text-lg leading-7 text-text-secondary">
                Whether you are just getting started or planning the next term, there is a clear
                place to begin.
              </p>
            </div>

            <div className="mt-14 grid items-stretch gap-6 md:grid-cols-3">
              {enrollmentPathways.map((pathway, index) => (
                <article
                  key={pathway.title}
                  className={`flex h-full flex-col overflow-hidden rounded-[24px] border border-border-subtle bg-card-surface p-3 shadow-md transition hover:-translate-y-2 hover:shadow-xl ${
                    index === 1 ? 'md:mt-10' : ''
                  }`}
                >
                  <div className="relative overflow-hidden rounded-[18px]">
                    <img
                      src={pathway.image}
                      alt={pathway.imageAlt}
                      className={`${pathway.imageAspectClass} w-full object-cover`}
                    />
                    <span className="absolute left-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-soft-gold font-black text-navy-primary shadow-md">
                      {pathway.number}
                    </span>
                  </div>
                  <div className="flex flex-1 flex-col px-3 pb-3 pt-5">
                    <span className="inline-flex rounded-full bg-warm-beige px-3 py-1 text-xs font-bold text-navy-primary">
                      {pathway.tag}
                    </span>
                    <h3 className="mt-4 text-xl font-bold text-navy-primary">{pathway.title}</h3>
                    <p className="mt-2 min-h-[72px] text-sm leading-6 text-text-secondary">
                      {pathway.description}
                    </p>
                    <Link
                      to={pathway.link}
                      className="mt-auto inline-flex items-center gap-2 pt-4 font-bold text-navy-primary hover:text-text-secondary"
                    >
                      {pathway.action} <span aria-hidden="true">→</span>
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="how-it-works" className="bg-page-surface px-6 py-20 sm:py-28">
          <div className="mx-auto grid max-w-7xl gap-14 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-soft-gold">
                Small steps, big things
              </p>
              <h2 className="mt-3 max-w-xl text-4xl font-black leading-tight text-navy-primary sm:text-5xl">
                Everything feels easier when you know what comes next.
              </h2>
              <p className="mt-5 max-w-xl text-lg leading-8 text-text-secondary">
                EduGate brings the important parts of enrollment together, while keeping each
                portal focused on the people and tasks it supports.
              </p>
              <div className="mt-9 grid grid-cols-2 gap-4">
                <div className="rotate-[-2deg] overflow-hidden rounded-[24px] border-[5px] border-card-surface shadow-lg">
                  <img
                    src={apsoMobileEnrollment}
                    alt="APSO enrollment portal displayed on a phone"
                    className="aspect-[1.03/1] w-full object-cover"
                  />
                </div>
                <div className="mt-8 rotate-[3deg] overflow-hidden rounded-[24px] border-[5px] border-card-surface shadow-lg">
                  <img
                    src={apsoLaptop}
                    alt="Laptop showing the APSO enrollment program selection"
                    className="aspect-[1.46/1] w-full object-cover object-center"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-4">
              {portalFeatures.map((feature, index) => (
                <article
                  key={feature.title}
                  className="flex items-start gap-5 rounded-[24px] border border-border-subtle bg-card-surface p-5 shadow-sm transition hover:-translate-y-1 hover:shadow-md sm:p-6"
                >
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-warm-beige text-navy-primary">
                    <LandingFeatureIcon iconType={feature.iconType} />
                  </span>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.15em] text-soft-gold">
                      Step {index + 1}
                    </p>
                    <h3 className="mt-1 text-lg font-bold text-navy-primary">{feature.title}</h3>
                    <p className="mt-1 text-sm leading-6 text-text-secondary">{feature.description}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <div className="bg-page-surface">
          <CloudWaveDivider
            fillColor="var(--color-warm-beige)"
            className="block h-20 w-full sm:h-24"
          />
        </div>

        <section id="campus-life" className="landing-pattern-surface bg-warm-beige px-6 pb-20 pt-10 sm:pb-28 sm:pt-14">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-text-secondary">
                Life at APSO
              </p>
              <h2 className="mt-3 text-4xl font-black text-navy-primary sm:text-5xl">
                Make room for what you came here to do.
              </h2>
            </div>

            <div className="mt-12 grid items-end gap-6 md:grid-cols-12">
              <div className="overflow-hidden rounded-[28px] border-[6px] border-card-surface shadow-lg md:col-span-12">
                <img
                  src={apsoClassroomPanorama}
                  alt="Wide view of students learning together in an APSO classroom"
                  className="aspect-[6.86/1] min-h-28 w-full object-cover object-center"
                />
              </div>
              {campusGallery.map((card, index) => (
                <article
                  key={card.title}
                  className={`group relative pb-5 ${
                    index === 0 || index === 2 ? 'md:col-span-5' : 'md:col-span-2'
                  }`}
                >
                  <div className="overflow-hidden rounded-[28px] border-[6px] border-card-surface shadow-lg">
                    <img
                      src={card.image}
                      alt={card.imageAlt}
                      className={`${
                        index === 1 ? 'aspect-square' : 'aspect-[1.75/1]'
                      } w-full object-cover transition duration-500 group-hover:scale-105`}
                    />
                  </div>
                  <div className="relative mx-4 -mt-7 rounded-full border border-border-subtle bg-card-surface px-5 py-4 text-center shadow-md">
                    <h3 className="font-bold text-navy-primary">{card.title}</h3>
                    <p className="mt-1 text-sm text-text-secondary">{card.description}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-page-surface px-6 py-20 sm:py-28">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-soft-gold">
                A little encouragement
              </p>
              <h2 className="mt-3 text-4xl font-black text-navy-primary sm:text-5xl">
                Student voices, one step at a time.
              </h2>
            </div>

            <div className="mt-12 grid items-stretch gap-5 md:grid-cols-2 xl:grid-cols-4">
              {sampleStudentJourneys.map((journey) => (
                <figure
                  key={journey.attribution}
                  className={`flex h-full flex-col overflow-hidden rounded-[26px] border border-border-subtle shadow-sm ${journey.backgroundClass}`}
                >
                  <div className="aspect-[4/3] overflow-hidden">
                    <img
                      src={journey.image}
                      alt={journey.imageAlt}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover object-top"
                    />
                  </div>
                  <div className="relative flex flex-1 flex-col p-6">
                    <span aria-hidden="true" className="absolute right-5 top-0 text-6xl font-black text-soft-gold/55">
                      “
                    </span>
                    <blockquote className="relative mt-6 text-lg font-semibold leading-7 text-navy-primary">
                      “{journey.quote}”
                    </blockquote>
                    <figcaption className="mt-auto border-t border-border-subtle pt-4 text-sm font-bold text-text-secondary">
                      {journey.attribution}
                    </figcaption>
                  </div>
                </figure>
              ))}
            </div>
          </div>
        </section>

        <div className="bg-page-surface">
          <CloudWaveDivider fillColor="var(--color-navy-primary)" className="block h-20 w-full sm:h-24" />
        </div>

        <footer className="bg-navy-primary px-6 pb-8 pt-10 text-card-surface">
          <div className="mx-auto max-w-7xl">
            <div className="grid gap-10 border-b border-card-surface/20 pb-10 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <a href="#home" className="inline-flex items-center gap-3" aria-label="APSO University home">
                  <APSOUniversityLogo
                    surface="dark"
                    className="h-12 w-12 rounded-2xl bg-card-surface/10 p-1"
                  />
                  <span className="font-bold">APSO University</span>
                </a>
                <p className="mt-4 max-w-xs text-sm leading-6 text-card-surface/70">
                  EduGate helps make each enrollment step easier to see and follow.
                </p>
              </div>

              <div>
                <h2 className="font-bold text-soft-gold">Explore</h2>
                <ul className="mt-4 space-y-3 text-sm text-card-surface/75">
                  <li><a href="#about" className="hover:text-soft-gold">About EduGate</a></li>
                  <li><a href="#pathways" className="hover:text-soft-gold">Enrollment pathways</a></li>
                  <li><a href="#campus-life" className="hover:text-soft-gold">Campus life</a></li>
                </ul>
              </div>

              <div>
                <h2 className="font-bold text-soft-gold">Portals</h2>
                <ul className="mt-4 space-y-3 text-sm text-card-surface/75">
                  <li>
                    <button type="button" onClick={() => openLoginModal('student')} className="hover:text-soft-gold">
                      Student Portal
                    </button>
                  </li>
                  <li>
                    <button type="button" onClick={() => openLoginModal('staff')} className="hover:text-soft-gold">
                      Staff Portal
                    </button>
                  </li>
                  <li><Link to="/register" className="hover:text-soft-gold">Create an account</Link></li>
                </ul>
              </div>

              <div>
                <h2 className="font-bold text-soft-gold">Campus support</h2>
                <p className="mt-4 text-sm leading-6 text-card-surface/75">
                  For enrollment or account assistance, please connect with the appropriate APSO
                  University campus office.
                </p>
                <a href="#how-it-works" className="mt-3 inline-block text-sm font-semibold text-card-surface hover:text-soft-gold">
                  Review enrollment steps →
                </a>
              </div>
            </div>

            <div className="pt-8 text-center">
              <p className="text-3xl font-black tracking-[0.12em] text-soft-gold sm:text-5xl">
                APSO UNIVERSITY
              </p>
              <p className="mt-2 text-sm font-semibold tracking-[0.35em] text-warm-beige sm:text-base">
                EDUGATE
              </p>
              <p className="mt-6 text-xs text-card-surface/55">
                © {new Date().getFullYear()} APSO University · EduGate
              </p>
            </div>
          </div>
        </footer>
      </main>

      {isLoginModalOpen && (
        <LoginPortalModal
          initialPortalRole={initialPortalRole}
          onClose={closeLoginModal}
        />
      )}
    </div>
  )
}

import navyLogo from '../assets/apso/apso-logo-navy.png'
import creamLogo from '../assets/apso/apso-logo-cream.png'

export default function APSOUniversityLogo({ surface = 'light', className = '' }) {
  const logoSource = surface === 'dark' ? creamLogo : navyLogo

  return (
    <img
      src={logoSource}
      alt="APSO University logo"
      className={`shrink-0 object-contain ${className}`}
    />
  )
}

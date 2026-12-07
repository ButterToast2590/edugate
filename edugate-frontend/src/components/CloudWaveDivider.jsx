export default function CloudWaveDivider({ fillColor, className = '' }) {
  const scallopCircles = Array.from({ length: 18 }, (_, index) => {
    const scallopCenterX = 40 + index * 80
    return <circle key={scallopCenterX} cx={scallopCenterX} cy="42" r="40" />
  })

  return (
    <svg
      aria-hidden="true"
      className={className}
      fill={fillColor}
      focusable="false"
      preserveAspectRatio="none"
      viewBox="0 0 1440 112"
    >
      <rect height="70" width="1440" y="42" />
      {scallopCircles}
    </svg>
  )
}

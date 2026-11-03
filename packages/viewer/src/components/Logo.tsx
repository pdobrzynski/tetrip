/** The Tetrip mark: the blue and orange arrows of moblight-docs/site/public/logo.svg. */
export function Logo({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size * (272 / 312)}
      viewBox="-156 -136 312 272"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <polygon points="-147.6,48 -32.4,-48 39.6,-48 -75.6,48 20.4,128 -51.6,128" fill="#2596be" />
      <polygon points="147.6,-48 32.4,48 -39.6,48 75.6,-48 -20.4,-128 51.6,-128" fill="#e0774f" />
    </svg>
  )
}

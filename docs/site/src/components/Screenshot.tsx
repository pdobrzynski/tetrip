interface Props {
  src: string
  alt: string
}

const THEMED_RE = /^(\/screenshots\/.+)\.(webp|png|jpe?g)$/

/**
 * A screenshot. The alt text is kept for screen readers but not shown as a caption.
 * Images under /screenshots/ come in a light and a dark variant, `name-light.webp` and `name-dark.webp`; the page shows the one for its theme.
 * They are taken at 1440×900 with 2× pixels; the size keeps the page from jumping as they load.
 */
export default function Screenshot({ src, alt }: Props) {
  const m = src.match(THEMED_RE)
  const variants = m
    ? [
        { cls: 'shot-light', src: `${m[1]}-light.${m[2]}` },
        { cls: 'shot-dark', src: `${m[1]}-dark.${m[2]}` },
      ]
    : [{ cls: '', src }]

  return (
    <span className="block my-10">
      <span
        className="block rounded-xl overflow-hidden"
        style={{ border: '1px solid var(--border)', boxShadow: '0 4px 18px rgba(0, 0, 0, 0.08)' }}
      >
        {variants.map((v) => (
          <img
            key={v.src}
            src={v.src}
            alt={alt}
            loading="lazy"
            width={m ? 2880 : undefined}
            height={m ? 1800 : undefined}
            className={`${v.cls} block w-full h-auto`}
          />
        ))}
      </span>
    </span>
  )
}

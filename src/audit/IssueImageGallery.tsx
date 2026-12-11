import { useState } from 'react'
import { imageAlt, useImageUrl } from './issueImages'
import type { Issue, IssueImage } from './types'
import Dialog from './ui/Dialog'
import { button } from './ui/styles'

function ThumbButton({ image, index, onOpen }: { image: IssueImage; index: number; onOpen: () => void }) {
  const url = useImageUrl(image.path)
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex h-20 w-28 cursor-pointer items-center justify-center overflow-hidden rounded border border-slate bg-cream hover:border-forest"
    >
      <span className="sr-only">View larger: </span>
      {url ? (
        <img src={url} alt={imageAlt(image, index)} className="max-h-full max-w-full object-contain" />
      ) : (
        <span className="text-sm text-slate">Screenshot {index + 1}</span>
      )}
    </button>
  )
}

function Viewer({
  images,
  label,
  missingAlt,
  index,
  onIndex,
  onClose,
}: {
  images: IssueImage[]
  label: string
  missingAlt: string
  index: number
  onIndex: (i: number) => void
  onClose: () => void
}) {
  const image = images[index]
  const url = useImageUrl(image.path)
  const [fit, setFit] = useState(true)
  const count = images.length
  return (
    <Dialog
      size="lg"
      title={`${label} screenshot ${index + 1} of ${count}`}
      description={`${image.name} · ${image.width}×${image.height}px`}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className={button('secondary', 'mr-auto')}
            aria-pressed={!fit}
            onClick={() => setFit((f) => !f)}
          >
            Actual size
          </button>
          {count > 1 && (
            <>
              <button
                type="button"
                className={button('secondary')}
                disabled={index === 0}
                onClick={() => onIndex(index - 1)}
              >
                Previous<span className="sr-only"> screenshot</span>
              </button>
              <button
                type="button"
                className={button('secondary')}
                disabled={index === count - 1}
                onClick={() => onIndex(index + 1)}
              >
                Next<span className="sr-only"> screenshot</span>
              </button>
            </>
          )}
          <button type="button" className={button('primary')} onClick={onClose} data-autofocus>
            Close
          </button>
        </>
      }
    >
      <div
        tabIndex={0}
        role="region"
        aria-label={`Screenshot ${index + 1}, scrollable`}
        className="max-h-[60vh] overflow-auto rounded border border-divider bg-surface"
      >
        {url && (
          <img
            src={url}
            alt={imageAlt(image, index)}
            className={fit ? 'mx-auto block h-auto max-w-full' : 'block max-w-none'}
          />
        )}
      </div>
      <p className="m-0 mt-3 text-base">
        <span className="font-semibold">Alt text:</span>{' '}
        {image.alt.trim() || <em className="text-slate">{missingAlt}</em>}
      </p>
    </Dialog>
  )
}

function LargeImage({ image, index, onOpen }: { image: IssueImage; index: number; onOpen: () => void }) {
  const url = useImageUrl(image.path)
  return (
    <figure className="m-0">
      <button
        type="button"
        onClick={onOpen}
        className="block w-full cursor-zoom-in overflow-hidden rounded-lg border border-slate bg-cream hover:border-forest"
      >
        <span className="sr-only">Enlarge screenshot {index + 1}: </span>
        {url ? (
          <img
            src={url}
            alt={imageAlt(image, index)}
            width={image.width || undefined}
            height={image.height || undefined}
            className="mx-auto block h-auto max-h-[70vh] w-auto max-w-full object-contain"
          />
        ) : (
          <span className="block p-10 text-center text-base text-slate">Loading screenshot {index + 1}…</span>
        )}
      </button>
      <figcaption aria-hidden="true" className="mt-2 text-[0.9375rem] text-slate">
        Screenshot {index + 1}: {image.alt.trim() || <em>No description yet.</em>}
      </figcaption>
    </figure>
  )
}

type GalleryProps = {
  images: IssueImage[]
  /** Names the owner in list labels and the viewer title, e.g. "Issue #3" or "Site header". */
  label: string
  /** Shown in the viewer when a screenshot has no alt text. */
  missingAlt: string
  large?: boolean
  /** Grid columns for large images. */
  className?: string
}

/** Screenshots as small thumbnails (lists) or large images (`large`), each opening the full-size viewer. */
export function ImageGallery({ images, label, missingAlt, large = false, className }: GalleryProps) {
  const [open, setOpen] = useState<number | null>(null)
  if (!images.length) return null
  return (
    <>
      {large ? (
        <ul
          aria-label={`Screenshots for ${label}`}
          className={`m-0 grid list-none gap-6 p-0 ${className ?? ''}`}
        >
          {images.map((img, i) => (
            <li key={img.id}>
              <LargeImage image={img} index={i} onOpen={() => setOpen(i)} />
            </li>
          ))}
        </ul>
      ) : (
        <ul aria-label={`Screenshots for ${label}`} className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0">
          {images.map((img, i) => (
            <li key={img.id}>
              <ThumbButton image={img} index={i} onOpen={() => setOpen(i)} />
            </li>
          ))}
        </ul>
      )}
      {open !== null && images[open] && (
        <Viewer
          images={images}
          label={label}
          missingAlt={missingAlt}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}

/** Screenshots for an issue: small thumbnails in lists, or large images (`large`) in the issue view. */
export default function IssueImageGallery({ issue, large = false }: { issue: Issue; large?: boolean }) {
  return (
    <ImageGallery
      images={issue.images}
      label={`Issue #${issue.number}`}
      missingAlt="None yet. Edit the issue to describe this screenshot."
      large={large}
    />
  )
}

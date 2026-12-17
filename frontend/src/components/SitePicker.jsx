import { useEffect, useRef, useState } from 'react'
import { ChevronDown, MapPin } from 'lucide-react'
import { getSiteId, getSiteName } from '../utils/data'

export default function SitePicker({ sites, siteId, placeholder, label, onChange }) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const optionRefs = useRef([])
  const selectedIndex = sites.findIndex((site) => String(getSiteId(site)) === siteId)
  const selectedSite = selectedIndex >= 0 ? sites[selectedIndex] : null

  function openMenu() {
    if (!sites.length) return
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0)
    setOpen(true)
  }

  function selectSite(site) {
    onChange(String(getSiteId(site)))
    setOpen(false)
    triggerRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return undefined
    const handlePointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [open])

  useEffect(() => {
    if (open) optionRefs.current[activeIndex]?.focus()
  }, [open, activeIndex])

  return (
    <div className={`site-select-wrap${open ? ' site-select-open' : ''}`} ref={rootRef}>
      <MapPin size={16} aria-hidden="true" />
      <button
        ref={triggerRef}
        type="button"
        className="site-select-trigger"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls="site-options"
        disabled={!sites.length}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            openMenu()
          }
        }}
      >
        <span className="site-select-value">{selectedSite ? getSiteName(selectedSite) : placeholder}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div
          id="site-options"
          className="site-options"
          role="listbox"
          aria-label={label}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              setOpen(false)
              triggerRef.current?.focus()
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const direction = event.key === 'ArrowDown' ? 1 : -1
              const nextIndex = (activeIndex + direction + sites.length) % sites.length
              setActiveIndex(nextIndex)
              optionRefs.current[nextIndex]?.focus()
            } else if (event.key === 'Home' || event.key === 'End') {
              event.preventDefault()
              const nextIndex = event.key === 'Home' ? 0 : sites.length - 1
              setActiveIndex(nextIndex)
              optionRefs.current[nextIndex]?.focus()
            }
          }}
        >
          {sites.map((site, index) => {
            const selected = String(getSiteId(site)) === siteId
            return (
              <button
                key={String(getSiteId(site) || index)}
                ref={(element) => { optionRefs.current[index] = element }}
                type="button"
                role="option"
                aria-selected={selected}
                tabIndex={index === activeIndex ? 0 : -1}
                className={`site-option${selected ? ' site-option-selected' : ''}`}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => selectSite(site)}
              >
                {getSiteName(site)}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

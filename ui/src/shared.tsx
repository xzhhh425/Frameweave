import { ButtonHTMLAttributes, ReactNode, createContext, useContext, useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { clamp, Media, source } from './core'

export function IconButton({ label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" title={label} aria-label={label} className={'iconBtn ' + className} {...props} />
}

export const FormError = createContext('')

export function Modal({ title, onClose, className = '', icon, children }: {
  title: string; onClose: () => void; className?: string; icon?: ReactNode; children: ReactNode
}) {
  const error = useContext(FormError)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // The on-screen keyboard can shrink the visual viewport but leave dvh unchanged.
    const viewport = window.visualViewport
    function fit() {
      if (!viewport) return
      const keyboard = viewport.height < window.innerHeight - 80
      dialog.style.maxHeight = keyboard ? Math.max(100, viewport.height - 16) + 'px' : ''
      dialog.style.top = keyboard ? viewport.offsetTop + 8 + 'px' : ''
      dialog.style.bottom = keyboard ? 'auto' : ''
    }
    fit()
    viewport?.addEventListener('resize', fit)
    viewport?.addEventListener('scroll', fit)
    return () => {
      viewport?.removeEventListener('resize', fit)
      viewport?.removeEventListener('scroll', fit)
      dialog.close()
    }
  }, [])
  return <dialog ref={ref} aria-label={title} className={'modal ' + className}
    onClick={e => { if (e.target === e.currentTarget) onClose() }}
    onCancel={e => { e.preventDefault(); onClose() }}>
    <div className="modalInner">
      <div className="modalHead">
        {icon}<h2>{title}</h2>
        <IconButton label="关闭" onClick={onClose}><X /></IconButton>
      </div>
      {children}
      {error && <p role="alert" className="formError">{error}</p>}
    </div>
  </dialog>
}

export function Thumb({ pid, media, frame, className = '', children }: {
  pid: string; media: Media; frame: number; className?: string; children?: ReactNode
}) {
  const tile = clamp(Math.round(frame / 15), 0, media.tiles - 1)
  const x = (tile % 10) / 9 * 100
  const y = (Math.floor(tile / 10) % 10) / 9 * 100
  return <span className={'thumb ' + className} style={{
    backgroundImage: 'url(' + source(pid, media.id) + '/sheet-' + Math.floor(tile / 100) + '.jpg)',
    backgroundPosition: x + '% ' + y + '%',
  }}>{children}</span>
}

export function Bar({ value }: { value: number }) {
  return <div className="progress" role="progressbar" aria-valuenow={Math.round(value * 100)}>
    <span style={{ width: value * 100 + '%' }} />
  </div>
}

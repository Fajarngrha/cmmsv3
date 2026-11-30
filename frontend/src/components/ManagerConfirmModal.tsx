import { useState } from 'react'

interface ManagerConfirmModalProps {
  description: string
  submitting: boolean
  error: string
  onCancel: () => void
  onConfirm: (managerName: string, managerPassword: string) => void
}

export function ManagerConfirmModal({
  description,
  submitting,
  error,
  onCancel,
  onConfirm,
}: ManagerConfirmModalProps) {
  const [managerName, setManagerName] = useState('')
  const [managerPassword, setManagerPassword] = useState('')
  const [localError, setLocalError] = useState('')

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!managerName.trim() || !managerPassword) {
      setLocalError('Manager dan password wajib diisi.')
      return
    }
    setLocalError('')
    onConfirm(managerName.trim(), managerPassword)
  }

  const message = localError || error

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manager-confirm-title"
      style={{ zIndex: 80 }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onCancel()
      }}
    >
      <div className="modal-content" style={{ maxWidth: 400 }}>
        <div className="modal-header">
          <h2 id="manager-confirm-title">Validasi Manager</h2>
          <button type="button" className="modal-close" aria-label="Tutup" disabled={submitting} onClick={onCancel}>
            ×
          </button>
        </div>
        <form onSubmit={handleSubmit} style={{ padding: '0 1.25rem 1.25rem' }}>
          <p style={{ margin: '0 0 1rem', color: '#64748b', fontSize: '0.9rem' }}>{description}</p>
          <div className="form-group">
            <label className="label" htmlFor="manager-name">Manager *</label>
            <input
              id="manager-name"
              className="input"
              value={managerName}
              onChange={(e) => setManagerName(e.target.value)}
              placeholder="Nama"
              autoComplete="off"
              autoFocus
              required
            />
          </div>
          <div className="form-group">
            <label className="label" htmlFor="manager-password">Password *</label>
            <input
              id="manager-password"
              className="input"
              type="password"
              value={managerPassword}
              onChange={(e) => setManagerPassword(e.target.value)}
              placeholder="Password"
              autoComplete="off"
              required
            />
          </div>
          {message && (
            <div style={{ padding: '0.5rem', background: '#fee2e2', borderRadius: 6, marginBottom: '1rem', fontSize: '0.9rem', color: '#991b1b' }}>
              {message}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.25rem' }}>
            <button type="button" className="btn btn-secondary" disabled={submitting} onClick={onCancel}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Menyimpan...' : 'OK'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

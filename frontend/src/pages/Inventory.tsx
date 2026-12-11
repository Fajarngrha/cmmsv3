import { useEffect, useMemo, useRef, useState } from 'react'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts'
import { apiUrl } from '../api'
import { AddSparePartModal } from '../components/AddSparePartModal'
import { EditSparePartModal } from '../components/EditSparePartModal'
import { IssueSparePartModal } from '../components/IssueSparePartModal'
import { ReceiveSparePartModal } from '../components/ReceiveSparePartModal'
import { ManagerConfirmModal } from '../components/ManagerConfirmModal'
import { INVENTORY_SECTIONS, canonicalSection } from '../constants/sections'
import { buildCsvContent, csvField, downloadCsv, exportToCsv, parseCsvToObjects, type CsvColumn } from '../utils/exportToCsv'

interface SparePart {
  id: string
  partCode: string
  name: string
  section?: string
  category: string
  stock: number
  minStock: number
  price: number
  unit: string
  location: string
  spec?: string
  forMachine?: string
}

interface ImportPartPayload {
  id?: number
  partCode?: string
  name: string
  spec?: string
  forMachine?: string
  category: string
  section: string
  stock: number
  minStock: number
  price: number
  unit: string
  location?: string
}

interface SparePartMovement {
  id: string
  partId: string
  partCode: string
  partName: string
  section?: string
  spec?: string
  type: 'in' | 'out' | 'edit'
  qty: number
  unit: string
  reason?: string
  pic?: string
  createdAt: string
}

/** Kolom CSV untuk import (harus sama dengan yang dibaca handleImportFile). */
const IMPORT_CSV_COLUMNS: CsvColumn<Record<string, string | number>>[] = [
  { header: 'Id', key: 'id' },
  { header: 'Part Code', key: 'partCode' },
  { header: 'Nama', key: 'name' },
  { header: 'Section', key: 'section' },
  { header: 'Category', key: 'category' },
  { header: 'Stock', key: 'stock' },
  { header: 'Min Stock', key: 'minStock' },
  { header: 'Harga', key: 'price' },
  { header: 'Unit', key: 'unit' },
  { header: 'Location', key: 'location' },
  { header: 'Spesifikasi', key: 'spec' },
  { header: 'Untuk Mesin', key: 'forMachine' },
]

/** Contoh baris untuk template import. */
const IMPORT_TEMPLATE_ROWS: Record<string, string | number>[] = [
  { partCode: 'PRT-001', name: 'Bearing 6205', section: 'Molding', category: 'Bearings', stock: 10, minStock: 2, price: 25000, unit: 'pcs', location: 'Gudang A', spec: 'Deep groove', forMachine: 'NC 12' },
  { partCode: 'PRT-002', name: 'Filter Oli', section: 'Umum', category: 'Filters', stock: 5, minStock: 1, price: 40000, unit: 'pcs', location: 'Gudang B', spec: '', forMachine: '' },
]
const ROWS_PER_PAGE = 50
const HISTORY_ROWS_PER_PAGE = 50

function formatRupiah(value: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 }).format(value || 0)
}

function parseMoney(value: string): number {
  const raw = value.replace(/rp/gi, '').replace(/\s/g, '').trim()
  if (!raw) return 0
  const lastComma = raw.lastIndexOf(',')
  const lastDot = raw.lastIndexOf('.')
  let normalized = raw
  if (lastComma >= 0 && lastDot >= 0) {
    normalized = lastComma > lastDot ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '')
  } else if (lastComma >= 0) {
    const parts = raw.split(',')
    normalized = parts.length === 2 && parts[1].length <= 2 ? raw.replace(',', '.') : raw.replace(/,/g, '')
  } else if ((raw.match(/\./g) || []).length > 1) {
    normalized = raw.replace(/\./g, '')
  }
  const n = Number(normalized.replace(/[^\d.-]/g, ''))
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0
}

function downloadImportTemplate() {
  const content = buildCsvContent(IMPORT_TEMPLATE_ROWS, IMPORT_CSV_COLUMNS)
  downloadCsv(content, 'template-import-spare-parts.csv')
}

export function Inventory() {
  const [parts, setParts] = useState<SparePart[]>([])
  const [search, setSearch] = useState('')
  const [stockStatusFilter, setStockStatusFilter] = useState<'all' | 'ok' | 'low'>('all')
  const [sectionFilter, setSectionFilter] = useState('')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [editPart, setEditPart] = useState<SparePart | null>(null)
  const [issuePart, setIssuePart] = useState<SparePart | null>(null)
  const [receivePart, setReceivePart] = useState<SparePart | null>(null)
  const [history, setHistory] = useState<SparePartMovement[]>([])
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'all' | 'in' | 'out' | 'edit'>('all')
  const [historySectionFilter, setHistorySectionFilter] = useState('')
  const [historySearch, setHistorySearch] = useState('')
  const [historyPage, setHistoryPage] = useState(1)
  const [importMessage, setImportMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [skippedImport, setSkippedImport] = useState<Array<{ partCode: string; name: string; spec: string }>>([])
  const [importing, setImporting] = useState(false)
  const [pendingImport, setPendingImport] = useState<ImportPartPayload[] | null>(null)
  const [pendingDelete, setPendingDelete] = useState<SparePart | null>(null)
  const [pendingClearIds, setPendingClearIds] = useState<number[] | null>(null)
  const [pendingClearLabel, setPendingClearLabel] = useState('')
  const [managerSubmitting, setManagerSubmitting] = useState(false)
  const [managerError, setManagerError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  const load = () => {
    fetch(apiUrl('/api/inventory/spare-parts'))
      .then((r) => r.json())
      .then((data) => {
        setParts(data)
        setLoading(false)
      })
      .catch(() => setLoading(false))
  }

  const loadHistory = () => {
    const q = historyTypeFilter === 'all' ? '' : `?type=${historyTypeFilter}`
    fetch(apiUrl(`/api/inventory/spare-parts/history${q}`))
      .then((r) => r.json())
      .then((data) => setHistory(Array.isArray(data) ? data : []))
      .catch(() => setHistory([]))
  }

  useEffect(() => {
    load()
  }, [])

  useEffect(() => {
    loadHistory()
  }, [historyTypeFilter])

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    setImportMessage(null)
    setSkippedImport([])
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setImportMessage({ type: 'err', text: 'Pilih file CSV (.csv).' })
      return
    }
    setImporting(true)
    const reader = new FileReader()
    reader.onload = () => {
      const text = (reader.result as string) || ''
      try {
        const rows = parseCsvToObjects(text)
        const payload = rows
          .map((r) => {
            const name = csvField(r, 'Nama', 'name', 'Name')
            const category = csvField(r, 'Category', 'category', 'Kategori', 'kategori')
            return {
              id: Number(csvField(r, 'Id', 'ID', 'id')) || undefined,
              partCode: csvField(r, 'Part Code', 'partCode', 'Kode', 'Kode Part') || undefined,
              name,
              spec: csvField(r, 'Spesifikasi', 'spec') || undefined,
              forMachine: csvField(r, 'Untuk Mesin', 'forMachine') || undefined,
              category,
              section: canonicalSection(csvField(r, 'Section', 'section')),
              stock: Number(csvField(r, 'Stock', 'stock', 'Stok')) || 0,
              minStock: Number(csvField(r, 'Min Stock', 'minStock', 'Min Stok')) || 0,
              price: parseMoney(csvField(r, 'Harga', 'price', 'Price', 'Harga Satuan')),
              unit: csvField(r, 'Unit', 'unit') || 'pcs',
              location: csvField(r, 'Location', 'location', 'Lokasi') || undefined,
            }
          })
          .filter((r) => r.name && r.category)
        if (payload.length === 0) {
          setImporting(false)
          const headers = rows[0] ? Object.keys(rows[0]).join(', ') : '(file kosong atau hanya header)'
          setImportMessage({
            type: 'err',
            text: `Tidak ada baris valid (kolom Nama dan Category wajib terisi). Header terdeteksi: ${headers}. Simpan ulang sebagai CSV (bukan Excel .xlsx). Excel Indonesia biasanya memakai titik koma — itu sudah didukung setelah update ini.`,
          })
          return
        }
        setImporting(false)
        setManagerError('')
        setPendingImport(payload)
      } catch {
        setImporting(false)
        setImportMessage({ type: 'err', text: 'Format CSV tidak valid.' })
      }
    }
    reader.readAsText(file, 'UTF-8')
  }

  const closeManagerPrompt = () => {
    if (managerSubmitting) return
    setPendingImport(null)
    setPendingDelete(null)
    setPendingClearIds(null)
    setPendingClearLabel('')
    setManagerError('')
  }

  const confirmImport = (managerName: string, managerPassword: string) => {
    if (!pendingImport) return
    setManagerError('')
    setManagerSubmitting(true)
    setImporting(true)
    fetch(apiUrl('/api/inventory/spare-parts/import'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parts: pendingImport, managerName, managerPassword }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({})) as {
          error?: string
          imported?: number
          updated?: number
          failed?: number
          skippedParts?: Array<{ partCode: string; name: string; spec: string }>
        }
        if (!res.ok) {
          if (data.skippedParts?.length) {
            setSkippedImport(data.skippedParts)
            setImportMessage({ type: 'err', text: data.error || 'Part Code duplikat tidak diimpor.' })
            setPendingImport(null)
            return
          }
          throw new Error(data.error || 'Gagal mengimpor. Periksa koneksi atau format data.')
        }
        return data
      })
      .then((data) => {
        if (!data) return
        load()
        loadHistory()
        setSkippedImport(data.skippedParts ?? [])
        const msg = [
          `${data.updated ?? 0} barang diperbarui, ${data.imported ?? 0} barang baru ditambahkan.`,
          data.failed ? `${data.failed} baris gagal. ${data.error || ''}`.trim() : '',
        ].filter(Boolean).join(' ')
        setImportMessage({ type: data.failed ? 'err' : 'ok', text: msg })
        setPendingImport(null)
      })
      .catch((err: Error) => setManagerError(err.message || 'Gagal mengimpor. Periksa koneksi atau format data.'))
      .finally(() => {
        setImporting(false)
        setManagerSubmitting(false)
      })
  }

  const confirmDelete = (managerName: string, managerPassword: string) => {
    if (!pendingDelete) return
    setManagerError('')
    setManagerSubmitting(true)
    fetch(apiUrl(`/api/inventory/spare-parts/${pendingDelete.id}`), {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ managerName, managerPassword }),
    })
      .then(async (r) => {
        if (!r.ok) {
          const data = await r.json().catch(() => ({}))
          throw new Error(data.error || 'Gagal menghapus spare part.')
        }
      })
      .then(() => {
        setPendingDelete(null)
        load()
        loadHistory()
      })
      .catch((err: Error) => setManagerError(err.message || 'Gagal menghapus spare part.'))
      .finally(() => setManagerSubmitting(false))
  }

  const confirmClearHistory = (managerName: string, managerPassword: string) => {
    if (!pendingClearIds || pendingClearIds.length === 0) return
    setManagerError('')
    setManagerSubmitting(true)
    fetch(apiUrl('/api/inventory/spare-parts/history'), {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: pendingClearIds, managerName, managerPassword }),
    })
      .then(async (r) => {
        if (!r.ok) {
          const data = await r.json().catch(() => ({}))
          throw new Error(data.error || 'Gagal menghapus history.')
        }
      })
      .then(() => {
        setPendingClearIds(null)
        setPendingClearLabel('')
        loadHistory()
        setHistoryPage(1)
      })
      .catch((err: Error) => setManagerError(err.message || 'Gagal menghapus history.'))
      .finally(() => setManagerSubmitting(false))
  }

  const sectionOf = (p: SparePart) => canonicalSection(p.section)
  const matchesSectionFilter = (p: SparePart) => {
    if (!sectionFilter) return true
    return sectionOf(p) === canonicalSection(sectionFilter)
  }

  const partsForSection = parts.filter(matchesSectionFilter)
  const filtered = partsForSection.filter((p) => {
    const matchSearch =
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.partCode.toLowerCase().includes(search.toLowerCase()) ||
      sectionOf(p).toLowerCase().includes(search.toLowerCase()) ||
      (p.spec ?? '').toLowerCase().includes(search.toLowerCase()) ||
      (p.forMachine ?? '').toLowerCase().includes(search.toLowerCase())
    const isLowStock = p.stock < p.minStock
    const matchStatus =
      stockStatusFilter === 'all' ||
      (stockStatusFilter === 'ok' && !isLowStock) ||
      (stockStatusFilter === 'low' && isLowStock)
    return matchSearch && matchStatus
  })
  const totalFiltered = filtered.length
  const totalPages = Math.max(1, Math.ceil(totalFiltered / ROWS_PER_PAGE))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const startIdx = (safePage - 1) * ROWS_PER_PAGE
  const paginated = filtered.slice(startIdx, startIdx + ROWS_PER_PAGE)

  useEffect(() => {
    setPage(1)
  }, [search, stockStatusFilter, sectionFilter])

  const mostIssuedPartsData = useMemo(() => {
    const byPart: Record<string, { partName: string; partCode: string; issuedQty: number; issuedCount: number }> = {}

    history
      .filter((h) => h.type === 'out')
      .filter((h) => !sectionFilter || canonicalSection(h.section) === canonicalSection(sectionFilter))
      .forEach((h) => {
        const key = h.partId || h.partCode || h.partName
        if (!byPart[key]) {
          byPart[key] = { partName: h.partName, partCode: h.partCode, issuedQty: 0, issuedCount: 0 }
        }
        byPart[key].issuedQty += Number(h.qty) || 0
        byPart[key].issuedCount += 1
      })

    return Object.values(byPart)
      .sort((a, b) => b.issuedQty - a.issuedQty)
      .slice(0, 12)
      .map((p) => ({
        part: p.partName.length > 18 ? `${p.partName.slice(0, 18)}…` : p.partName,
        issuedQty: p.issuedQty,
        issuedCount: p.issuedCount,
        partCode: p.partCode,
        fullName: p.partName,
      }))
  }, [history, sectionFilter])

  const lowStockCount = partsForSection.filter((p) => p.stock < p.minStock).length
  const warehouseValue = partsForSection.reduce((sum, p) => sum + (Number(p.price) || 0) * (Number(p.stock) || 0), 0)
  const sectionOptions = [...new Set([...INVENTORY_SECTIONS, ...parts.map(sectionOf).filter(Boolean)])]
  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase()
    return history.filter((h) => {
      const section = canonicalSection(h.section)
      if (historySectionFilter && section !== canonicalSection(historySectionFilter)) return false
      if (!q) return true
      const haystack = [
        h.partName,
        h.partCode,
        section,
        h.spec,
        h.pic,
        h.reason,
        h.type === 'out' ? 'keluar' : h.type === 'edit' ? 'edit' : 'masuk',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [history, historySearch, historySectionFilter])
  const totalHistory = filteredHistory.length
  const historyTotalPages = Math.max(1, Math.ceil(totalHistory / HISTORY_ROWS_PER_PAGE))
  const safeHistoryPage = Math.min(Math.max(1, historyPage), historyTotalPages)
  const historyStartIdx = (safeHistoryPage - 1) * HISTORY_ROWS_PER_PAGE
  const paginatedHistory = filteredHistory.slice(historyStartIdx, historyStartIdx + HISTORY_ROWS_PER_PAGE)

  useEffect(() => {
    setHistoryPage(1)
  }, [historyTypeFilter, historySearch, historySectionFilter])

  return (
    <div className="page">
      <h1 style={{ margin: '0 0 0.25rem', fontSize: '1.5rem' }}>Spare Parts Inventory</h1>
      {/* <p style={{ margin: '0 0 1.5rem', color: '#64748b', fontSize: '0.9rem' }}>
      Inventory terpusat: setiap section dapat mencari dan memakai spare part sesuai area (plus stok Umum).
      </p> */}

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '1rem', marginBottom: '1.5rem' }}>
        <div className="card" style={{ borderLeft: '4px solid #3b82f6' }}>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Total Sparepart</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{partsForSection.length}</div>
        </div>
        <div className="card" style={{ borderLeft: '4px solid #ef4444' }}>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Minimum Stock</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{lowStockCount}</div>
        </div>
        <div className="card" style={{ borderLeft: '4px solid #16a34a' }}>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Estimasi Dana Gudang</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{formatRupiah(warehouseValue)}</div>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv"
          style={{ display: 'none' }}
          onChange={handleImportFile}
        />
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            const columns: CsvColumn<SparePart>[] = [
              { header: 'Id', key: 'id' },
              { header: 'Part Code', key: 'partCode' },
              { header: 'Nama', key: 'name' },
              { header: 'Section', getValue: (p) => canonicalSection(p.section) },
              { header: 'Spesifikasi', getValue: (p) => p.spec ?? '' },
              { header: 'Untuk Mesin', getValue: (p) => p.forMachine ?? '' },
              { header: 'Category', key: 'category' },
              { header: 'Stock', key: 'stock' },
              { header: 'Min Stock', key: 'minStock' },
              { header: 'Harga', key: 'price' },
              { header: 'Unit', key: 'unit' },
              { header: 'Location', key: 'location' },
            ]
            exportToCsv(parts, columns, `inventory-spare-parts-${new Date().toISOString().slice(0, 10)}.csv`)
          }}
        >
          Export to CSV
        </button>
        <button type="button" className="btn btn-secondary" onClick={downloadImportTemplate}>
          Download template
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={importing}
          onClick={() => fileInputRef.current?.click()}
        >
          {importing ? 'Mengimpor...' : 'Import data'}
        </button>
        <button type="button" className="btn btn-primary" onClick={() => setAddModalOpen(true)}>
          + Tambah Spare Part
        </button>
      </div>
      {importMessage && (
        <p
          style={{
            margin: '-0.5rem 0 1rem',
            padding: '0.5rem 0.75rem',
            borderRadius: 6,
            fontSize: '0.9rem',
            background: importMessage.type === 'ok' ? '#dcfce7' : '#fee2e2',
            color: importMessage.type === 'ok' ? '#166534' : '#991b1b',
          }}
        >
          {importMessage.text}
        </p>
      )}
      {skippedImport.length > 0 && (
        <div style={{ margin: '-0.25rem 0 1rem', padding: '0.75rem', borderRadius: 6, background: '#fef9c3', color: '#854d0e', fontSize: '0.85rem' }}>
          <strong>Part Code yang bentrok ({skippedImport.length})</strong>
          <p style={{ margin: '0.35rem 0 0.5rem' }}>Ubah Part Code tiap barang agar tidak sama. Lokasi rak boleh tetap di kolom Location.</p>
          <div style={{ maxHeight: 180, overflow: 'auto', background: '#fff', borderRadius: 6 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left' }}>
                  <th style={{ padding: '0.4rem 0.6rem' }}>Part Code</th>
                  <th style={{ padding: '0.4rem 0.6rem' }}>Nama</th>
                  <th style={{ padding: '0.4rem 0.6rem' }}>Spesifikasi</th>
                </tr>
              </thead>
              <tbody>
                {skippedImport.map((row, index) => (
                  <tr key={`${row.partCode}-${index}`} style={{ borderTop: '1px solid #fde68a' }}>
                    <td style={{ padding: '0.4rem 0.6rem' }}>{row.partCode}</td>
                    <td style={{ padding: '0.4rem 0.6rem' }}>{row.name}</td>
                    <td style={{ padding: '0.4rem 0.6rem' }}>{row.spec || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {/* <p style={{ margin: '-0.5rem 0 1rem', fontSize: '0.8rem', color: '#64748b' }}>
        Format import: file <strong>.csv</strong>. Kolom wajib: <strong>Nama</strong>, <strong>Category</strong>. Isi <strong>Section</strong> (contoh Molding, Die Casting, atau Umum). Opsional: Part Code, Stock, Min Stock, Unit, Location, Spesifikasi, Untuk Mesin.
      </p> */}

      <div className="card" style={{ marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '1rem' }}>
          <h3 style={{ margin: 0, fontSize: '1rem' }}>
            Grafik Keluar Barang{sectionFilter ? ` — ${sectionFilter}` : ''}
          </h3>
          <select
            className="select"
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            style={{ width: 'auto', minWidth: 180 }}
            aria-label="Filter section grafik"
          >
            <option value="">Semua Section</option>
            {sectionOptions.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        {mostIssuedPartsData.length === 0 ? (
          <p style={{ margin: 0, color: '#64748b', fontSize: '0.9rem' }}>Belum ada barang keluar untuk section ini.</p>
        ) : (
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={mostIssuedPartsData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="part" tick={{ fontSize: 12 }} interval={0} angle={-10} textAnchor="end" height={60} />
            <YAxis tick={{ fontSize: 12 }} />
            <Tooltip
              formatter={(value: number, name: string) => {
                if (name === 'issuedQty') return [value, 'Qty Keluar']
                if (name === 'issuedCount') return [value, 'Frekuensi']
                return [value, name]
              }}
              labelFormatter={(_, payload) => {
                const p = payload?.[0]?.payload
                return p?.fullName ? `${p.fullName} (${p.partCode})` : ''
              }}
            />
            <Legend />
            <Bar dataKey="issuedQty" name="Qty Keluar" fill="#3b82f6" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
        )}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
        <input
          type="search"
          className="input"
          placeholder="Cari nama, part code, section, spesifikasi..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ maxWidth: 280 }}
        />
        <select
          className="select"
          value={sectionFilter}
          onChange={(e) => setSectionFilter(e.target.value)}
          style={{ width: 'auto', minWidth: 180 }}
        >
          <option value="">Semua Section</option>
          {sectionOptions.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select
          className="select"
          value={stockStatusFilter}
          onChange={(e) => setStockStatusFilter(e.target.value as 'all' | 'ok' | 'low')}
          style={{ width: 'auto', minWidth: 160 }}
        >
          <option value="all">Semua Status</option>
          <option value="ok">OK</option>
          <option value="low">Low Stock</option>
        </select>
      </div>

      <div className="card" style={{ overflow: 'auto' }}>
        {loading ? (
          <p style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>Loading...</p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #e2e8f0', textAlign: 'left' }}>
                <th style={{ padding: '0.75rem' }}>Part Code</th>
                <th style={{ padding: '0.75rem' }}>Nama</th>
                <th style={{ padding: '0.75rem' }}>Section</th>
                <th style={{ padding: '0.75rem' }}>Spesifikasi</th>
                <th style={{ padding: '0.75rem' }}>Untuk Mesin</th>
                <th style={{ padding: '0.75rem' }}>Category</th>
                <th style={{ padding: '0.75rem' }}>Stock</th>
                <th style={{ padding: '0.75rem' }}>Min Stock</th>
                <th style={{ padding: '0.75rem' }}>Unit</th>
                <th style={{ padding: '0.75rem' }}>Harga</th>
                <th style={{ padding: '0.75rem' }}>Total Harga</th>
                <th style={{ padding: '0.75rem' }}>Lokasi</th>
                <th style={{ padding: '0.75rem' }}>Status</th>
                <th style={{ padding: '0.75rem', minWidth: 148 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginated.map((p) => {
                const isLow = p.stock < p.minStock
                return (
                  <tr key={p.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '0.75rem' }}>
                      <span style={{ color: '#3b82f6', fontWeight: 500 }}>{p.partCode}</span>
                    </td>
                    <td style={{ padding: '0.75rem' }}>{p.name}</td>
                    <td style={{ padding: '0.75rem' }}>{sectionOf(p)}</td>
                    <td style={{ padding: '0.75rem' }}>{p.spec || '—'}</td>
                    <td style={{ padding: '0.75rem' }}>{p.forMachine || '—'}</td>
                    <td style={{ padding: '0.75rem' }}>{p.category}</td>
                    <td style={{ padding: '0.75rem', fontWeight: 500 }}>{p.stock}</td>
                    <td style={{ padding: '0.75rem' }}>{p.minStock}</td>
                    <td style={{ padding: '0.75rem' }}>{p.unit}</td>
                    <td style={{ padding: '0.75rem', whiteSpace: 'nowrap' }}>{formatRupiah(Number(p.price) || 0)}</td>
                    <td style={{ padding: '0.75rem', fontWeight: 600, whiteSpace: 'nowrap' }}>{formatRupiah((Number(p.price) || 0) * (Number(p.stock) || 0))}</td>
                    <td style={{ padding: '0.75rem' }}>{p.location}</td>
                    <td style={{ padding: '0.75rem' }}>
                      {isLow ? (
                        <span className="badge badge-open">Low Stock</span>
                      ) : (
                        <span className="badge badge-completed">OK</span>
                      )}
                    </td>
                    <td style={{ padding: '0.75rem' }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          title="Edit"
                          aria-label="Edit"
                          onClick={() => setEditPart(p)}
                          style={{ width: 32, height: 32, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #bfdbfe', background: '#eff6ff', color: '#1d4ed8', borderRadius: 6, cursor: 'pointer' }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                        </button>
                        <button
                          type="button"
                          title="Masuk"
                          aria-label="Masuk"
                          onClick={() => setReceivePart(p)}
                          style={{ width: 32, height: 32, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #bbf7d0', background: '#f0fdf4', color: '#15803d', borderRadius: 6, cursor: 'pointer' }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>
                        </button>
                        <button
                          type="button"
                          title={p.stock <= 0 ? 'Stok habis' : 'Keluar'}
                          aria-label="Keluar"
                          onClick={() => setIssuePart(p)}
                          disabled={p.stock <= 0}
                          style={{ width: 32, height: 32, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #fde68a', background: p.stock <= 0 ? '#f8fafc' : '#fffbeb', color: p.stock <= 0 ? '#94a3b8' : '#b45309', borderRadius: 6, cursor: p.stock <= 0 ? 'not-allowed' : 'pointer' }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/></svg>
                        </button>
                        <button
                          type="button"
                          title="Delete"
                          aria-label="Delete"
                          onClick={() => {
                            setManagerError('')
                            setPendingDelete(p)
                          }}
                          style={{ width: 32, height: 32, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #fecaca', background: '#fef2f2', color: '#b91c1c', borderRadius: 6, cursor: 'pointer' }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {!loading && (
          <div style={{ padding: '0.75rem 1rem', borderTop: '1px solid #f1f5f9', fontSize: '0.85rem', color: '#64748b', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
            <span>
              {totalFiltered > 0
                ? `Menampilkan ${startIdx + 1}-${startIdx + paginated.length} dari ${totalFiltered} spare parts`
                : 'Tidak ada spare part yang sesuai filter.'}
            </span>
            {totalPages > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem' }}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={safePage <= 1}
                >
                  Sebelumnya
                </button>
                <span style={{ whiteSpace: 'nowrap' }}>Halaman {safePage} dari {totalPages}</span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem' }}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safePage >= totalPages}
                >
                  Berikutnya
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: '1.5rem', overflow: 'auto' }}>
        <h3 style={{ margin: '0 0 1rem', fontSize: '1rem' }}>History Spare Part</h3>
        {/* <p style={{ margin: '0 0 1rem', fontSize: '0.85rem', color: '#64748b' }}>
          Rekapan transaksi untuk keperluan audit
        </p> */}
        <div style={{ marginBottom: '1rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            className="select"
            value={historyTypeFilter}
            onChange={(e) => setHistoryTypeFilter(e.target.value as 'all' | 'in' | 'out' | 'edit')}
            style={{ width: 'auto', minWidth: 160 }}
          >
            <option value="all">Semua</option>
            <option value="in">Masuk</option>
            <option value="out">Keluar</option>
            <option value="edit">Edit</option>
          </select>
          <select
            className="select"
            value={historySectionFilter}
            onChange={(e) => setHistorySectionFilter(e.target.value)}
            style={{ width: 'auto', minWidth: 180 }}
          >
            <option value="">Semua Section</option>
            {sectionOptions.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <input
            type="search"
            className="input"
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            placeholder="Cari barang di history (nama, spesifikasi, PIC)..."
            style={{ maxWidth: 320 }}
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              const columns: CsvColumn<SparePartMovement>[] = [
                { header: 'Tanggal', getValue: (h) => new Date(h.createdAt).toLocaleString('id-ID') },
                { header: 'Spesifikasi', getValue: (h) => h.spec || '—' },
                { header: 'Nama', key: 'partName' },
                { header: 'Section', getValue: (h) => h.section || 'Umum' },
                { header: 'Tipe', getValue: (h) => (h.type === 'in' ? 'Masuk' : h.type === 'edit' ? 'Edit' : 'Keluar') },
                { header: 'Qty', key: 'qty' },
                { header: 'Unit', key: 'unit' },
                { header: 'PIC', getValue: (h) => h.pic || '—' },
                { header: 'Keterangan', getValue: (h) => h.reason || '—' },
              ]
              exportToCsv(history, columns, `history-spare-parts-${new Date().toISOString().slice(0, 10)}.csv`)
            }}
          >
            Export to CSV
          </button>
          <button
            type="button"
            className="btn"
            style={{ background: '#fee2e2', color: '#991b1b', border: '1px solid #fecaca' }}
            onClick={() => {
              if (filteredHistory.length === 0) {
                window.alert('Tidak ada riwayat yang sesuai filter atau pencarian.')
                return
              }
              const filters = [
                historyTypeFilter === 'all' ? 'semua tipe' : historyTypeFilter === 'in' ? 'Masuk' : historyTypeFilter === 'edit' ? 'Edit' : 'Keluar',
                historySectionFilter || 'semua section',
                historySearch.trim() ? `pencarian "${historySearch.trim()}"` : '',
              ].filter(Boolean)
              setManagerError('')
              setPendingClearLabel(filters.join(', '))
              setPendingClearIds(filteredHistory.map((h) => Number(h.id)))
            }}
          >
            Clear History
          </button>
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
          <thead>
            <tr style={{ borderBottom: '2px solid #e2e8f0', textAlign: 'left' }}>
              <th style={{ padding: '0.75rem' }}>Tanggal</th>
              <th style={{ padding: '0.75rem' }}>Spesifikasi</th>
              <th style={{ padding: '0.75rem' }}>Nama</th>
              <th style={{ padding: '0.75rem' }}>Section</th>
              <th style={{ padding: '0.75rem' }}>Tipe</th>
              <th style={{ padding: '0.75rem' }}>Qty</th>
              <th style={{ padding: '0.75rem' }}>Unit</th>
              <th style={{ padding: '0.75rem' }}>PIC</th>
              <th style={{ padding: '0.75rem' }}>Keterangan</th>
            </tr>
          </thead>
          <tbody>
            {filteredHistory.length === 0 ? (
              <tr>
                <td colSpan={9} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748b' }}>
                  {history.length === 0
                    ? 'Belum ada riwayat transaksi spare part.'
                    : 'Tidak ada riwayat untuk filter section ini.'}
                </td>
              </tr>
            ) : (
              paginatedHistory.map((h) => (
                <tr key={h.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '0.75rem' }}>
                    {new Date(h.createdAt).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}
                  </td>
                  <td style={{ padding: '0.75rem' }}>{h.spec || '—'}</td>
                  <td style={{ padding: '0.75rem' }}>{h.partName}</td>
                  <td style={{ padding: '0.75rem' }}>{h.section || 'Umum'}</td>
                  <td style={{ padding: '0.75rem' }}>
                    <span
                      className="badge"
                      style={{
                        background: h.type === 'in' ? '#dcfce7' : h.type === 'edit' ? '#dbeafe' : '#fee2e2',
                        color: h.type === 'in' ? '#166534' : h.type === 'edit' ? '#1e40af' : '#991b1b',
                      }}
                    >
                      {h.type === 'in' ? 'Masuk' : h.type === 'edit' ? 'Edit' : 'Keluar'}
                    </span>
                  </td>
                  <td style={{ padding: '0.75rem' }}>{h.qty}</td>
                  <td style={{ padding: '0.75rem' }}>{h.unit}</td>
                  <td style={{ padding: '0.75rem' }}>{h.pic || '—'}</td>
                  <td style={{ padding: '0.75rem' }}>{h.reason || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        {!loading && totalHistory > 0 && (
          <div style={{ paddingTop: '0.75rem', fontSize: '0.85rem', color: '#64748b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            <span>
              Menampilkan {historyStartIdx + 1}-{historyStartIdx + paginatedHistory.length} dari {totalHistory} riwayat
            </span>
            {historyTotalPages > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem' }}
                  onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                  disabled={safeHistoryPage <= 1}
                >
                  Sebelumnya
                </button>
                <span style={{ whiteSpace: 'nowrap' }}>Halaman {safeHistoryPage} dari {historyTotalPages}</span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem' }}
                  onClick={() => setHistoryPage((p) => Math.min(historyTotalPages, p + 1))}
                  disabled={safeHistoryPage >= historyTotalPages}
                >
                  Berikutnya
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {addModalOpen && (
        <AddSparePartModal
          onClose={() => setAddModalOpen(false)}
          onSuccess={() => {
            setAddModalOpen(false)
            load()
            loadHistory()
          }}
        />
      )}
      {editPart && (
        <EditSparePartModal
          part={editPart}
          onClose={() => setEditPart(null)}
          onSuccess={() => {
            setEditPart(null)
            load()
          }}
        />
      )}
      {issuePart && (
        <IssueSparePartModal
          part={issuePart}
          onClose={() => setIssuePart(null)}
          onSuccess={() => {
            setIssuePart(null)
            load()
            loadHistory()
          }}
        />
      )}
      {receivePart && (
        <ReceiveSparePartModal
          part={receivePart}
          onClose={() => setReceivePart(null)}
          onSuccess={() => {
            setReceivePart(null)
            load()
            loadHistory()
          }}
        />
      )}
      {pendingImport && (
        <ManagerConfirmModal
          description={`Import ${pendingImport.length} spare part perlu disetujui manager.`}
          submitting={managerSubmitting}
          error={managerError}
          onCancel={closeManagerPrompt}
          onConfirm={confirmImport}
        />
      )}
      {pendingDelete && (
        <ManagerConfirmModal
          description={`Hapus spare part ${pendingDelete.partCode} (${pendingDelete.name}) perlu disetujui manager.`}
          submitting={managerSubmitting}
          error={managerError}
          onCancel={closeManagerPrompt}
          onConfirm={confirmDelete}
        />
      )}
      {pendingClearIds && (
        <ManagerConfirmModal
          description={`Hapus ${pendingClearIds.length} riwayat yang sesuai filter (${pendingClearLabel}) perlu disetujui manager.`}
          submitting={managerSubmitting}
          error={managerError}
          onCancel={closeManagerPrompt}
          onConfirm={confirmClearHistory}
        />
      )}
    </div>
  )
}

import { Router, type Response } from 'express'
import { verifyManagerApproval, ensureSparePartsPrice } from '../auth.js'
import { canonicalSection } from '../sections.js'
import { query } from '../db/index.js'
import { rowToSparePart, rowToSparePartMovement } from '../db/mappers.js'

async function requireManager(
  body: { managerName?: string; managerPassword?: string },
  res: Response
) {
  const approval = await verifyManagerApproval(body.managerName ?? '', body.managerPassword ?? '')
  if (approval.error || !approval.user) {
    res.status(401).json({ error: approval.error || 'Validasi manager gagal.' })
    return null
  }
  return approval.user
}

function showValue(value: unknown): string {
  if (value == null || String(value).trim() === '') return 'kosong'
  return String(value).trim()
}

function describeSparePartChanges(
  before: Record<string, unknown>,
  after: Record<string, unknown>
): string[] {
  const fields: Array<[string, string]> = [
    ['Nama', 'name'],
    ['Section', 'section'],
    ['Spesifikasi', 'spec'],
    ['Untuk Mesin', 'for_machine'],
    ['Category', 'category'],
    ['Part Code', 'part_code'],
    ['Stock', 'stock'],
    ['Min Stock', 'min_stock'],
    ['Harga', 'price'],
    ['Unit', 'unit'],
    ['Lokasi', 'location'],
  ]
  return fields.flatMap(([label, key]) => {
    const oldValue = showValue(before[key])
    const newValue = showValue(after[key])
    return oldValue === newValue ? [] : [`${label} ${oldValue} → ${newValue}`]
  })
}

function parsePrice(value: unknown): number | null {
  if (value == null || value === '') return 0
  const n = typeof value === 'number' ? value : Number(String(value).replace(/\s/g, '').replace(',', '.'))
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100) / 100
}

function toInt(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/\s/g, '').replace(',', '.'))
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.min(2147483647, Math.round(n))
}

function dbErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Terjadi kesalahan database.'
  if (/column "price"/i.test(message)) return 'Kolom harga belum ada di database. Restart backend setelah update kode.'
  if (/value too long/i.test(message)) return 'Ada isian yang terlalu panjang (Part Code, Nama, Unit, atau Section).'
  if (/invalid input syntax for type integer/i.test(message)) return 'Stock atau Min Stock harus bilangan bulat.'
  if (/duplicate key/i.test(message)) return 'Part Code duplikat.'
  return message
}

function formatMovementReason(label: string, reason?: string): string {
  const note = reason?.trim()
  return note ? `${label}. Keterangan: ${note}` : label
}

export const inventoryRouter = Router()

inventoryRouter.get('/inventory/spare-parts', async (_, res) => {
  try {
    const result = await query('SELECT * FROM spare_parts ORDER BY id')
    res.json(result.rows.map((r) => rowToSparePart(r)))
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: 'Gagal mengambil data spare parts' })
  }
})

inventoryRouter.post('/inventory/spare-parts', async (req, res) => {
  try {
    const body = req.body as {
      partCode?: string
      name?: string
      section?: string
      category?: string
      stock?: number
      minStock?: number
      price?: number
      unit?: string
      location?: string
      spec?: string
      forMachine?: string
      pic?: string
    }
    if (!body.name?.trim()) return res.status(400).json({ error: 'Nama spare part wajib diisi.' })
    if (!body.category?.trim()) return res.status(400).json({ error: 'Kategori wajib diisi.' })
    const section = canonicalSection(body.section)
    const countResult = await query('SELECT COUNT(*)::int AS c FROM spare_parts')
    const nextNum = (countResult.rows[0]?.c ?? 0) + 1
    const partCode = body.partCode?.trim() || `PRT-${String(nextNum).padStart(3, '0')}`
    const stock = typeof body.stock === 'number' ? body.stock : Number(body.stock) || 0
    const minStock = typeof body.minStock === 'number' ? body.minStock : Number(body.minStock) || 0
    const price = parsePrice(body.price)
    if (price == null) return res.status(400).json({ error: 'Harga harus angka >= 0.' })
    const result = await query(
      `INSERT INTO spare_parts (part_code, name, section, category, stock, min_stock, price, unit, location, spec, for_machine)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [
        partCode,
        body.name.trim(),
        section,
        body.category.trim(),
        stock >= 0 ? stock : 0,
        minStock >= 0 ? minStock : 0,
        price,
        body.unit?.trim() || 'pcs',
        body.location?.trim() || '',
        body.spec?.trim() || null,
        body.forMachine?.trim() || null,
      ]
    )
    const newPart = rowToSparePart(result.rows[0])
    if (newPart.stock > 0) {
      await query(
        `INSERT INTO spare_part_history (part_id, part_code, part_name, section, type, qty, unit, reason, pic)
         VALUES ($1, $2, $3, $4, 'in', $5, $6, 'Stok awal', $7)`,
        [result.rows[0].id, newPart.partCode, newPart.name, newPart.section || 'Umum', newPart.stock, newPart.unit, body.pic?.trim() || null]
      )
    }
    res.status(201).json(newPart)
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: 'Gagal menambah spare part' })
  }
})

inventoryRouter.post('/inventory/spare-parts/import', async (req, res) => {
  try {
    const body = req.body as {
      managerName?: string
      managerPassword?: string
      parts: Array<{
        id?: number
        partCode?: string
        name?: string
        section?: string
        category?: string
        stock?: number
        minStock?: number
        price?: number
        unit?: string
        location?: string
        spec?: string
        forMachine?: string
      }>
    }
    const manager = await requireManager(body, res)
    if (!manager) return
    const approvedBy = manager.displayName || manager.username
    await ensureSparePartsPrice()
    const list = Array.isArray(body?.parts) ? body.parts : []
    if (list.length === 0) return res.status(400).json({ error: 'Data spare parts kosong. Kirim array parts.' })
    const created: ReturnType<typeof rowToSparePart>[] = []
    let updated = 0
    let failed = 0
    let firstError = ''
    let countResult = await query('SELECT COUNT(*)::int AS c FROM spare_parts')
    let nextNum = countResult.rows[0]?.c ?? 0

    const applyUpdate = async (before: Record<string, unknown>, values: unknown[]) => {
      const result = await query(
        `UPDATE spare_parts
         SET part_code = $1, name = $2, section = $3, category = $4, stock = $5, min_stock = $6,
             price = $7, unit = $8, location = $9, spec = $10, for_machine = $11
         WHERE id = $12
         RETURNING *`,
        values
      )
      const after = result.rows[0]
      if (!after) return false
      const changes = describeSparePartChanges(before, after)
      if (changes.length > 0) {
        const oldStock = Number(before.stock)
        const newStock = Number(after.stock)
        await query(
          `INSERT INTO spare_part_history (part_id, part_code, part_name, section, type, qty, unit, reason, pic, validated_by)
           VALUES ($1, $2, $3, $4, 'edit', $5, $6, $7, $8, $9)`,
          [
            after.id,
            after.part_code,
            after.name,
            String(after.section || 'Umum'),
            Math.abs(newStock - oldStock),
            after.unit,
            `Import oleh ${approvedBy}: ${changes.join('; ')}`,
            approvedBy,
            approvedBy,
          ]
        )
        updated += 1
      }
      return true
    }

    for (const row of list) {
      if (!row.name?.trim() || !row.category?.trim()) continue
      nextNum += 1
      const partCode = row.partCode?.trim() || `PRT-${String(nextNum).padStart(3, '0')}`
      try {
        const stock = toInt(row.stock)
        const minStock = toInt(row.minStock)
        const price = parsePrice(row.price)
        if (price == null) {
          failed += 1
          if (!firstError) firstError = `Harga tidak valid pada ${partCode}.`
          continue
        }
        const section = canonicalSection(row.section)
        const spec = row.spec?.trim() || null
        const values = [
          partCode,
          row.name.trim(),
          section,
          row.category.trim(),
          stock,
          minStock,
          price,
          row.unit?.trim() || 'pcs',
          row.location?.trim() || '',
          spec,
          row.forMachine?.trim() || null,
        ]
        const rowId = Number(row.id)
        let existing = Number.isInteger(rowId) && rowId > 0
          ? await query('SELECT * FROM spare_parts WHERE id = $1', [rowId])
          : { rows: [] as Record<string, unknown>[] }
        if (existing.rows.length === 0) {
          existing = await query(
            `SELECT * FROM spare_parts
             WHERE LOWER(part_code) = LOWER($1)
               AND LOWER(name) = LOWER($2)
               AND LOWER(COALESCE(spec, '')) = LOWER($3)
               AND section = $4`,
            [partCode, row.name.trim(), spec ?? '', section]
          )
        }
        if (existing.rows.length > 0) {
          for (const before of existing.rows) {
            await applyUpdate(before, [...values, before.id])
          }
          continue
        }
        const result = await query(
          `INSERT INTO spare_parts (part_code, name, section, category, stock, min_stock, price, unit, location, spec, for_machine)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
          values
        )
        const newPart = rowToSparePart(result.rows[0])
        if (newPart.stock > 0) {
          await query(
            `INSERT INTO spare_part_history (part_id, part_code, part_name, section, type, qty, unit, reason)
             VALUES ($1, $2, $3, $4, 'in', $5, $6, 'Stok awal (import)')`,
            [result.rows[0].id, newPart.partCode, newPart.name, newPart.section || 'Umum', newPart.stock, newPart.unit]
          )
        }
        created.push(newPart)
      } catch (rowError) {
        failed += 1
        if (!firstError) firstError = `${partCode}: ${dbErrorMessage(rowError)}`
        console.error('Import spare part gagal', partCode, rowError)
      }
    }
    if (created.length === 0 && updated === 0) {
      return res.status(400).json({
        error: firstError || 'Tidak ada baris yang berhasil diimpor atau diperbarui.',
        imported: 0,
        updated: 0,
        failed,
      })
    }
    res.status(201).json({
      imported: created.length,
      updated,
      failed,
      error: failed ? firstError : undefined,
      parts: created,
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: `Gagal mengimpor spare parts. ${dbErrorMessage(e)}` })
  }
})

inventoryRouter.get('/inventory/spare-parts/history', async (req, res) => {
  try {
    const type = req.query.type as string | undefined
    let result
    if (type === 'in' || type === 'out' || type === 'edit') {
      result = await query(
        `
        SELECT h.*, p.spec,
               COALESCE(NULLIF(TRIM(h.section), ''), NULLIF(TRIM(p.section), ''), 'Umum') AS section
        FROM spare_part_history h
        LEFT JOIN spare_parts p
          ON p.id = h.part_id
        WHERE h.type = $1
        ORDER BY h.created_at DESC
        `,
        [type]
      )
    } else {
      result = await query(
        `
        SELECT h.*, p.spec,
               COALESCE(NULLIF(TRIM(h.section), ''), NULLIF(TRIM(p.section), ''), 'Umum') AS section
        FROM spare_part_history h
        LEFT JOIN spare_parts p
          ON p.id = h.part_id
        ORDER BY h.created_at DESC
        `
      )
    }
    res.json(result.rows.map((r) => rowToSparePartMovement(r)))
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: 'Gagal mengambil history spare part' })
  }
})

inventoryRouter.delete('/inventory/spare-parts/history', async (req, res) => {
  try {
    const manager = await requireManager(req.body ?? {}, res)
    if (!manager) return
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : []
    const ids = rawIds.map((id: unknown) => Number(id)).filter((id: number) => Number.isInteger(id) && id > 0)
    if (ids.length === 0) {
      return res.status(400).json({ error: 'Tidak ada riwayat yang sesuai filter untuk dihapus.' })
    }
    const result = await query('DELETE FROM spare_part_history WHERE id = ANY($1::int[])', [ids])
    res.json({ deleted: result.rowCount ?? 0 })
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: 'Gagal menghapus history spare part' })
  }
})

inventoryRouter.patch('/inventory/spare-parts/:id', async (req, res) => {
  try {
    const id = req.params.id
    const body = req.body as {
      name?: string
      section?: string
      spec?: string
      forMachine?: string
      category?: string
      minStock?: number
      price?: number
      stock?: number
      location?: string
      unit?: string
      managerName?: string
      managerPassword?: string
    }

    const manager = await requireManager(body, res)
    if (!manager) return
    const approvedBy = manager.displayName || manager.username

    const updates: string[] = []
    const params: unknown[] = []
    let idx = 1

    if (typeof body.name === 'string') {
      const name = body.name.trim()
      if (!name) return res.status(400).json({ error: 'Nama spare part wajib diisi.' })
      updates.push(`name = $${idx++}`)
      params.push(name)
    }

    if (typeof body.section === 'string') {
      updates.push(`section = $${idx++}`)
      params.push(canonicalSection(body.section))
    }

    if (typeof body.spec === 'string') {
      updates.push(`spec = $${idx++}`)
      params.push(body.spec.trim() || null)
    }

    if (typeof body.forMachine === 'string') {
      updates.push(`for_machine = $${idx++}`)
      params.push(body.forMachine.trim() || null)
    }

    if (typeof body.category === 'string') {
      const category = body.category.trim()
      if (!category) return res.status(400).json({ error: 'Kategori wajib diisi.' })
      updates.push(`category = $${idx++}`)
      params.push(category)
    }

    if (body.minStock !== undefined) {
      const minStock = typeof body.minStock === 'number' ? body.minStock : Number(body.minStock)
      if (!Number.isInteger(minStock) || minStock < 0) {
        return res.status(400).json({ error: 'Min stock harus bilangan bulat >= 0.' })
      }
      updates.push(`min_stock = $${idx++}`)
      params.push(minStock)
    }

    if (body.price !== undefined) {
      const price = parsePrice(body.price)
      if (price == null) return res.status(400).json({ error: 'Harga harus angka >= 0.' })
      updates.push(`price = $${idx++}`)
      params.push(price)
    }

    if (typeof body.location === 'string') {
      updates.push(`location = $${idx++}`)
      params.push(body.location.trim())
    }

    if (typeof body.unit === 'string') {
      const unit = body.unit.trim()
      if (!unit) return res.status(400).json({ error: 'Unit wajib diisi.' })
      if (unit.length > 50) return res.status(400).json({ error: 'Unit maksimal 50 karakter.' })
      updates.push(`unit = $${idx++}`)
      params.push(unit)
    }

    let nextStock: number | null = null
    if (body.stock !== undefined) {
      nextStock = typeof body.stock === 'number' ? body.stock : Number(body.stock)
      if (!Number.isInteger(nextStock) || nextStock < 0) {
        return res.status(400).json({ error: 'Stock harus bilangan bulat >= 0.' })
      }
      updates.push(`stock = $${idx++}`)
      params.push(nextStock)
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'Tidak ada data yang diubah.' })
    }

    const current = await query('SELECT * FROM spare_parts WHERE id = $1', [id])
    if (current.rows.length === 0) return res.status(404).json({ error: 'Spare part tidak ditemukan.' })
    const before = current.rows[0]

    params.push(id)
    const result = await query(
      `UPDATE spare_parts SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
      params
    )
    if (result.rows.length === 0) return res.status(404).json({ error: 'Spare part tidak ditemukan.' })

    const after = result.rows[0]
    const changes = describeSparePartChanges(before, after)
    if (changes.length > 0) {
      const oldStock = Number(before.stock)
      const newStock = Number(after.stock)
      await query(
        `INSERT INTO spare_part_history (part_id, part_code, part_name, section, type, qty, unit, reason, pic, validated_by)
         VALUES ($1, $2, $3, $4, 'edit', $5, $6, $7, $8, $9)`,
        [
          id,
          after.part_code,
          after.name,
          String(after.section || 'Umum'),
          Math.abs(newStock - oldStock),
          after.unit,
          `Edit oleh ${approvedBy}: ${changes.join('; ')}`,
          approvedBy,
          approvedBy,
        ]
      )
    }

    res.json(rowToSparePart(after))
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: 'Gagal mengubah data spare part' })
  }
})

inventoryRouter.delete('/inventory/spare-parts/:id', async (req, res) => {
  try {
    const manager = await requireManager(req.body ?? {}, res)
    if (!manager) return
    const id = req.params.id
    const deleted = await query('DELETE FROM spare_parts WHERE id = $1 RETURNING id', [id])
    if (deleted.rows.length === 0) return res.status(404).json({ error: 'Spare part tidak ditemukan.' })
    res.status(204).send()
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: 'Gagal menghapus spare part' })
  }
})

inventoryRouter.patch('/inventory/spare-parts/:id/issue', async (req, res) => {
  try {
    const id = req.params.id
    const body = req.body as { qty?: number; reason?: string; pic?: string }
    const pic = typeof body.pic === 'string' ? body.pic.trim() : ''
    if (!pic) return res.status(400).json({ error: 'PIC wajib diisi.' })
    const qty = typeof body.qty === 'number' ? body.qty : Number(body.qty)
    if (!Number.isInteger(qty) || qty <= 0) return res.status(400).json({ error: 'Jumlah keluar (qty) harus bilangan bulat positif.' })
    const partResult = await query('SELECT * FROM spare_parts WHERE id = $1', [id])
    if (partResult.rows.length === 0) return res.status(404).json({ error: 'Spare part tidak ditemukan.' })
    const row = partResult.rows[0]
    const stock = Number(row.stock)
    if (stock < qty) return res.status(400).json({ error: `Stock tidak cukup. Tersedia: ${stock} ${row.unit}.` })
    await query('UPDATE spare_parts SET stock = stock - $1 WHERE id = $2', [qty, id])
    await query(
      `INSERT INTO spare_part_history (part_id, part_code, part_name, section, type, qty, unit, reason, pic)
       VALUES ($1, $2, $3, $4, 'out', $5, $6, $7, $8)`,
      [id, row.part_code, row.name, row.section || 'Umum', qty, row.unit, formatMovementReason('Barang keluar', body.reason), pic]
    )
    const updated = await query('SELECT * FROM spare_parts WHERE id = $1', [id])
    res.json(rowToSparePart(updated.rows[0]))
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: 'Gagal mengeluarkan spare part' })
  }
})

inventoryRouter.patch('/inventory/spare-parts/:id/receive', async (req, res) => {
  try {
    const id = req.params.id
    const body = req.body as { qty?: number; reason?: string; pic?: string }
    const pic = typeof body.pic === 'string' ? body.pic.trim() : ''
    if (!pic) return res.status(400).json({ error: 'Nama wajib diisi.' })
    const qty = typeof body.qty === 'number' ? body.qty : Number(body.qty)
    if (!Number.isInteger(qty) || qty <= 0) return res.status(400).json({ error: 'Jumlah masuk harus bilangan bulat positif.' })
    const partResult = await query('SELECT * FROM spare_parts WHERE id = $1', [id])
    if (partResult.rows.length === 0) return res.status(404).json({ error: 'Spare part tidak ditemukan.' })
    const row = partResult.rows[0]
    await query('UPDATE spare_parts SET stock = stock + $1 WHERE id = $2', [qty, id])
    await query(
      `INSERT INTO spare_part_history (part_id, part_code, part_name, section, type, qty, unit, reason, pic)
       VALUES ($1, $2, $3, $4, 'in', $5, $6, $7, $8)`,
      [id, row.part_code, row.name, row.section || 'Umum', qty, row.unit, formatMovementReason('Barang masuk', body.reason), pic]
    )
    const updated = await query('SELECT * FROM spare_parts WHERE id = $1', [id])
    res.json(rowToSparePart(updated.rows[0]))
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: 'Gagal mencatat stok masuk' })
  }
})

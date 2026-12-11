import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { query } from './db/index.js'
import { canonicalSection } from './sections.js'

interface DbUserRow {
  id: number
  username: string
  password_hash: string
  display_name: string
  role: string
  is_active: boolean
}

interface SeedUser {
  username: string
  password: string
  displayName: string
  role: string
}

export interface AuthUser {
  id: number
  username: string
  displayName: string
  role: string
}

const DEFAULT_AUTH_USERS: SeedUser[] = [
  { username: 'adminmtn', password: 'Admin!#2026', displayName: 'Maintenance2W', role: 'Admin' },
  { username: 'adminuser', password: 'Adminuser', displayName: 'Administrator', role: 'Manager' },
  { username: 'warehouse-2w', password: 'Warehouse!#2026', displayName: 'Warehouse 2W', role: 'Admin' },
  { username: 'warehouse-2wtab', password: 'Warehouse!#2026', displayName: 'Warehouse 2W', role: 'Admin' },
  { username: 'Chandra', password: 'Chandra_wh4w!#2026', displayName: 'FID-Chandra', role: 'Manager' },
  { username: 'Erwin', password: 'Erwin130175!#2026', displayName: 'FID-Erwin Sutarno', role: 'Manager' },
  { username: 'Harun', password: 'Harun_wh2w!#2026', displayName: 'FID-MK Harun Alrasyid', role: 'Manager' },
  { username: 'adminmtn-4w', password: 'Mtn4w!#2026', displayName: 'Administrator 4W', role: 'Admin' },
  { username: 'warehouse-4w', password: 'Warehouse4w!#2026', displayName: 'Warehouse 4W', role: 'Admin' },
  { username: 'admindiesdc', password: 'Adminmtndc!#2026', displayName: 'Administrator Mtn DC 2W', role: 'Admin' },
  { username: 'admindiespress', password: 'Admindiespress!#2026', displayName: 'Administrator Dies Press DC 2W', role: 'Admin' },
  { username: 'admindiesmolding', password: 'Warehousediesmld!#2026', displayName: 'Administrator Dies Molding DC 2W', role: 'Admin' },
  { username: 'Yayan', password: 'Yayan_4w!#2026', displayName: 'Yayan Turyana', role: 'Manager' },
  { username: 'FID_Fiqih', password: 'Fiqih_fid!#2026', displayName: 'FID-Fiqih alfirdausy', role: 'Manager' },
  { username: 'FID_Yani', password: 'Yani_fid!#2026', displayName: 'FID-Yani Mulyani', role: 'Manager' },
  { username: 'FID_Adi', password: 'Adi_fid!#2026', displayName: 'FID-Adi Pratikno', role: 'Supervisor' },
  { username: 'FID_Weldi', password: 'Weldi_fid!#2026', displayName: 'FID-Weldi Fitria', role: 'Supervisor' },
  { username: 'FID_Iis', password: 'Iis_fid!#2026', displayName: 'FID-Iis Isnawati', role: 'Manager' },
  { username: 'FID_Budi', password: 'Budi_fid!#2026', displayName: 'FID-Budi Handoko', role: 'Manager' },
  { username: 'FID_Eko', password: 'Eko_fid!#2026', displayName: 'FID-Eko Nuryono', role: 'Manager' },
  { username: 'FID_Yuyun', password: 'Yuyun_fid!#2026', displayName: 'FID-Yuyun Yuniarti', role: 'Manager' }, 
  { username: 'FID_Purnomo', password: 'Purnomo_fid!#2026', displayName: 'FID-Purnomo', role: 'Manager' },
  { username: 'FID_Jaenal', password: 'Jaenal_fid!#2026', displayName: 'FID-Jaenal Abidin', role: 'Supervisor' },
  { username: 'FID_Oktav', password: 'Oktav_fid!#2026', displayName: 'FID_Oktav Andriansyah', role: 'Manager' },
  { username: 'FID_Rijanto', password: 'Rijanto_fid!#2026', displayName: 'FID_Rijanto', role: 'Manager' },
  { username: 'FID_Suzuki', password: 'Suzuki_fid!#2026', displayName: 'FID_Suzuki Atsushi', role: 'Manager' },
  { username: 'FID_Patlisan', password: 'Patlisan_fid!#2026', displayName: 'FID_Patlisan', role: 'Supervisor' },
  { username: 'FID_Yamada', password: 'Yamada_fid!#2026', displayName: 'FID_Yamada Yasushi', role: 'Manager' },
]

const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '12h'
const SALT_ROUNDS = 10

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET
  if (!secret || secret.trim().length < 16) {
    throw new Error('JWT_SECRET wajib diisi (minimal 16 karakter) untuk keamanan login.')
  }
  return secret
}

function toAuthUser(row: DbUserRow): AuthUser {
  return {
    id: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    role: row.role,
  }
}

export async function ensureAuthSchema(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS app_users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(50) NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name VARCHAR(120) NOT NULL,
      role VARCHAR(50) NOT NULL DEFAULT 'User',
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `)
}

/** Menyelaraskan baris untuk setiap akun seed dengan DEFAULT_AUTH_USERS (username, hash kata sandi, profil). */
export async function ensureDefaultUsers(): Promise<void> {
  for (const user of DEFAULT_AUTH_USERS) {
    const hash = await bcrypt.hash(user.password, SALT_ROUNDS)
    await query(
      `INSERT INTO app_users (username, password_hash, display_name, role, is_active)
       VALUES ($1, $2, $3, $4, TRUE)
       ON CONFLICT (username) DO UPDATE SET
         password_hash = EXCLUDED.password_hash,
         display_name = EXCLUDED.display_name,
         role = EXCLUDED.role,
         is_active = TRUE,
         updated_at = CURRENT_TIMESTAMP`,
      [user.username, hash, user.displayName, user.role]
    )
  }
  console.log('[auth] Seed users synced:', DEFAULT_AUTH_USERS.map((u) => u.username).join(', '))
}

export async function ensureSparePartHistoryValidation(): Promise<void> {
  await query(`
    ALTER TABLE spare_part_history
    ADD COLUMN IF NOT EXISTS validated_by VARCHAR(120)
  `)
  await query(`ALTER TABLE spare_part_history DROP CONSTRAINT IF EXISTS spare_part_history_type_check`)
  await query(`
    ALTER TABLE spare_part_history
    ADD CONSTRAINT spare_part_history_type_check
    CHECK (type IN ('in', 'out', 'edit'))
  `)
  await query(`ALTER TABLE spare_part_history ADD COLUMN IF NOT EXISTS section VARCHAR(100)`)
  await query(`
    UPDATE spare_part_history h
    SET section = COALESCE(NULLIF(TRIM(p.section), ''), 'Umum')
    FROM spare_parts p
    WHERE h.part_id = p.id
      AND (h.section IS NULL OR TRIM(h.section) = '')
  `)
  await query(`UPDATE spare_part_history SET section = 'Umum' WHERE section IS NULL OR TRIM(section) = ''`)
  await query(`CREATE INDEX IF NOT EXISTS idx_spare_part_history_section ON spare_part_history (section)`)
}

export async function ensureSparePartsPrice(): Promise<void> {
  await query(`ALTER TABLE spare_parts ADD COLUMN IF NOT EXISTS price NUMERIC(14, 2) NOT NULL DEFAULT 0`)
  await query(`ALTER TABLE spare_parts ALTER COLUMN part_code TYPE VARCHAR(120)`)
  await query(`ALTER TABLE spare_parts ALTER COLUMN name TYPE VARCHAR(500)`)
  await query(`ALTER TABLE spare_parts ALTER COLUMN section TYPE VARCHAR(150)`)
  await query(`ALTER TABLE spare_parts ALTER COLUMN category TYPE VARCHAR(200)`)
  await query(`ALTER TABLE spare_parts ALTER COLUMN unit TYPE VARCHAR(50)`)
  await query(`ALTER TABLE spare_parts ALTER COLUMN location TYPE VARCHAR(255)`)
  await query(`ALTER TABLE spare_parts ALTER COLUMN spec TYPE TEXT`)
  await query(`ALTER TABLE spare_parts ALTER COLUMN for_machine TYPE TEXT`)
  await query(`ALTER TABLE spare_part_history ALTER COLUMN part_code TYPE VARCHAR(120)`)
  await query(`ALTER TABLE spare_part_history ALTER COLUMN part_name TYPE VARCHAR(500)`)
  await query(`ALTER TABLE spare_part_history ALTER COLUMN section TYPE VARCHAR(150)`)
  await query(`ALTER TABLE spare_part_history ALTER COLUMN unit TYPE VARCHAR(50)`)
  await query(`DROP INDEX IF EXISTS uq_spare_parts_part_code`)
  await query(`CREATE INDEX IF NOT EXISTS idx_spare_parts_part_code ON spare_parts (part_code)`)
}

export async function ensureSparePartsSection(): Promise<void> {
  await query(`ALTER TABLE spare_parts ADD COLUMN IF NOT EXISTS section VARCHAR(100)`)
  await query(`CREATE INDEX IF NOT EXISTS idx_spare_parts_section ON spare_parts (section)`)
  await query(`UPDATE spare_parts SET section = 'Umum' WHERE section IS NULL OR TRIM(section) = ''`)
  const sections = await query<{ section: string }>(
    `SELECT DISTINCT section FROM spare_parts
     UNION
     SELECT DISTINCT section FROM spare_part_history WHERE section IS NOT NULL`
  )
  for (const row of sections.rows) {
    const current = row.section ?? ''
    const next = canonicalSection(current)
    if (!current || next === current) continue
    await query(`UPDATE spare_parts SET section = $1 WHERE section = $2`, [next, current])
    await query(`UPDATE spare_part_history SET section = $1 WHERE section = $2`, [next, current])
  }
}

const MANAGER_ROLES = new Set(['admin', 'manager', 'supervisor'])

/** Nama + password akun Manager/Admin untuk mengesahkan perubahan stok. */
export async function verifyManagerApproval(
  name: string,
  password: string
): Promise<{ user?: AuthUser; error?: string }> {
  const normalized = name.trim().toLowerCase()
  if (!normalized || !password) {
    return { error: 'Manager dan password wajib diisi.' }
  }

  const result = await query<DbUserRow>(
    `SELECT id, username, password_hash, display_name, role, is_active
     FROM app_users
     WHERE LOWER(username) = $1 OR LOWER(display_name) = $1`,
    [normalized]
  )
  if (result.rows.length === 0) {
    return { error: 'Nama atau password manager tidak valid.' }
  }

  for (const row of result.rows) {
    if (!row.is_active) continue
    const valid = await bcrypt.compare(password, row.password_hash)
    if (!valid) continue
    if (!MANAGER_ROLES.has(row.role.trim().toLowerCase())) {
      return { error: 'Akun ini tidak berhak menyetujui update stok.' }
    }
    return { user: toAuthUser(row) }
  }

  return { error: 'Nama atau password manager tidak valid.' }
}

export async function verifyLogin(username: string, password: string): Promise<AuthUser | null> {
  const normalized = username.trim().toLowerCase()
  if (!normalized || !password) return null

  const result = await query<DbUserRow>(
    `SELECT id, username, password_hash, display_name, role, is_active
     FROM app_users
     WHERE LOWER(username) = $1
     LIMIT 1`,
    [normalized]
  )
  if (result.rows.length === 0) return null

  const row = result.rows[0]
  if (!row.is_active) return null

  const valid = await bcrypt.compare(password, row.password_hash)
  if (!valid) return null
  return toAuthUser(row)
}

export function signAccessToken(user: AuthUser): string {
  return jwt.sign(
    { sub: String(user.id), username: user.username, displayName: user.displayName, role: user.role },
    getJwtSecret(),
    { expiresIn: JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],}
  )
}

export function verifyAccessToken(token: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as {
      sub: string
      username: string
      displayName: string
      role: string
    }
    return {
      id: Number(decoded.sub),
      username: decoded.username,
      displayName: decoded.displayName,
      role: decoded.role,
    }
  } catch {
    return null
  }
}

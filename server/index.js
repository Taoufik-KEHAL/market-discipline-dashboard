import cors from 'cors'
import dotenv from 'dotenv'
import express from 'express'
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

dotenv.config()

const { Pool } = pg
const app = express()
const port = Number(process.env.API_PORT || process.env.PORT || 3001)
const databaseUrl = process.env.DATABASE_URL
const useSsl = process.env.PGSSL === 'true'
const appUsername = process.env.APP_USERNAME
const appPassword = process.env.APP_PASSWORD

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const distDir = path.resolve(__dirname, '..', 'dist')

const pool = databaseUrl
  ? new Pool({
      connectionString: databaseUrl,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    })
  : null

let schemaReady = false

const fallbackState = {
  signals: [],
  history: [],
  startingBalance: 150,
  currentBalance: 150,
  payoutPercent: 90,
  selectedPlanId: 'auto',
  noMartingaleTradeAmount: 1,
  lastSavedAt: null,
}

app.use(cors())
app.use(express.json({ limit: '2mb' }))

function safeCompare(value, expectedValue) {
  const valueBuffer = Buffer.from(value || '')
  const expectedBuffer = Buffer.from(expectedValue || '')

  if (valueBuffer.length !== expectedBuffer.length) {
    return false
  }

  return crypto.timingSafeEqual(valueBuffer, expectedBuffer)
}

function requireBasicAuth(req, res, next) {
  if (!appUsername || !appPassword) {
    next()
    return
  }

  const authHeader = req.headers.authorization || ''
  const [scheme, encodedCredentials] = authHeader.split(' ')

  if (scheme === 'Basic' && encodedCredentials) {
    const credentials = Buffer.from(encodedCredentials, 'base64').toString('utf8')
    const separatorIndex = credentials.indexOf(':')
    const username = credentials.slice(0, separatorIndex)
    const password = credentials.slice(separatorIndex + 1)

    if (
      separatorIndex > -1 &&
      safeCompare(username, appUsername) &&
      safeCompare(password, appPassword)
    ) {
      next()
      return
    }
  }

  res.set('WWW-Authenticate', 'Basic realm="Market Discipline Dashboard"')
  res.status(401).send('Authentication required')
}

app.use(requireBasicAuth)

async function ensureSchema(client) {
  if (schemaReady) return

  await client.query(`
    CREATE TABLE IF NOT EXISTS market_discipline_dashboard_state (
      id text PRIMARY KEY DEFAULT 'default',
      signals jsonb NOT NULL DEFAULT '[]'::jsonb,
      starting_balance numeric(12, 2) NOT NULL DEFAULT 150,
      current_balance numeric(12, 2) NOT NULL DEFAULT 150,
      payout_percent numeric(5, 2) NOT NULL DEFAULT 90,
      selected_plan_id text NOT NULL DEFAULT 'auto',
      no_martingale_trade_amount numeric(12, 2) NOT NULL DEFAULT 1,
      last_saved_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `)

  await client.query(`
    ALTER TABLE market_discipline_dashboard_state
    ADD COLUMN IF NOT EXISTS selected_plan_id text NOT NULL DEFAULT 'auto';
  `)

  await client.query(`
    ALTER TABLE market_discipline_dashboard_state
    ADD COLUMN IF NOT EXISTS no_martingale_trade_amount numeric(12, 2) NOT NULL DEFAULT 1;
  `)

  await client.query(`
    CREATE TABLE IF NOT EXISTS market_discipline_sessions (
      id text PRIMARY KEY,
      trade_date date NOT NULL,
      trade_time text NOT NULL,
      session_number_for_date integer NOT NULL,
      plan_name text NOT NULL,
      sequence text NOT NULL,
      payout_percent numeric(5, 2) NOT NULL,
      opening_balance numeric(12, 2) NOT NULL,
      closing_balance numeric(12, 2) NOT NULL,
      profit numeric(12, 2) NOT NULL,
      signal_count integer NOT NULL,
      full_losses integer NOT NULL,
      result text NOT NULL,
      signals jsonb NOT NULL DEFAULT '[]'::jsonb,
      opened_at timestamptz,
      saved_at timestamptz NOT NULL DEFAULT now()
    );
  `)

  await client.query(`
    INSERT INTO market_discipline_dashboard_state (id)
    VALUES ('default')
    ON CONFLICT (id) DO NOTHING;
  `)

  schemaReady = true
}

async function withDatabase(handler) {
  if (!pool) {
    const error = new Error('DATABASE_URL is not configured')
    error.statusCode = 503
    throw error
  }

  const client = await pool.connect()
  try {
    await ensureSchema(client)
    return await handler(client)
  } finally {
    client.release()
  }
}

function toNumber(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function toPositiveNumber(value, fallback = 1) {
  const number = toNumber(value, fallback)

  return number > 0 ? number : fallback
}

function toJsonArray(value) {
  return Array.isArray(value) ? value : []
}

function normalizeState(payload = {}) {
  return {
    signals: toJsonArray(payload.signals),
    history: toJsonArray(payload.history),
    startingBalance: toNumber(
      payload.startingBalance,
      fallbackState.startingBalance,
    ),
    currentBalance: toNumber(payload.currentBalance, fallbackState.currentBalance),
    payoutPercent: toNumber(payload.payoutPercent, fallbackState.payoutPercent),
    selectedPlanId:
      typeof payload.selectedPlanId === 'string'
        ? payload.selectedPlanId
        : fallbackState.selectedPlanId,
    noMartingaleTradeAmount: toPositiveNumber(
      payload.noMartingaleTradeAmount,
      fallbackState.noMartingaleTradeAmount,
    ),
    lastSavedAt: payload.lastSavedAt || null,
  }
}

function mapSession(row) {
  return {
    id: row.id,
    date:
      row.trade_date instanceof Date
        ? row.trade_date.toISOString().slice(0, 10)
        : String(row.trade_date),
    time: row.trade_time,
    openedAt: row.opened_at ? row.opened_at.toISOString() : null,
    sessionNumberForDate: Number(row.session_number_for_date),
    planName: row.plan_name,
    sequence: row.sequence,
    payoutPercent: Number(row.payout_percent),
    openingBalance: Number(row.opening_balance),
    closingBalance: Number(row.closing_balance),
    profit: Number(row.profit),
    signalCount: Number(row.signal_count),
    fullLosses: Number(row.full_losses),
    result: row.result,
    signals: row.signals || [],
  }
}

async function readTradingState(client) {
  const stateResult = await client.query(`
    SELECT
      signals,
      starting_balance,
      current_balance,
      payout_percent,
      selected_plan_id,
      no_martingale_trade_amount,
      last_saved_at
    FROM market_discipline_dashboard_state
    WHERE id = 'default';
  `)

  const sessionResult = await client.query(`
    SELECT *
    FROM market_discipline_sessions
    ORDER BY trade_date ASC, session_number_for_date ASC, saved_at ASC;
  `)

  const state = stateResult.rows[0]

  if (!state) {
    return fallbackState
  }

  return {
    signals: state.signals || [],
    history: sessionResult.rows.map(mapSession),
    startingBalance: Number(state.starting_balance),
    currentBalance: Number(state.current_balance),
    payoutPercent: Number(state.payout_percent),
    selectedPlanId: state.selected_plan_id || fallbackState.selectedPlanId,
    noMartingaleTradeAmount: Number(state.no_martingale_trade_amount),
    lastSavedAt: state.last_saved_at ? state.last_saved_at.toISOString() : null,
  }
}

async function upsertSessions(client, history) {
  for (const session of history) {
    await client.query(
      `
        INSERT INTO market_discipline_sessions (
          id,
          trade_date,
          trade_time,
          session_number_for_date,
          plan_name,
          sequence,
          payout_percent,
          opening_balance,
          closing_balance,
          profit,
          signal_count,
          full_losses,
          result,
          signals,
          opened_at,
          saved_at
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12, $13, $14, $15, now()
        )
        ON CONFLICT (id) DO UPDATE SET
          trade_date = EXCLUDED.trade_date,
          trade_time = EXCLUDED.trade_time,
          session_number_for_date = EXCLUDED.session_number_for_date,
          plan_name = EXCLUDED.plan_name,
          sequence = EXCLUDED.sequence,
          payout_percent = EXCLUDED.payout_percent,
          opening_balance = EXCLUDED.opening_balance,
          closing_balance = EXCLUDED.closing_balance,
          profit = EXCLUDED.profit,
          signal_count = EXCLUDED.signal_count,
          full_losses = EXCLUDED.full_losses,
          result = EXCLUDED.result,
          signals = EXCLUDED.signals,
          opened_at = EXCLUDED.opened_at;
      `,
      [
        session.id,
        session.date,
        session.time || '',
        toNumber(session.sessionNumberForDate, 1),
        session.planName || '',
        session.sequence || '',
        toNumber(session.payoutPercent, fallbackState.payoutPercent),
        toNumber(session.openingBalance),
        toNumber(session.closingBalance),
        toNumber(session.profit),
        toNumber(session.signalCount),
        toNumber(session.fullLosses),
        session.result || '',
        JSON.stringify(toJsonArray(session.signals)),
        session.openedAt || null,
      ],
    )
  }
}

async function writeTradingState(client, payload) {
  const state = normalizeState(payload)

  await client.query('BEGIN')
  try {
    await client.query(
      `
        INSERT INTO market_discipline_dashboard_state (
          id,
          signals,
          starting_balance,
          current_balance,
          payout_percent,
          selected_plan_id,
          no_martingale_trade_amount,
          last_saved_at,
          updated_at
        )
        VALUES ('default', $1, $2, $3, $4, $5, $6, $7, now())
        ON CONFLICT (id) DO UPDATE SET
          signals = EXCLUDED.signals,
          starting_balance = EXCLUDED.starting_balance,
          current_balance = EXCLUDED.current_balance,
          payout_percent = EXCLUDED.payout_percent,
          selected_plan_id = EXCLUDED.selected_plan_id,
          no_martingale_trade_amount = EXCLUDED.no_martingale_trade_amount,
          last_saved_at = EXCLUDED.last_saved_at,
          updated_at = now();
      `,
      [
        JSON.stringify(state.signals),
        state.startingBalance,
        state.currentBalance,
        state.payoutPercent,
        state.selectedPlanId,
        state.noMartingaleTradeAmount,
        state.lastSavedAt,
      ],
    )

    await upsertSessions(client, state.history)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }

  return readTradingState(client)
}

app.get('/api/health', async (req, res) => {
  try {
    await withDatabase(async (client) => client.query('SELECT 1;'))
    res.json({ ok: true, database: true })
  } catch (error) {
    res.status(error.statusCode || 500).json({
      ok: false,
      database: false,
      error: error.message,
    })
  }
})

app.get('/api/state', async (req, res) => {
  try {
    const state = await withDatabase(readTradingState)
    res.json(state)
  } catch (error) {
    res.status(error.statusCode || 500).json({
      error: error.message,
      fallback: fallbackState,
    })
  }
})

app.put('/api/state', async (req, res) => {
  try {
    const state = await withDatabase((client) =>
      writeTradingState(client, req.body),
    )
    res.json(state)
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

app.use(express.static(distDir))

app.use((req, res, next) => {
  if (req.path.startsWith('/api')) {
    next()
    return
  }

  res.sendFile(path.join(distDir, 'index.html'), (error) => {
    if (error) next(error)
  })
})

app.listen(port, () => {
  if (!databaseUrl) {
    console.warn('DATABASE_URL is not configured. API will use localStorage fallback only.')
  }

  console.log(`API server listening on http://localhost:${port}`)
})

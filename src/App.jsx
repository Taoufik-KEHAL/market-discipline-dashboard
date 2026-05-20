import { useEffect, useMemo, useRef, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import {
  BarChart3,
  CalendarDays,
  Save,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react'

const STORAGE_KEY = 'market-discipline-dashboard-v4'
const DEFAULT_PAYOUT_PERCENT = 90
const API_STATE_ENDPOINT = '/api/state'

function todayKey() {
  const today = new Date()
  const year = today.getFullYear()
  const month = String(today.getMonth() + 1).padStart(2, '0')
  const day = String(today.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function timeKey() {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })
}

function createId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function getPlanByBalance(balance) {
  if (balance < 120) {
    return {
      name: 'Recovery / Defensive',
      sequence: [1, 2],
      targetMin: 3,
      targetMax: 5,
      maxSignalsSoft: 4,
      maxSignalsHard: 6,
      maxFullLosses: 1,
      note: 'Account is under pressure. Use only two tries and protect capital.',
    }
  }

  if (balance < 250) {
    return {
      name: 'Base Plan',
      sequence: [1, 2, 5],
      targetMin: 7,
      targetMax: 8,
      maxSignalsSoft: 6,
      maxSignalsHard: 8,
      maxFullLosses: 1,
      note: 'Best balance between growth and protection for a small account.',
    }
  }

  if (balance < 400) {
    return {
      name: 'Growth Plan',
      sequence: [2, 4, 10],
      targetMin: 12,
      targetMax: 15,
      maxSignalsSoft: 6,
      maxSignalsHard: 8,
      maxFullLosses: 1,
      note: 'Account is stronger, but one full failed signal still stops the day.',
    }
  }

  if (balance < 700) {
    return {
      name: 'Advanced Growth',
      sequence: [3, 6, 15],
      targetMin: 18,
      targetMax: 20,
      maxSignalsSoft: 6,
      maxSignalsHard: 8,
      maxFullLosses: 1,
      note: 'This level targets around $20/day after the balance is stronger.',
    }
  }

  return {
    name: 'Large Account Conservative',
    sequence: [5, 10, 25],
    targetMin: 30,
    targetMax: 35,
    maxSignalsSoft: 5,
    maxSignalsHard: 7,
    maxFullLosses: 1,
    note: 'Higher amounts, but still one full failed signal means stop.',
  }
}

function profitIfWin(sequence, winIndex, payoutPercent) {
  const payout = payoutPercent / 100
  const amount = sequence[winIndex]
  const previousLosses = sequence
    .slice(0, winIndex)
    .reduce((sum, item) => sum + item, 0)

  return amount * payout - previousLosses
}

function fullLossAmount(sequence) {
  return sequence.reduce((sum, item) => sum + item, 0)
}

function money(value) {
  return `${value >= 0 ? '+' : '-'}$${Math.abs(value).toFixed(2)}`
}

function normalizeTradingData(data = {}) {
  return {
    signals: Array.isArray(data.signals) ? data.signals : [],
    history: Array.isArray(data.history) ? data.history : [],
    startingBalance:
      typeof data.startingBalance === 'number' ? data.startingBalance : 150,
    currentBalance:
      typeof data.currentBalance === 'number' ? data.currentBalance : 150,
    payoutPercent:
      typeof data.payoutPercent === 'number'
        ? data.payoutPercent
        : DEFAULT_PAYOUT_PERCENT,
    lastSavedAt: data.lastSavedAt ?? null,
  }
}

function loadSavedTradingData() {
  const fallback = normalizeTradingData()

  if (typeof window === 'undefined') {
    return fallback
  }

  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (!saved) return fallback

    const parsed = JSON.parse(saved)
    return normalizeTradingData(parsed)
  } catch (error) {
    console.error('Could not load saved trading data', error)
    return fallback
  }
}

function saveLocalTradingData(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch (error) {
    console.error('Could not save trading data locally', error)
  }
}

async function loadPostgresTradingData(signal) {
  const response = await fetch(API_STATE_ENDPOINT, { signal })

  if (!response.ok) {
    throw new Error(`PostgreSQL API load failed with status ${response.status}`)
  }

  return normalizeTradingData(await response.json())
}

async function savePostgresTradingData(data, signal) {
  const response = await fetch(API_STATE_ENDPOINT, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal,
  })

  if (!response.ok) {
    throw new Error(`PostgreSQL API save failed with status ${response.status}`)
  }

  return response.json()
}

export default function MarketDisciplineDashboard() {
  const remoteLoadCompleteRef = useRef(false)
  const [initialData] = useState(loadSavedTradingData)
  const [signals, setSignals] = useState(initialData.signals)
  const [history, setHistory] = useState(initialData.history)
  const [startingBalance, setStartingBalance] = useState(
    initialData.startingBalance,
  )
  const [currentBalance, setCurrentBalance] = useState(
    initialData.currentBalance,
  )
  const [payoutPercent, setPayoutPercent] = useState(initialData.payoutPercent)
  const [lastSavedAt, setLastSavedAt] = useState(initialData.lastSavedAt)
  const [, setDatabaseStatus] = useState('checking')

  const tradingData = useMemo(
    () => ({
      signals,
      history,
      startingBalance,
      currentBalance,
      payoutPercent,
      lastSavedAt,
    }),
    [
      signals,
      history,
      startingBalance,
      currentBalance,
      payoutPercent,
      lastSavedAt,
    ],
  )

  useEffect(() => {
    const controller = new AbortController()

    async function loadRemoteState() {
      try {
        const remoteData = await loadPostgresTradingData(controller.signal)
        setSignals(remoteData.signals)
        setHistory(remoteData.history)
        setStartingBalance(remoteData.startingBalance)
        setCurrentBalance(remoteData.currentBalance)
        setPayoutPercent(remoteData.payoutPercent)
        setLastSavedAt(remoteData.lastSavedAt)
        setDatabaseStatus('connected')
      } catch (error) {
        if (!controller.signal.aborted) {
          console.warn('Using localStorage because PostgreSQL is unavailable', error)
          setDatabaseStatus('local')
        }
      } finally {
        if (!controller.signal.aborted) {
          remoteLoadCompleteRef.current = true
        }
      }
    }

    loadRemoteState()

    return () => {
      controller.abort()
    }
  }, [])

  useEffect(() => {
    saveLocalTradingData(tradingData)

    if (!remoteLoadCompleteRef.current) {
      return undefined
    }

    const controller = new AbortController()

    savePostgresTradingData(tradingData, controller.signal)
      .then(() => setDatabaseStatus('connected'))
      .catch((error) => {
        if (!controller.signal.aborted) {
          console.warn('Could not sync trading data to PostgreSQL', error)
          setDatabaseStatus('local')
        }
      })

    return () => {
      controller.abort()
    }
  }, [tradingData])

  const todayProfit = useMemo(
    () => signals.reduce((sum, signal) => sum + signal.value, 0),
    [signals],
  )
  const liveBalance = currentBalance + todayProfit
  const plan = useMemo(() => getPlanByBalance(currentBalance), [currentBalance])
  const fullLoss = useMemo(() => fullLossAmount(plan.sequence), [plan.sequence])

  const resultOptions = useMemo(() => {
    const wins = plan.sequence.map((amount, index) => {
      const profit = profitIfWin(plan.sequence, index, payoutPercent)

      return {
        label: `Win on $${amount}`,
        value: profit,
        type: `win${index + 1}`,
        note: money(profit),
      }
    })

    return [
      ...wins,
      {
        label: 'Full loss',
        value: -fullLoss,
        type: 'loss',
        note: `-$${fullLoss.toFixed(2)}`,
      },
    ]
  }, [plan.sequence, fullLoss, payoutPercent])

  const stats = useMemo(() => {
    const fullLosses = signals.filter((signal) => signal.type === 'loss').length
    const signalCount = signals.length

    const reachedTarget = todayProfit >= plan.targetMin
    const reachedFullTarget = todayProfit >= plan.targetMax
    const hasFullLoss = fullLosses >= plan.maxFullLosses
    const reachedMaxSignals = signalCount >= plan.maxSignalsHard
    const reachedSoftMax = signalCount >= plan.maxSignalsSoft

    let status = 'Continue'
    let statusTone = 'bg-slate-100 text-slate-800'
    let recommendation =
      'You can continue, but only if you are calm and following the bot rules.'

    if (hasFullLoss) {
      status = 'STOP TODAY'
      statusTone = 'bg-red-100 text-red-800'
      recommendation = `One full signal loss happened (-$${fullLoss.toFixed(2)}). Save the day and stop. No recovery trade.`
    } else if (reachedFullTarget) {
      status = 'STOP IN PROFIT'
      statusTone = 'bg-green-100 text-green-800'
      recommendation = `You reached the $${plan.targetMax} target. Save the day and protect the profit.`
    } else if (reachedMaxSignals) {
      status = 'STOP: MAX SIGNALS'
      statusTone = 'bg-orange-100 text-orange-800'
      recommendation = `You reached ${plan.maxSignalsHard} signals. Save the day and stop to avoid overtrading.`
    } else if (reachedTarget) {
      status = 'SAFE TO STOP'
      statusTone = 'bg-emerald-100 text-emerald-800'
      recommendation = `You reached at least $${plan.targetMin}. This is already a valid winning session.`
    } else if (reachedSoftMax) {
      status = 'BE CAREFUL'
      statusTone = 'bg-yellow-100 text-yellow-800'
      recommendation = `You reached ${plan.maxSignalsSoft} signals. Continue only if the setup is excellent.`
    }

    return {
      signalCount,
      fullLosses,
      status,
      statusTone,
      recommendation,
    }
  }, [signals, todayProfit, plan, fullLoss])

  const journalStats = useMemo(() => {
    const last30Sessions = [...history].slice(-30)
    const sessionsByDate = last30Sessions.reduce((acc, item) => {
      acc[item.date] = acc[item.date] || []
      acc[item.date].push(item)
      return acc
    }, {})
    const daySummaries = Object.entries(sessionsByDate).map(
      ([date, sessions]) => ({
        date,
        profit: sessions.reduce((sum, session) => sum + session.profit, 0),
        sessions: sessions.length,
        fullLosses: sessions.reduce(
          (sum, session) => sum + session.fullLosses,
          0,
        ),
        signals: sessions.reduce((sum, session) => sum + session.signalCount, 0),
      }),
    )

    const goodSessions = last30Sessions.filter(
      (session) => session.profit > 0,
    ).length
    const badSessions = last30Sessions.filter(
      (session) => session.profit < 0,
    ).length
    const goodDays = daySummaries.filter((day) => day.profit > 0).length
    const badDays = daySummaries.filter((day) => day.profit < 0).length
    const totalProfit = last30Sessions.reduce(
      (sum, session) => sum + session.profit,
      0,
    )
    const fullLossSessions = last30Sessions.filter(
      (session) => session.fullLosses > 0,
    ).length
    const totalSignals = last30Sessions.reduce(
      (sum, session) => sum + session.signalCount,
      0,
    )
    const winRateSessions = last30Sessions.length
      ? (goodSessions / last30Sessions.length) * 100
      : 0

    return {
      sessions: last30Sessions.length,
      days: daySummaries.length,
      goodSessions,
      badSessions,
      goodDays,
      badDays,
      totalProfit,
      fullLossSessions,
      totalSignals,
      winRateSessions,
    }
  }, [history])

  const isHardStopped =
    stats.status === 'STOP TODAY' ||
    stats.status === 'STOP IN PROFIT' ||
    stats.status === 'STOP: MAX SIGNALS'

  function markSaved() {
    setLastSavedAt(new Date().toISOString())
  }

  function addSignal(option) {
    if (isHardStopped) return

    setSignals((prev) => [
      ...prev,
      {
        ...option,
        planName: plan.name,
        sequence: plan.sequence.join(' -> '),
        payoutPercent,
        id: createId(),
        number: prev.length + 1,
        createdAt: new Date().toISOString(),
      },
    ])
    markSaved()
  }

  function undoLast() {
    setSignals((prev) => prev.slice(0, -1))
    markSaved()
  }

  function saveSession() {
    if (signals.length === 0) return

    const sessionProfit = Number(todayProfit.toFixed(2))
    const closeBalance = Number((currentBalance + sessionProfit).toFixed(2))
    const fullLosses = signals.filter((signal) => signal.type === 'loss').length
    const sessionNumberForDate =
      history.filter((item) => item.date === todayKey()).length + 1

    const session = {
      id: createId(),
      date: todayKey(),
      time: timeKey(),
      openedAt: new Date().toISOString(),
      sessionNumberForDate,
      planName: plan.name,
      sequence: plan.sequence.join(' -> '),
      payoutPercent,
      openingBalance: Number(currentBalance.toFixed(2)),
      closingBalance: closeBalance,
      profit: sessionProfit,
      signalCount: signals.length,
      fullLosses,
      result:
        sessionProfit > 0
          ? 'Good session'
          : sessionProfit < 0
            ? 'Bad session'
            : 'Flat session',
      signals: signals.map((signal) => ({ ...signal })),
    }

    setHistory((prev) => [...prev, session])
    setCurrentBalance(closeBalance)
    setSignals([])
    markSaved()
  }

  function handlePayoutPercentChange(value) {
    setPayoutPercent(Number(value || DEFAULT_PAYOUT_PERCENT))
    markSaved()
  }

  const progressPercent = Math.max(
    0,
    Math.min(100, (todayProfit / plan.targetMax) * 100),
  )
  const sequenceText = plan.sequence.map((amount) => `$${amount}`).join(' -> ')
  return (
    <div className="min-h-screen bg-slate-50 p-2 text-slate-900 sm:p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-3 sm:space-y-6">
        <Card className="rounded-2xl shadow-sm">
          <CardContent className="space-y-3 p-3 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                {stats.status.includes('STOP') ? (
                  <ShieldAlert className="h-5 w-5 shrink-0" />
                ) : (
                  <TrendingUp className="h-5 w-5 shrink-0" />
                )}
                <h2 className="truncate text-lg font-semibold">Recommendation</h2>
              </div>
              <div
                className={`shrink-0 rounded-xl px-3 py-2 text-sm font-bold ${stats.statusTone}`}
              >
                {stats.status}
              </div>
            </div>
            <div>
              <div className="mb-1 flex justify-between text-xs text-slate-500">
                <span>Target ${plan.targetMax}</span>
                <span>{progressPercent.toFixed(0)}%</span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full bg-slate-900"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-2 sm:gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
          <Card className="rounded-2xl shadow-sm">
            <CardContent className="space-y-3 p-3 sm:space-y-4 sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="text-lg font-semibold sm:text-xl">
                  Add Signal Result
                </h2>
                <label className="flex items-center gap-2 text-sm font-medium text-slate-600">
                  Payout
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={payoutPercent}
                    onChange={(event) =>
                      handlePayoutPercentChange(event.target.value)
                    }
                    className="h-10 w-24 rounded-xl border border-slate-300 bg-white px-3 text-slate-900"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
                {resultOptions.map((option) => (
                  <Button
                    key={option.type}
                    onClick={() => addSignal(option)}
                    disabled={isHardStopped}
                    className="flex h-14 flex-col gap-0.5 rounded-xl text-sm sm:h-16 sm:rounded-2xl sm:text-base"
                    variant={option.type === 'loss' ? 'destructive' : 'default'}
                  >
                    <span>{option.label}</span>
                    <span className="text-xs opacity-80">{option.note}</span>
                  </Button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-2 pt-1 sm:flex sm:flex-wrap sm:gap-3 sm:pt-2">
                <Button
                  onClick={saveSession}
                  className="h-10 rounded-xl text-sm sm:rounded-2xl"
                  disabled={signals.length === 0}
                >
                  <Save className="mr-2 h-4 w-4" />
                  Save session and update balance
                </Button>
                <Button
                  onClick={undoLast}
                  variant="outline"
                  className="h-10 rounded-xl text-sm sm:rounded-2xl"
                  disabled={signals.length === 0}
                >
                  Undo last
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-2xl shadow-sm">
            <CardContent className="space-y-2 p-2 sm:space-y-3 sm:p-5">
              <h2 className="text-base font-semibold sm:text-xl">Session</h2>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
                <div className="rounded-lg border bg-white p-2 sm:rounded-xl sm:p-3">
                  <p className="text-xs text-slate-500">Profit</p>
                  <p
                    className={`text-lg font-bold sm:text-2xl ${
                      todayProfit >= 0 ? 'text-green-700' : 'text-red-700'
                    }`}
                  >
                    {money(todayProfit)}
                  </p>
                </div>
                <div className="rounded-lg border bg-white p-2 sm:rounded-xl sm:p-3">
                  <p className="text-xs text-slate-500">Open</p>
                  <p className="text-lg font-bold sm:text-2xl">${currentBalance.toFixed(2)}</p>
                </div>
                <div className="rounded-lg border bg-white p-2 sm:rounded-xl sm:p-3">
                  <p className="text-xs text-slate-500">Live</p>
                  <p className="text-lg font-bold sm:text-2xl">${liveBalance.toFixed(2)}</p>
                </div>
                <div className="rounded-lg border bg-white p-2 sm:rounded-xl sm:p-3">
                  <p className="text-xs text-slate-500">Signals</p>
                  <p className="text-lg font-bold sm:text-2xl">
                    {stats.signalCount}/{plan.maxSignalsHard}
                  </p>
                </div>
                <div className="rounded-lg border bg-white p-2 sm:rounded-xl sm:p-3">
                  <p className="text-xs text-slate-500">Losses</p>
                  <p className="text-lg font-bold sm:text-2xl">
                    {stats.fullLosses}/{plan.maxFullLosses}
                  </p>
                </div>
                <div className="rounded-lg border bg-white p-2 sm:rounded-xl sm:p-3">
                  <p className="text-xs text-slate-500">Payout</p>
                  <p className="text-lg font-bold sm:text-2xl">{payoutPercent}%</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card className="rounded-2xl border-slate-200 shadow-sm">
          <CardContent className="p-3 sm:p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-sm text-slate-500">Active plan</p>
                <h2 className="text-xl font-bold sm:text-2xl">{plan.name}</h2>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Sequence</p>
                  <p className="font-bold">{sequenceText}</p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Target</p>
                  <p className="font-bold">
                    ${plan.targetMin}-${plan.targetMax}
                  </p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Signals</p>
                  <p className="font-bold">
                    {plan.maxSignalsSoft}-{plan.maxSignalsHard}
                  </p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Full loss</p>
                  <p className="font-bold text-red-700">
                    -${fullLoss.toFixed(2)}
                  </p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card className="rounded-2xl shadow-sm">
            <CardContent className="space-y-4 p-5">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5" />
                <h2 className="text-xl font-semibold">20-30 Day Check</h2>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Sessions saved</p>
                  <p className="text-2xl font-bold">{journalStats.sessions}</p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Trading days</p>
                  <p className="text-2xl font-bold">{journalStats.days}</p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Good sessions</p>
                  <p className="text-2xl font-bold text-green-700">
                    {journalStats.goodSessions}
                  </p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Bad sessions</p>
                  <p className="text-2xl font-bold text-red-700">
                    {journalStats.badSessions}
                  </p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Session win rate</p>
                  <p className="text-2xl font-bold">
                    {journalStats.winRateSessions.toFixed(0)}%
                  </p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Total P/L</p>
                  <p
                    className={`text-2xl font-bold ${
                      journalStats.totalProfit >= 0
                        ? 'text-green-700'
                        : 'text-red-700'
                    }`}
                  >
                    {money(journalStats.totalProfit)}
                  </p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Good days</p>
                  <p className="text-2xl font-bold text-green-700">
                    {journalStats.goodDays}
                  </p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Bad days</p>
                  <p className="text-2xl font-bold text-red-700">
                    {journalStats.badDays}
                  </p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Full-loss sessions</p>
                  <p className="text-2xl font-bold">
                    {journalStats.fullLossSessions}
                  </p>
                </div>
                <div className="rounded-xl border bg-white p-3">
                  <p className="text-slate-500">Total signals</p>
                  <p className="text-2xl font-bold">
                    {journalStats.totalSignals}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-2xl shadow-sm lg:col-span-2">
            <CardContent className="p-5">
              <div className="mb-4 flex items-center gap-2">
                <CalendarDays className="h-5 w-5" />
                <h2 className="text-xl font-semibold">Session Journal</h2>
              </div>
              {history.length === 0 ? (
                <p className="text-slate-500">No sessions saved.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left">
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Session</th>
                        <th className="py-2 pr-3">Result</th>
                        <th className="py-2 pr-3">P/L</th>
                        <th className="py-2 pr-3">Balance</th>
                        <th className="py-2 pr-3">Payout</th>
                        <th className="py-2 pr-3">Sequence</th>
                        <th className="py-2 pr-3">Signals</th>
                        <th className="py-2 pr-3">Full losses</th>
                        <th className="py-2 pr-3">Plan</th>
                        <th className="py-2 pr-3">Results</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...history].reverse().map((day) => (
                        <tr key={day.id} className="border-b last:border-0">
                          <td className="whitespace-nowrap py-2 pr-3">
                            {day.date}
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3">
                            #{day.sessionNumberForDate || 1} -{' '}
                            {day.time || '--:--'}
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3">
                            {day.result}
                          </td>
                          <td
                            className={`whitespace-nowrap py-2 pr-3 font-bold ${
                              day.profit >= 0
                                ? 'text-green-700'
                                : 'text-red-700'
                            }`}
                          >
                            {money(day.profit)}
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3">
                            ${day.openingBalance.toFixed(2)}
                            {' -> '}$
                            {day.closingBalance.toFixed(2)}
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3">
                            {day.payoutPercent}%
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3">
                            {day.sequence}
                          </td>
                          <td className="py-2 pr-3">{day.signalCount}</td>
                          <td className="py-2 pr-3">{day.fullLosses}</td>
                          <td className="whitespace-nowrap py-2 pr-3">
                            {day.planName}
                          </td>
                          <td className="min-w-72 py-2 pr-3">
                            {day.signals
                              .map(
                                (signal) =>
                                  `${signal.number}. ${signal.label} (${money(signal.value)})`,
                              )
                              .join(', ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}

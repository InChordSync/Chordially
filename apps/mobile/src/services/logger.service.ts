export interface LogEntry {
  timestamp: string
  level: 'debug' | 'info' | 'warn' | 'error'
  message: string
  category: string
  payload?: unknown
}

const levels = ['debug', 'info', 'warn', 'error'] as const

export function debug(message: string, payload?: unknown) {
  log('debug', message, payload)
}

export function info(message: string, payload?: unknown) {
  log('info', message, payload)
}

export function warn(message: string, payload?: unknown) {
  log('warn', message, payload)
}

export function error(message: string, payload?: unknown) {
  log('error', message, payload)
}

function log(level: LogEntry['level'], message: string, payload?: unknown) {
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    category: 'mobile',
    payload,
  }
  // Log as JSON for structured logging
  if (__DEV__) {
    console.log(JSON.stringify(entry))
  } else {
    console.log(message)
  }
}

export function createAuditLogger() {
  return {
    info: (message: string, payload?: unknown) => info(message, payload),
    warn: (message: string, payload?: unknown) => warn(message, payload),
    error: (message: string, payload?: unknown) => error(message, payload),
    debug: (message: string, payload?: unknown) => debug(message, payload),
  }
}

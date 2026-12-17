export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogEntry {
  level: LogLevel
  message: string
  timestamp: number
}

const order: LogLevel[] = ['debug', 'info', 'warn', 'error']

export function createLogger(minimum: LogLevel) {
  const threshold = order.indexOf(minimum)
  return (level: LogLevel, message: string): LogEntry | undefined => {
    if (order.indexOf(level) < threshold) return undefined
    return { level, message, timestamp: Date.now() }
  }
}

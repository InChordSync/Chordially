export interface CrashReport {
  message: string
  stack?: string
  handled: boolean
}

export function fromError(error: Error, handled = false): CrashReport {
  return { message: error.message, stack: error.stack, handled }
}

export function sanitize(report: CrashReport): CrashReport {
  return { ...report, message: report.message.slice(0, 500) }
}

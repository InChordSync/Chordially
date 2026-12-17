export interface DoctorResult {
  name: string
  ok: boolean
  detail?: string
}

export function summarize(results: DoctorResult[]): string {
  const failed = results.filter((result) => !result.ok)
  return failed.length === 0
    ? `All ${results.length} checks passed`
    : `${failed.length} of ${results.length} checks failed`
}

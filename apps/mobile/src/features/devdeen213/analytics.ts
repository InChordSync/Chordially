export interface AnalyticsEvent {
  name: string
  properties: Record<string, string | number | boolean>
}

export function track(name: string, properties: AnalyticsEvent['properties'] = {}): AnalyticsEvent {
  return { name, properties }
}

export function withScreen(event: AnalyticsEvent, screen: string): AnalyticsEvent {
  return { ...event, properties: { ...event.properties, screen } }
}

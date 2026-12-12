import { setSinkForTests } from '../telemetry/telemetry'

export type RecordedEvent = [string, Record<string, unknown>]

/** Routes tracked events into the returned array. The caller's afterEach resets the sink. */
export function recordEvents(): RecordedEvent[] {
  const events: RecordedEvent[] = []
  setSinkForTests({
    capture: (name, props) => events.push([name, props]),
    identify: () => {},
    reset: () => {},
    register: () => {},
    captureException: () => {},
  })
  return events
}

export const eventsNamed = (
  events: RecordedEvent[],
  name: string,
): RecordedEvent[] => events.filter(([n]) => n === name)

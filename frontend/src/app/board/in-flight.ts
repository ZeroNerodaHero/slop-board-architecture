interface Out {
  files: ReadonlySet<string>
  voice: Blob | null
}

export interface Flight {
  id: string
  files: readonly string[]
  voice: Blob | null
  out: Out | null
}

const flights = new Set<Flight>()

const of = (id: string) => [...flights].filter((flight) => flight.id === id)

export function takeOff(id: string, files: readonly string[], voice: Blob | null): Flight {
  const flight: Flight = { id, files, voice, out: null }
  flights.add(flight)
  return flight
}

export function touchDown(flight: Flight, landed: boolean) {
  flights.delete(flight)
  if (landed) for (const other of of(flight.id)) flights.delete(other)
}

export function boxShows(id: string, files: readonly string[]) {
  for (const flight of of(id)) flight.files = files.filter((key) => flight.files.includes(key))
}

export function voiceLeft(id: string, voice: Blob) {
  for (const flight of of(id)) if (flight.voice === voice) flight.voice = null
}

export async function whileOut<T>(flight: Flight, post: () => Promise<T>): Promise<T> {
  flight.out = { files: new Set(flight.files), voice: flight.voice }
  try {
    return await post()
  } finally {
    flight.out = null
  }
}

export function fileIsOut(id: string, key: string): boolean {
  return of(id).some((flight) => flight.out?.files.has(key))
}

export function rowIsOut(id: string): boolean {
  return of(id).some((flight) => flight.out && flight.out.files.size > 0)
}

export function voiceIsOut(id: string, voice: Blob | undefined): boolean {
  return !!voice && of(id).some((flight) => flight.out?.voice === voice)
}

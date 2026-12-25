import { uploadInTime } from '@/infra/api'
import { peaksQuery } from '@/infra/chat-audio'
import { LATE_OK } from '@/infra/late-answer'

export interface Uploaded {
  id: string
}

function human(token: string | undefined): Record<string, string> {
  return token ? { 'x-turnstile-token': token } : {}
}

export function uploadImage(image: Blob, token?: string): Promise<Uploaded> {
  return uploadInTime<Uploaded>('/api/board-images', image, human(token))
}

export function uploadAudio(audio: Blob, peaks: readonly number[] | undefined, token?: string): Promise<Uploaded> {
  return uploadInTime<Uploaded>(`/api/board-audio${peaksQuery(peaks)}`, audio, human(token))
}

export function uploadFile(file: File, token?: string, onProgress?: (sent: number) => void, gone?: AbortSignal): Promise<Uploaded> {
  return uploadInTime<Uploaded>(`/api/board-files?name=${encodeURIComponent(file.name)}`, file, { ...human(token), ...LATE_OK }, onProgress, gone)
}

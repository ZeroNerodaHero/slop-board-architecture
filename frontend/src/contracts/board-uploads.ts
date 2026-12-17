import type { PostFile } from '@/contracts/model'
import { request } from '@/infra/api'
import { peaksQuery } from '@/infra/chat-audio'

export interface UploadedImage {
  id: string
  aspect?: number
}

export interface UploadedAudio {
  id: string
  durationMs: number
  peaks?: number[]
}

function human(token: string | undefined): { headers: Record<string, string> } {
  return { headers: token ? { 'x-turnstile-token': token } : {} }
}

export function uploadImage(image: Blob, token?: string): Promise<UploadedImage> {
  return request<UploadedImage>('POST', '/api/board-images', image, human(token))
}

export function uploadAudio(audio: Blob, peaks: readonly number[] | undefined, token?: string): Promise<UploadedAudio> {
  return request<UploadedAudio>('POST', `/api/board-audio${peaksQuery(peaks)}`, audio, human(token))
}

export function uploadFile(file: File, token?: string): Promise<PostFile> {
  return request<PostFile>('POST', `/api/board-files?name=${encodeURIComponent(file.name)}`, file, human(token))
}

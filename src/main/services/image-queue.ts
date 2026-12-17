/// <reference types="electron-vite/node" />
import type { Worker } from 'node:worker_threads'
import type { AppErrorPayload } from '../../shared/types'
import { AppError } from './errors'
import type { ImageJobs } from './image-jobs'
import createImageWorker from './image-worker?nodeWorker'

interface ImageWorker {
  thread: Worker
  idleTimer?: NodeJS.Timeout
  rejectActive?: () => void
}

let worker: ImageWorker | undefined
let tail = Promise.resolve()
let generation = 0

function workerError(): AppError {
  return new AppError('WORKER_FAILED', '图片处理组件已停止，请重试。原图未修改。')
}

function retire(current: ImageWorker, exited = false): void {
  if (current !== worker) return
  worker = undefined
  clearTimeout(current.idleTimer)
  current.rejectActive?.()
  if (!exited) void current.thread.terminate()
}

function acquire(): ImageWorker {
  if (worker) {
    clearTimeout(worker.idleTimer)
    worker.idleTimer = undefined
    return worker
  }
  const current: ImageWorker = { thread: createImageWorker({ name: 'ezqr-images' }) }
  // A thread may also stop between requests. Ignore the late exit of a retired
  // thread after the queue has already started its replacement.
  current.thread.on('error', () => retire(current))
  current.thread.once('exit', () => retire(current, true))
  worker = current
  return current
}

// The IPC guards admit only one request per workspace. Serialize pixel-heavy work
// across those workspaces, keeping one warm WASM instance for subsequent scans.
export function runImageJob<K extends keyof ImageJobs>(
  kind: K, input: ImageJobs[K]['input'], progress?: (message: string) => void
): Promise<ImageJobs[K]['output']> {
  const scheduled = generation
  const result = tail.then(() => new Promise<ImageJobs[K]['output']>((resolve, reject) => {
    if (scheduled !== generation) throw workerError()
    const current = acquire()
    const cleanup = (): void => {
      clearTimeout(timeout)
      current.thread.off('message', receive)
      current.rejectActive = undefined
    }
    current.rejectActive = () => {
      cleanup()
      reject(workerError())
    }
    const receive = (message: { progress?: string; error?: AppErrorPayload; result: ImageJobs[K]['output'] }): void => {
      if (message.progress) {
        progress?.(message.progress)
        return
      }
      cleanup()
      // Limit retention of large WASM heaps after an editing session.
      current.idleTimer = setTimeout(() => retire(current), 90_000)
      current.idleTimer.unref()
      if (message.error) reject(new AppError(message.error.code, message.error.message))
      else resolve(message.result)
    }
    const timeout = setTimeout(() => retire(current), 60_000)
    current.thread.on('message', receive)
    try {
      current.thread.postMessage({ kind, input })
    } catch {
      retire(current)
    }
  }))
  tail = result.then(() => undefined, () => undefined)
  return result
}

export function stopImageWorker(): void {
  generation++
  if (worker) retire(worker)
}

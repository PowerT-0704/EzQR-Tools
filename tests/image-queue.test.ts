import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runImageJob, stopImageWorker } from '../src/main/services/image-queue'

const createWorker = vi.hoisted(() => vi.fn())
vi.mock('../src/main/services/image-worker?nodeWorker', () => ({ default: createWorker }))

class TestWorker extends EventEmitter {
  postMessage = vi.fn()
  terminate = vi.fn().mockResolvedValue(0)
}

function scan(progress?: (message: string) => void) {
  return runImageJob('scan', { bytes: new Uint8Array([1]) }, progress)
}

const result = { targets: [], width: 100, height: 100, index: 0 }

describe('image worker lifecycle', () => {
  let first: TestWorker
  let second: TestWorker

  beforeEach(() => {
    vi.useFakeTimers()
    first = new TestWorker()
    second = new TestWorker()
    createWorker.mockReset().mockReturnValueOnce(first).mockReturnValueOnce(second)
  })

  afterEach(() => {
    stopImageWorker()
    vi.useRealTimers()
  })

  it('resets the idle deadline on reuse, keeps a busy thread alive and releases it after 90 seconds', async () => {
    const progress = vi.fn()
    const one = scan(progress)
    await vi.advanceTimersByTimeAsync(0)
    first.emit('message', { progress: '正在处理' })
    expect(progress).toHaveBeenCalledWith('正在处理')
    first.emit('message', { result })
    await expect(one).resolves.toEqual(result)
    await vi.advanceTimersByTimeAsync(89_999)
    const two = scan()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(first.terminate).not.toHaveBeenCalled()
    expect(first.postMessage).toHaveBeenCalledTimes(2)
    first.emit('message', { result })
    await expect(two).resolves.toEqual(result)
    await vi.advanceTimersByTimeAsync(89_999)
    expect(first.terminate).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(first.terminate).toHaveBeenCalledTimes(1)
    const three = scan()
    await vi.advanceTimersByTimeAsync(0)
    first.emit('exit', 1)
    second.emit('message', { result })
    await expect(three).resolves.toEqual(result)
    expect(createWorker).toHaveBeenCalledTimes(2)
  })

  it.each(['exit', 'error'])('recovers from idle %s without waiting for the task timeout', async (event) => {
    const pending = scan()
    await vi.advanceTimersByTimeAsync(0)
    first.emit('message', { result })
    await pending
    first.emit(event, event === 'exit' ? 0 : new Error('worker stopped'))
    const next = scan()
    await vi.advanceTimersByTimeAsync(0)
    expect(second.postMessage).toHaveBeenCalledTimes(1)
    second.emit('message', { result })
    await expect(next).resolves.toEqual(result)
  })

  it.each(['exit', 'error', 'timeout'])('rejects only the active job after %s and releases the queue', async (event) => {
    const failed = expect(scan()).rejects.toMatchObject({ code: 'WORKER_FAILED' })
    const next = scan()
    await vi.advanceTimersByTimeAsync(0)
    expect(first.postMessage).toHaveBeenCalledTimes(1)
    if (event === 'timeout') await vi.advanceTimersByTimeAsync(60_000)
    else first.emit(event, event === 'exit' ? 1 : new Error('worker stopped'))
    await failed
    await vi.advanceTimersByTimeAsync(0)
    expect(first.listenerCount('message')).toBe(0)
    expect(second.postMessage).toHaveBeenCalledTimes(1)
    first.emit('message', { error: { code: 'OLD_RESULT', message: 'expired' } })
    second.emit('message', { result })
    await expect(next).resolves.toEqual(result)
  })

  it('keeps a healthy worker after an invalid input and rejects active and queued jobs on shutdown', async () => {
    const invalid = expect(scan()).rejects.toMatchObject({ code: 'INVALID_IMAGE' })
    await vi.advanceTimersByTimeAsync(0)
    first.emit('message', { error: { code: 'INVALID_IMAGE', message: '图片无效' } })
    await invalid
    const active = expect(scan()).rejects.toMatchObject({ code: 'WORKER_FAILED' })
    const queued = expect(scan()).rejects.toMatchObject({ code: 'WORKER_FAILED' })
    await vi.advanceTimersByTimeAsync(0)
    stopImageWorker()
    await Promise.all([active, queued])
    expect(first.terminate).toHaveBeenCalledTimes(1)
    expect(createWorker).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

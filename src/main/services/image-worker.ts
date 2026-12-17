import { parentPort } from 'node:worker_threads'
import { AppError, messageFromError } from './errors'
import { processImage, type JobRequest } from './image-jobs'

const port = parentPort!
port.on('message', async (job: JobRequest) => {
  try {
    const result = await processImage(job, (progress) => port.postMessage({ progress }))
    port.postMessage({ result })
  } catch (error) {
    port.postMessage({ error: error instanceof AppError
      ? error.toPayload()
      : { code: 'IMAGE_PROCESSING', message: messageFromError(error) } })
  }
})

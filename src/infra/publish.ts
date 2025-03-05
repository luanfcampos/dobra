import { traceHeaders } from './telemetry.ts'
import type { ConfirmChannel, Message } from 'amqplib'
import { randomUUID } from 'node:crypto'

export interface Task {
  eventId: string
  endpointId: string
}

export type Publish = (queue: string, task: Task) => Promise<void>

export function publisher(channel: ConfirmChannel, timeout = 5000): Publish {
  return (queue, task) => publishPayload(channel, queue, task, timeout)
}

export function publishPayload(channel: ConfirmChannel, queue: string, payload: object, timeout = 5000) {
  return new Promise<void>((resolve, reject) => {
    const messageId = randomUUID()
    const timer = setTimeout(() => finish(new Error('Publisher confirm timed out')), timeout)
    function returned(message: Message) {
      if (message.properties.messageId === messageId) finish(new Error('Unroutable publication'))
    }
    function closed() {
      finish(new Error('Channel closed before confirm'))
    }
    function finish(error?: unknown) {
      clearTimeout(timer)
      channel.off('return', returned)
      channel.off('close', closed)
      if (error) reject(error)
      else resolve()
    }
    channel.on('return', returned).once('close', closed)
    try {
      channel.sendToQueue(queue, Buffer.from(JSON.stringify(payload)), {
        mandatory: true, persistent: true, contentType: 'application/json', messageId, headers: traceHeaders(),
      }, finish)
    } catch (error) {
      finish(error)
    }
  })
}

import { RabbitMQContainer } from '@testcontainers/rabbitmq'
import type { TestContext } from 'node:test'
import { password } from './postgres.ts'
import { openBroker } from '../src/infra/rabbit.ts'

class LocalRabbit extends RabbitMQContainer {
  constructor(secret: string) {
    super('rabbitmq@sha256:972a5a2d970bd89f1bf25fb14ad1594df43a4f9b97b31aae6de37a3f2a7c25f4')
    this.exposedPorts = [5672]
    this.hostConfig.PortBindings = { '5672/tcp': [{ HostIp: '127.0.0.1', HostPort: '' }] }
    this.withEnvironment({ RABBITMQ_DEFAULT_USER: 'dobra', RABBITMQ_DEFAULT_PASS: secret })
      .withStartupTimeout(90000)
  }
}

export async function rabbit(t: TestContext) {
  const secret = password()
  const container = await new LocalRabbit(secret).start()
  const url = new URL(container.getAmqpUrl())
  url.username = 'dobra'
  url.password = secret
  const broker = await openBroker(url.href).catch(async error => {
    await container.stop()
    throw error
  })
  t.after(async () => {
    await broker.connection.close().catch(() => {})
    await container.stop()
  })
  return { ...broker, url: url.href, container }
}

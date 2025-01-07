import { randomBytes } from 'node:crypto'
import { PostgreSqlContainer } from '@testcontainers/postgresql'

// Ryuk publishes a wildcard port. This suite stops its own container in t.after.
process.env.TESTCONTAINERS_RYUK_DISABLED = 'true'

const image = 'postgres@sha256:888402a8cd6075c5dc83a31f58287f13306c318eaad016661ed12e076f3e6341'
export const password = () => randomBytes(32).toString('hex')

export class LocalPostgres extends PostgreSqlContainer {
  constructor() {
    super(image)
    this.hostConfig.PortBindings = { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '' }] }
  }
}

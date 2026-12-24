import { connect } from '../../src/db.ts'
import { openBroker } from '../../src/infra/rabbit.ts'
import { publisher } from '../../src/infra/publish.ts'
import { createDeposit } from '../../src/modules/transfers/create-transfer.ts'
import { routeBatch } from '../../src/modules/outbox/route.ts'
import { publishNext } from '../../src/modules/outbox/relay.ts'

process.once('message', async (input: {
  databaseUrl: string, url: string, client: string, accountId: string, pause: boolean
}) => {
  const db = connect(input.databaseUrl)
  const broker = await openBroker(input.url)
  const receipt = await createDeposit(db, input.client, 'recover', { accountId: input.accountId, amountCents: 900 })
  if (input.pause) {
    process.send!({ id: receipt.id })
    await new Promise(resolve => process.once('message', resolve))
  }
  await routeBatch(db)
  await publishNext(db, publisher(broker.channel))
  await broker.connection.close()
  await db.destroy()
  process.send!({ id: receipt.id })
  process.disconnect?.()
})

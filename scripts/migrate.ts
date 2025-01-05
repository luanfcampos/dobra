import { z } from 'zod'
import { provision } from './provision.ts'

const env = z.object({
  ADMIN_URL: z.string().url(),
  MIGRATION_PASSWORD: z.string().min(32),
  APP_PASSWORD: z.string().min(32),
}).parse(process.env)

await provision(env.ADMIN_URL, env.MIGRATION_PASSWORD, env.APP_PASSWORD)

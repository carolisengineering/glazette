import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getPlatformProxy } from 'wrangler'
import type { Env } from '../env'
import { createSession } from '../sessions'

const root = resolve(__dirname, '../..')

export async function makeTestEnv(): Promise<{
  env: Env
  dispose(): Promise<void>
}> {
  // A fresh checkout has no dist/ until the first build, and the assets
  // directory named in wrangler.jsonc must exist for the proxy to start.
  mkdirSync(resolve(root, 'dist'), { recursive: true })
  const proxy = await getPlatformProxy<Env>({
    configPath: resolve(root, 'wrangler.jsonc'),
    persist: false,
  })
  const dir = resolve(root, 'migrations')
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  for (const f of files) {
    // Drop "--" comments, then run the file statement by statement.
    // (Production uses `wrangler d1 migrations apply`, which does this itself.)
    const statements = readFileSync(resolve(dir, f), 'utf8')
      .replace(/--.*$/gm, '')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
    if (statements.length > 0) {
      await proxy.env.DB.batch(statements.map((s) => proxy.env.DB.prepare(s)))
    }
  }
  const env: Env = {
    ...proxy.env,
    BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-0123',
    APP_ORIGIN: 'http://localhost',
    POSTHOG_HOST: 'https://us.i.posthog.com',
  }
  return { env, dispose: () => proxy.dispose() }
}

// Inserts a user and a session for them; returns the session token.
export async function addUser(
  env: Env,
  id: string,
  email: string,
): Promise<string> {
  await env.DB.prepare(
    'INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)',
  )
    .bind(id, email, Date.now())
    .run()
  return createSession(env.DB, id, Date.now())
}

export const sessionCookie = (token: string): string =>
  `__Host-session_token=${token}`

// A request made in Node has a body stream of unknown length, which R2 refuses
// (a real Worker request has a known length). Hand R2 the bytes instead; its
// checksum check is still the real one.
export function bufferedBucket(bucket: R2Bucket): R2Bucket {
  return {
    put: async (key: string, value: unknown, options: R2PutOptions) =>
      bucket.put(
        key,
        value instanceof ReadableStream
          ? await new Response(value).arrayBuffer()
          : (value as ArrayBuffer | null),
        options,
      ),
    get: (key: string) => bucket.get(key),
    head: (key: string) => bucket.head(key),
    delete: (keys: string | string[]) => bucket.delete(keys),
  } as unknown as R2Bucket
}

export const sha = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')

// Bytes that start like a JPEG, made different by the seed.
export function jpegBytes(seed: number, length = 64): Uint8Array {
  const bytes = new Uint8Array(length)
  bytes.fill(seed)
  bytes.set([0xff, 0xd8, 0xff])
  return bytes
}

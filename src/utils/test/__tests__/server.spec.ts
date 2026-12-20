import { ScriptedHttpServer } from '../server'

describe('ScriptedHttpServer', () => {
  const server = new ScriptedHttpServer()

  beforeAll(async () => {
    await server.start()
  })

  afterAll(async () => {
    await server.close()
  })

  beforeEach(() => {
    server.reset()
  })

  it('should return the configured response', async () => {
    server.replyWith({
      status: 201,
      body: { success: true }
    })

    const response = await fetch(`${server.url}/resource`)

    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ success: true })

    expect(server.attempts).toHaveLength(1)
  })
})

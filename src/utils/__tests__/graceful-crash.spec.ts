/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/README.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import type { INestApplication } from '@nestjs/common'

import type { ILoggerAdapter } from '@/infra/logger/adapter'
import { MockInfraUtils, MockUtils } from '@/utils/test/mock'
import { TestUtils } from '@/utils/test/utils'

import { GracefulCrashUtils } from '../graceful-crash'

describe(GracefulCrashUtils.name, () => {
  const error = TestUtils.thirdPartyError('boom')
  const flushDelayMs = 100
  const shutdownTimeoutMs = 5000

  let app: INestApplication
  let logger: ILoggerAdapter
  let gracefulCrash: GracefulCrashUtils
  let exit: jest.SpyInstance
  let consoleError: jest.SpyInstance

  // keeps the shutdown pending, as an app that hangs while closing
  const hangOnClose = () => {
    app.close = TestUtils.mockImplementation<Promise<void>>(() => new Promise<void>(() => undefined))
  }

  beforeEach(() => {
    jest.useFakeTimers()
    exit = TestUtils.spyOn(process, 'exit').mockImplementation(TestUtils.mockImplementation<never>())
    consoleError = TestUtils.spyOn(console, 'error').mockImplementation(TestUtils.mockImplementation())
    app = MockUtils.Mock<INestApplication>()
    app.close = TestUtils.mockResolvedValue<void>()
    logger = MockInfraUtils.Logger()
    gracefulCrash = new GracefulCrashUtils()
  })

  afterEach(() => {
    jest.clearAllTimers()
    jest.useRealTimers()
    TestUtils.restoreMocks()
  })

  describe('register', () => {
    test.each(['uncaughtException', 'unhandledRejection'])('when registering, should listen to %s', (event) => {
      const on = TestUtils.spyOn(process, 'on').mockImplementation(TestUtils.mockReturnValue<NodeJS.Process>(process))

      gracefulCrash.register()

      expect(on).toHaveBeenCalledWith(event, gracefulCrash.handle)
    })

    test('when registering, should return the same instance', () => {
      TestUtils.spyOn(process, 'on').mockImplementation(TestUtils.mockReturnValue<NodeJS.Process>(process))

      expect(gracefulCrash.register()).toBe(gracefulCrash)
    })
  })

  describe('handle', () => {
    test('when an error is handled, should log it before closing the app', async () => {
      gracefulCrash.attach(app, logger)

      await gracefulCrash.handle(error)

      expect(logger.error).toHaveBeenCalledWith(error)
      expect(jest.mocked(logger.error).mock.invocationCallOrder[0]).toBeLessThan(
        jest.mocked(app.close).mock.invocationCallOrder[0]
      )
    })

    test('when the app closes, should exit only after the log flush delay', async () => {
      gracefulCrash.attach(app, logger)

      await gracefulCrash.handle(error)

      jest.advanceTimersByTime(flushDelayMs - 1)
      expect(exit).not.toHaveBeenCalled()
      jest.advanceTimersByTime(1)
      expect(exit).toHaveBeenCalledWith(1)
    })

    test('when the app closes in time, should cancel the forced exit', async () => {
      gracefulCrash.attach(app, logger)

      await gracefulCrash.handle(error)
      jest.advanceTimersByTime(shutdownTimeoutMs)

      expect(exit).toHaveBeenCalledTimes(1)
    })

    test('when closing the app hangs, should force the exit after the shutdown timeout', () => {
      hangOnClose()
      gracefulCrash.attach(app, logger)

      void gracefulCrash.handle(error)

      jest.advanceTimersByTime(shutdownTimeoutMs - 1)
      expect(exit).not.toHaveBeenCalled()
      jest.advanceTimersByTime(1)
      expect(exit).toHaveBeenCalledWith(1)
    })

    test('when closing the app fails, should log the failure and exit', async () => {
      const closeError = TestUtils.thirdPartyError('close failed')
      app.close = TestUtils.mockRejectedValue<void>(closeError)
      gracefulCrash.attach(app, logger)

      await gracefulCrash.handle(error)
      jest.advanceTimersByTime(flushDelayMs)

      expect(logger.error).toHaveBeenLastCalledWith(closeError)
      expect(exit).toHaveBeenCalledWith(1)
    })

    test('when another error arrives during shutdown, should only log it', async () => {
      const secondError = TestUtils.thirdPartyError('second')
      hangOnClose()
      gracefulCrash.attach(app, logger)

      void gracefulCrash.handle(error)
      await gracefulCrash.handle(secondError)
      jest.advanceTimersByTime(shutdownTimeoutMs)

      expect(logger.error).toHaveBeenLastCalledWith(secondError)
      expect(app.close).toHaveBeenCalledTimes(1)
      expect(exit).toHaveBeenCalledTimes(1)
    })

    test('when nothing is attached, should log to the console and exit', async () => {
      await gracefulCrash.handle(error)
      jest.advanceTimersByTime(flushDelayMs)

      expect(consoleError).toHaveBeenCalledWith(error)
      expect(exit).toHaveBeenCalledWith(1)
    })

    test('when the logger throws, should log to the console and keep shutting down', async () => {
      const logError = TestUtils.thirdPartyError('logger down')
      logger.error = TestUtils.mockImplementation(() => {
        throw logError
      })
      gracefulCrash.attach(app, logger)

      await gracefulCrash.handle(error)
      jest.advanceTimersByTime(flushDelayMs)

      expect(consoleError).toHaveBeenCalledWith(error, logError)
      expect(app.close).toHaveBeenCalledTimes(1)
      expect(exit).toHaveBeenCalledWith(1)
    })

    test.each(['text', undefined, null, { code: 42 }])(
      'when the reason is not an Error (%p), should log it unchanged',
      async (reason) => {
        gracefulCrash.attach(app, logger)

        await gracefulCrash.handle(reason)

        expect(logger.error).toHaveBeenCalledWith(reason)
      }
    )
  })
})

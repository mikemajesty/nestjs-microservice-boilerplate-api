/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/migration.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/README.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { Db } from 'mongodb'
import { Long } from 'mongodb'

import { TestUtils } from '@/utils/test'
import { TestMongoContainer } from '@/utils/test/e2e'

import { CreateFencingTokenSequence } from '../migrations/20261205044352767_createFencingTokenSequence'

const COLLECTION_NAME = 'fencing_counters'
const COUNTER_ID = 'global'

describe(CreateFencingTokenSequence.name, () => {
  const mongo = new TestMongoContainer('fencing_token_migration_test')
  const migration = new CreateFencingTokenSequence()
  let db: Db

  beforeAll(async () => {
    await mongo.start()

    const database = mongo.getConnection().db
    if (!database) throw TestUtils.thirdPartyError('Expected the MongoDB test database to be available')

    db = database
  })

  afterEach(async () => {
    if (!db) return
    if (await db.listCollections({ name: COLLECTION_NAME }).hasNext()) {
      await db.dropCollection(COLLECTION_NAME)
    }
  })

  afterAll(async () => {
    await mongo.close()
  })

  test('when applied, should create the singleton counter as a BSON Long', async () => {
    await migration.up(db)

    const counter = await db
      .collection<{ _id: string; value: Long }>(COLLECTION_NAME)
      .findOne({ _id: COUNTER_ID }, { promoteLongs: false })

    expect(counter).toEqual({ _id: COUNTER_ID, value: Long.fromInt(0) })
  })

  test('when applied more than once, should preserve the current counter value', async () => {
    await migration.up(db)
    await db
      .collection<{ _id: string; value: Long }>(COLLECTION_NAME)
      .updateOne({ _id: COUNTER_ID }, { $inc: { value: Long.fromInt(5) } })

    await migration.up(db)

    const counter = await db
      .collection<{ _id: string; value: Long }>(COLLECTION_NAME)
      .findOne({ _id: COUNTER_ID }, { promoteLongs: false })

    expect(counter?.value.toString()).toBe('5')
  })

  test('when rolled back, should drop the counter collection', async () => {
    await migration.up(db)

    await migration.down(db)

    await expect(db.listCollections({ name: COLLECTION_NAME }).hasNext()).resolves.toBe(false)
  })
})

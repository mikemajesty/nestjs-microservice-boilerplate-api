import { MigrationInterface, QueryRunner } from 'typeorm'

export class CreateIdempotenciesTable1795471709261 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "idempotencies" (
        "id" UUID NOT NULL,
        "scope" VARCHAR(20) NOT NULL,
        "namespace" VARCHAR(255) NOT NULL,
        "key" VARCHAR(255) NOT NULL,
        "owner" UUID NOT NULL,
        "fingerprint" VARCHAR(64) NOT NULL,
        "status" VARCHAR(20) NOT NULL,
        "response_status" INTEGER,
        "response_body" JSONB,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "expires_at" TIMESTAMPTZ NOT NULL,

        CONSTRAINT "pk_idempotencies"
          PRIMARY KEY ("id"),

        CONSTRAINT "uq_idempotencies_scope_namespace_key"
          UNIQUE ("scope", "namespace", "key"),

        CONSTRAINT "ck_idempotencies_scope"
          CHECK ("scope" IN ('HTTP', 'EVENT')),

        CONSTRAINT "ck_idempotencies_status"
          CHECK ("status" IN ('PROCESSING', 'COMPLETED', 'FAILED')),

        CONSTRAINT "ck_idempotencies_fingerprint"
          CHECK (length("fingerprint") = 64),

        CONSTRAINT "ck_idempotencies_response_status"
          CHECK (
            "response_status" IS NULL
            OR "response_status" BETWEEN 100 AND 599
          ),

        CONSTRAINT "ck_idempotencies_completed_response"
          CHECK (
            "status" <> 'COMPLETED'
            OR (
              "response_status" IS NOT NULL
              AND "response_body" IS NOT NULL
            )
          )
      )
    `)

    await queryRunner.query(`
      CREATE INDEX "idx_idempotencies_expires_at"
      ON "idempotencies" ("expires_at")
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS "idempotencies"
    `)
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

// Summary:
// - table for listing uploads
export class ListingAssets_1795965106937 implements MigrationInterface {
  name = 'ListingAssets_1795965106937';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            CREATE TABLE "listing_assets" (
                "id" uuid NOT NULL DEFAULT uuidv7(),
                "listing_id" uuid NOT NULL,
                "key" text NOT NULL,
                "content_type" text NOT NULL,
                "upload_status" text NOT NULL DEFAULT 'pending',
                "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                CONSTRAINT "CHK_5f0f087e183e47d473e41f304e" CHECK ("upload_status" IN ('pending', 'completed')),
                CONSTRAINT "PK_f1ce1cd530b0014588cfa1ebcde" PRIMARY KEY ("id")
            )
        `);
    await queryRunner.query(`
            CREATE UNIQUE INDEX "IDX_ee215e0c9bdef9550c7858ca60" ON "listing_assets" ("key")
        `);
    await queryRunner.query(`
            ALTER TABLE "listing_assets"
            ADD CONSTRAINT "FK_df4c7c732a462955144d9cb22ab" FOREIGN KEY ("listing_id") REFERENCES "listings"("listing_id") ON DELETE CASCADE ON UPDATE NO ACTION
        `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            ALTER TABLE "listing_assets" DROP CONSTRAINT "FK_df4c7c732a462955144d9cb22ab"
        `);
    await queryRunner.query(`
            DROP INDEX "public"."IDX_ee215e0c9bdef9550c7858ca60"
        `);
    await queryRunner.query(`
            DROP TABLE "listing_assets"
        `);
  }
}

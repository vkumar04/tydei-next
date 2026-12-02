DELETE FROM "member"
WHERE "id" IN (
  SELECT "id" FROM (
    SELECT "id", ROW_NUMBER() OVER (
      PARTITION BY "userId"
      ORDER BY "createdAt" ASC, "id" ASC
    ) AS rn
    FROM "member"
  ) ranked
  WHERE ranked.rn > 1
);

DROP INDEX IF EXISTS "member_userId_idx";

CREATE UNIQUE INDEX "member_userId_key" ON "member"("userId");

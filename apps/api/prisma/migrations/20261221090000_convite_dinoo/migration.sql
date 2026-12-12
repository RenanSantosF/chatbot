-- Ativação do Bellis pelo painel do Dinoo, para quem já tem conta aqui.
CREATE TABLE "convites_dinoo" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "apiKeyEncrypted" TEXT NOT NULL,
    "storeName" TEXT,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "usadoEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "convites_dinoo_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "convites_dinoo_tokenHash_key" ON "convites_dinoo"("tokenHash");
CREATE INDEX "convites_dinoo_tenantId_idx" ON "convites_dinoo"("tenantId");

ALTER TABLE "convites_dinoo" ADD CONSTRAINT "convites_dinoo_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

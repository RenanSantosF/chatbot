-- Integração com o sistema de pedidos Dinoo
CREATE TABLE "dinoo_integrations" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "baseUrl" TEXT NOT NULL,
  "apiKeyEncrypted" TEXT NOT NULL,
  "webhookSecretEncrypted" TEXT,
  "storeName" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "dinoo_integrations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "dinoo_integrations_tenantId_key" ON "dinoo_integrations"("tenantId");
ALTER TABLE "dinoo_integrations" ADD CONSTRAINT "dinoo_integrations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

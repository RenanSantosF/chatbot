-- Bellis incluído no plano do Dinoo: o Dinoo cobra, o Bellis libera.
ALTER TABLE "billing_accounts" ADD COLUMN "dinooIncluidoAte" TIMESTAMP(3);
ALTER TABLE "billing_accounts" ADD COLUMN "dinooPlano" TEXT;

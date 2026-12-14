-- Ajustes da plataforma editados pelo dono (preço do plano do Bellis).
CREATE TABLE "configuracoes_da_plataforma" (
    "chave" TEXT NOT NULL,
    "valor" TEXT NOT NULL,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "configuracoes_da_plataforma_pkey" PRIMARY KEY ("chave")
);

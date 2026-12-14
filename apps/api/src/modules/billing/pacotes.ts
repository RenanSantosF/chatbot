import type Stripe from 'stripe';

/**
 * Os pacotes avulsos de respostas de IA à venda.
 *
 * Vêm da variável `STRIPE_PACOTES`, no formato `quantidade:price_id`
 * separados por vírgula — ex.: `1000:price_a,3000:price_b,10000:price_c`.
 * Assim criar, tirar ou mudar o preço de um pacote é mexer no Stripe e numa
 * variável, sem deploy. O preço em si nunca mora aqui: quem cobra é o
 * Stripe, e a tela mostra o valor que ele devolve.
 *
 * Compatível com a configuração antiga: `STRIPE_TOPUP_PRICE_ID` sozinha
 * continua valendo como o pacote de 1.000.
 */

export interface PacoteConfigurado {
  quantidade: number;
  precoId: string;
}

/** Quantas respostas o pacote antigo (de variável única) sempre creditou. */
export const QUANTIDADE_DO_PACOTE_ANTIGO = 1000;

/** Teto de sanidade: um pacote não credita mais que isso (erro de digitação na variável). */
const MAXIMO_POR_PACOTE = 1_000_000;

export function pacotesConfigurados(
  env: Record<string, string | undefined> = process.env,
): PacoteConfigurado[] {
  const pacotes = new Map<number, string>();

  for (const item of (env.STRIPE_PACOTES ?? '').split(',')) {
    const [quantidadeBruta, precoId] = item
      .split(':')
      .map((parte) => parte.trim());
    const quantidade = Number(quantidadeBruta);
    if (
      !precoId?.startsWith('price_') ||
      !Number.isInteger(quantidade) ||
      quantidade <= 0 ||
      quantidade > MAXIMO_POR_PACOTE
    ) {
      continue;
    }
    pacotes.set(quantidade, precoId);
  }

  const antigo = env.STRIPE_TOPUP_PRICE_ID?.trim();
  if (antigo && !pacotes.has(QUANTIDADE_DO_PACOTE_ANTIGO)) {
    pacotes.set(QUANTIDADE_DO_PACOTE_ANTIGO, antigo);
  }

  return [...pacotes.entries()]
    .map(([quantidade, precoId]) => ({ quantidade, precoId }))
    .sort((a, b) => a.quantidade - b.quantidade);
}

/**
 * Quantas respostas creditar por um pagamento avulso confirmado.
 *
 * Lê o que o próprio checkout gravou (`metadata.pacote`). Não confere com a
 * lista atual de propósito: se um pacote saiu da variável depois de pago,
 * quem pagou recebe mesmo assim. Sessão sem a marca (anterior aos pacotes
 * variados) credita o pacote antigo.
 */
export function quantidadePaga(
  metadata: Record<string, string> | null | undefined,
): number {
  const quantidade = Number(metadata?.pacote);
  return Number.isInteger(quantidade) &&
    quantidade > 0 &&
    quantidade <= MAXIMO_POR_PACOTE
    ? quantidade
    : QUANTIDADE_DO_PACOTE_ANTIGO;
}

/** Onde os pacotes editados na tela Plataforma ficam guardados (JSON). */
export const CHAVE_DOS_PACOTES = 'pacotes';

export interface PacoteComPreco {
  quantidade: number;
  centavos: number;
}

/** A régua sugerida (DEPLOY.md), pra tela já abrir preenchida. */
export const PACOTES_SUGERIDOS: PacoteComPreco[] = [
  { quantidade: 1000, centavos: 2990 },
  { quantidade: 3000, centavos: 7990 },
  { quantidade: 10000, centavos: 22990 },
];

/** Lista válida, sem repetidos, em ordem de tamanho; null se não der pra usar. */
export function pacotesValidos(lista: unknown): PacoteComPreco[] | null {
  if (!Array.isArray(lista)) return null;
  const porQuantidade = new Map<number, number>();
  for (const item of lista as Partial<PacoteComPreco>[]) {
    const quantidade = Number(item?.quantidade);
    const centavos = Number(item?.centavos);
    if (
      !Number.isInteger(quantidade) ||
      quantidade <= 0 ||
      quantidade > MAXIMO_POR_PACOTE ||
      !Number.isInteger(centavos) ||
      centavos < 100 ||
      centavos > 10_000_000
    ) {
      return null;
    }
    porQuantidade.set(quantidade, centavos);
  }
  return [...porQuantidade.entries()]
    .map(([quantidade, centavos]) => ({ quantidade, centavos }))
    .sort((a, b) => a.quantidade - b.quantidade);
}

/** Os pacotes que o dono salvou na tela Plataforma (null se nunca salvou). */
export async function pacotesGuardados(client: {
  configuracaoDaPlataforma: {
    findUnique(args: {
      where: { chave: string };
    }): Promise<{ valor: string } | null>;
  };
}): Promise<PacoteComPreco[] | null> {
  const linha = await Promise.resolve()
    .then(() =>
      client.configuracaoDaPlataforma.findUnique({
        where: { chave: CHAVE_DOS_PACOTES },
      }),
    )
    .catch(() => null);
  if (!linha) return null;
  try {
    return pacotesValidos(JSON.parse(linha.valor));
  } catch {
    return null;
  }
}

/** Id fixo do produto dos pacotes no Stripe. */
export const PRODUTO_DOS_PACOTES = 'bellis_pacotes';

const precosEmCache = new Map<string, string>();

/**
 * O preço avulso do pacote no Stripe, achado pela lookup_key do tamanho e
 * do valor ou criado na hora (como o do plano, ver preco-do-plano.ts).
 */
export async function precoDoPacote(
  stripe: Stripe,
  pacote: PacoteComPreco,
): Promise<string> {
  const chave = `bellis-pacote-${pacote.quantidade}-${pacote.centavos}`;
  const emCache = precosEmCache.get(chave);
  if (emCache) return emCache;

  const achados = await stripe.prices.list({
    lookup_keys: [chave],
    active: true,
    limit: 1,
  });
  let id = achados.data[0]?.id;
  if (!id) {
    try {
      await stripe.products.retrieve(PRODUTO_DOS_PACOTES);
    } catch (e) {
      if ((e as { code?: string }).code !== 'resource_missing') throw e;
      await stripe.products.create({
        id: PRODUTO_DOS_PACOTES,
        name: 'Respostas extras de IA',
      });
    }
    id = (
      await stripe.prices.create({
        product: PRODUTO_DOS_PACOTES,
        currency: 'brl',
        unit_amount: pacote.centavos,
        lookup_key: chave,
        nickname: `${pacote.quantidade} respostas extras`,
      })
    ).id;
  }
  precosEmCache.set(chave, id);
  return id;
}

/** Só para os testes. */
export function limparCacheDosPacotes() {
  precosEmCache.clear();
}

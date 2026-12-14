import type Stripe from 'stripe';

/** Onde o preço editado na tela Plataforma fica guardado. */
export const CHAVE_DO_PRECO = 'preco_mensal_centavos';

/** O preço que o dono salvou na tela Plataforma, em centavos (null se nunca salvou). */
export async function centavosGuardados(client: {
  configuracaoDaPlataforma: {
    findUnique(args: {
      where: { chave: string };
    }): Promise<{ valor: string } | null>;
  };
}): Promise<number | null> {
  // Sem a tabela (banco ainda não migrado) vale a variável, sem quebrar.
  const linha = await Promise.resolve()
    .then(() =>
      client.configuracaoDaPlataforma.findUnique({
        where: { chave: CHAVE_DO_PRECO },
      }),
    )
    .catch(() => null);
  const n = Number(linha?.valor);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Id fixo do produto no Stripe: achar de novo sem guardar nada no banco. */
export const PRODUTO_BELLIS = 'bellis_plano';

/** Um preço por valor: trocar o valor cria outro, e o antigo segue valendo pra quem já assina. */
export const chaveDoPreco = (centavos: number) => `bellis-mensal-${centavos}`;

/** `PLANO_PRECO_MENSAL` em reais ("89", "89,90"), em centavos; null se vazio ou inválido. */
export function centavosDoPlano(
  env: NodeJS.ProcessEnv = process.env,
): number | null {
  const bruto = env.PLANO_PRECO_MENSAL?.trim().replace(',', '.');
  if (!bruto) return null;
  const valor = Number(bruto);
  return Number.isFinite(valor) && valor > 0 ? Math.round(valor * 100) : null;
}

const cache = new Map<number, string>();

/**
 * O preço da assinatura no Stripe.
 *
 * O valor vem da tela Plataforma (`guardado`) ou, sem ele, de
 * `PLANO_PRECO_MENSAL`. Com valor, ele manda: o preço é achado pela
 * lookup_key do valor ou criado na hora (e o produto "Bellis" junto, na
 * primeira vez). Mudar o preço é só trocar a variável — como no Dinoo, sem
 * criar preço à mão nem copiar `price_...`.
 *
 * Sem ela, vale o `STRIPE_PRICE_ID` antigo. Sem nenhum dos dois, null.
 */
export async function precoDoPlano(
  stripe: Stripe,
  env: NodeJS.ProcessEnv = process.env,
  guardado: number | null = null,
): Promise<string | null> {
  const centavos = guardado ?? centavosDoPlano(env);
  if (centavos == null) return env.STRIPE_PRICE_ID?.trim() || null;

  const emCache = cache.get(centavos);
  if (emCache) return emCache;

  const chave = chaveDoPreco(centavos);
  const achados = await stripe.prices.list({
    lookup_keys: [chave],
    active: true,
    limit: 1,
  });
  let id = achados.data[0]?.id;
  if (!id) {
    await garantirProduto(stripe);
    const novo = await stripe.prices.create({
      product: PRODUTO_BELLIS,
      currency: 'brl',
      unit_amount: centavos,
      recurring: { interval: 'month' },
      lookup_key: chave,
      nickname: 'Bellis mensal',
    });
    id = novo.id;
  }
  cache.set(centavos, id);
  return id;
}

async function garantirProduto(stripe: Stripe) {
  try {
    await stripe.products.retrieve(PRODUTO_BELLIS);
  } catch (e) {
    if ((e as { code?: string }).code !== 'resource_missing') throw e;
    await stripe.products.create({ id: PRODUTO_BELLIS, name: 'Bellis' });
  }
}

/** Só para os testes. */
export function limparCacheDoPreco() {
  cache.clear();
}

import type Stripe from 'stripe';
import {
  centavosDoPlano,
  centavosGuardados,
  limparCacheDoPreco,
  precoDoPlano,
  PRODUTO_BELLIS,
} from './preco-do-plano';

function stripeFalso(existente?: string, produtoExiste = true) {
  const stripe = {
    prices: {
      list: jest.fn().mockResolvedValue({
        data: existente ? [{ id: existente }] : [],
      }),
      create: jest.fn().mockResolvedValue({ id: 'price_novo' }),
    },
    products: {
      retrieve: produtoExiste
        ? jest.fn().mockResolvedValue({ id: PRODUTO_BELLIS })
        : jest.fn().mockRejectedValue({ code: 'resource_missing' }),
      create: jest.fn().mockResolvedValue({ id: PRODUTO_BELLIS }),
    },
  };
  return stripe;
}

describe('preço do plano do Bellis', () => {
  beforeEach(() => limparCacheDoPreco());

  it('lê reais com vírgula ou ponto', () => {
    expect(centavosDoPlano({ PLANO_PRECO_MENSAL: '89' })).toBe(8900);
    expect(centavosDoPlano({ PLANO_PRECO_MENSAL: '89,90' })).toBe(8990);
    expect(centavosDoPlano({ PLANO_PRECO_MENSAL: 'x' })).toBeNull();
    expect(centavosDoPlano({})).toBeNull();
  });

  it('reaproveita o preço que já existe para o valor', async () => {
    const s = stripeFalso('price_ja');
    const id = await precoDoPlano(s as unknown as Stripe, {
      PLANO_PRECO_MENSAL: '89',
    });
    expect(id).toBe('price_ja');
    expect(s.prices.list).toHaveBeenCalledWith(
      expect.objectContaining({ lookup_keys: ['bellis-mensal-8900'] }),
    );
    expect(s.prices.create).not.toHaveBeenCalled();
  });

  it('cria produto e preço quando o valor é novo', async () => {
    const s = stripeFalso(undefined, false);
    const id = await precoDoPlano(s as unknown as Stripe, {
      PLANO_PRECO_MENSAL: '99,90',
    });
    expect(id).toBe('price_novo');
    expect(s.products.create).toHaveBeenCalledWith({
      id: PRODUTO_BELLIS,
      name: 'Bellis',
    });
    expect(s.prices.create).toHaveBeenCalledWith(
      expect.objectContaining({
        unit_amount: 9990,
        currency: 'brl',
        recurring: { interval: 'month' },
        lookup_key: 'bellis-mensal-9990',
      }),
    );
  });

  it('sem o valor, usa o STRIPE_PRICE_ID antigo', async () => {
    const s = stripeFalso();
    expect(
      await precoDoPlano(s as unknown as Stripe, {
        STRIPE_PRICE_ID: 'price_v',
      }),
    ).toBe('price_v');
    expect(await precoDoPlano(s as unknown as Stripe, {})).toBeNull();
    expect(s.prices.list).not.toHaveBeenCalled();
  });

  it('o preço salvo na tela Plataforma vale mais que a variável', async () => {
    const s = stripeFalso();
    await precoDoPlano(
      s as unknown as Stripe,
      { PLANO_PRECO_MENSAL: '89' },
      4990,
    );
    expect(s.prices.list).toHaveBeenCalledWith(
      expect.objectContaining({ lookup_keys: ['bellis-mensal-4990'] }),
    );
  });

  it('lê o salvo e ignora tabela ausente ou valor estranho', async () => {
    const com = (valor: string | null) => ({
      configuracaoDaPlataforma: {
        findUnique: jest.fn().mockResolvedValue(valor ? { valor } : null),
      },
    });
    expect(await centavosGuardados(com('9990'))).toBe(9990);
    expect(await centavosGuardados(com('abc'))).toBeNull();
    expect(await centavosGuardados(com(null))).toBeNull();
    expect(
      await centavosGuardados({} as Parameters<typeof centavosGuardados>[0]),
    ).toBeNull();
  });
});

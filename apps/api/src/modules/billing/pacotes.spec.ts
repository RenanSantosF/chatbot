import type Stripe from 'stripe';
import {
  limparCacheDosPacotes,
  pacotesConfigurados,
  pacotesGuardados,
  pacotesValidos,
  precoDoPacote,
  quantidadePaga,
} from './pacotes';

describe('pacotes de respostas extras', () => {
  it('lê a lista da variável, em ordem de tamanho', () => {
    expect(
      pacotesConfigurados({
        STRIPE_PACOTES: '10000:price_c, 1000:price_a,3000:price_b',
      }),
    ).toEqual([
      { quantidade: 1000, precoId: 'price_a' },
      { quantidade: 3000, precoId: 'price_b' },
      { quantidade: 10000, precoId: 'price_c' },
    ]);
  });

  it('a variável antiga continua valendo como pacote de 1.000', () => {
    expect(
      pacotesConfigurados({ STRIPE_TOPUP_PRICE_ID: 'price_velho' }),
    ).toEqual([{ quantidade: 1000, precoId: 'price_velho' }]);
    // Se a nova já tem o de 1.000, a antiga não duplica.
    expect(
      pacotesConfigurados({
        STRIPE_PACOTES: '1000:price_novo',
        STRIPE_TOPUP_PRICE_ID: 'price_velho',
      }),
    ).toEqual([{ quantidade: 1000, precoId: 'price_novo' }]);
  });

  it('ignora itens mal escritos em vez de quebrar', () => {
    expect(
      pacotesConfigurados({
        STRIPE_PACOTES: 'mil:price_a,3000:prod_b,,5000:price_c',
      }),
    ).toEqual([{ quantidade: 5000, precoId: 'price_c' }]);
  });

  it('credita o que o checkout gravou; sem marca, o pacote antigo', () => {
    expect(quantidadePaga({ pacote: '3000' })).toBe(3000);
    expect(quantidadePaga({})).toBe(1000);
    expect(quantidadePaga(null)).toBe(1000);
    expect(quantidadePaga({ pacote: 'abc' })).toBe(1000);
  });

  it('pacotes da tela: em ordem, sem repetir, recusando valor inválido', () => {
    expect(
      pacotesValidos([
        { quantidade: 3000, centavos: 7990 },
        { quantidade: 1000, centavos: 2990 },
        { quantidade: 1000, centavos: 3490 },
      ]),
    ).toEqual([
      { quantidade: 1000, centavos: 3490 },
      { quantidade: 3000, centavos: 7990 },
    ]);
    expect(pacotesValidos([{ quantidade: 1000, centavos: 0 }])).toBeNull();
    expect(pacotesValidos('x')).toBeNull();
    expect(pacotesValidos([])).toEqual([]);
  });

  it('lê os pacotes guardados sem quebrar com banco velho ou JSON ruim', async () => {
    const com = (valor: string | null) => ({
      configuracaoDaPlataforma: {
        findUnique: () => Promise.resolve(valor == null ? null : { valor }),
      },
    });
    expect(await pacotesGuardados(com(null))).toBeNull();
    expect(await pacotesGuardados(com('{'))).toBeNull();
    expect(
      await pacotesGuardados(com('[{"quantidade":1000,"centavos":2990}]')),
    ).toEqual([{ quantidade: 1000, centavos: 2990 }]);
    const semTabela = {
      configuracaoDaPlataforma: {
        findUnique: () => {
          throw new Error('relation does not exist');
        },
      },
    };
    expect(await pacotesGuardados(semTabela)).toBeNull();
  });

  it('cria o preço do pacote no Stripe uma vez e depois reaproveita', async () => {
    limparCacheDosPacotes();
    const stripe = {
      prices: {
        list: jest.fn().mockResolvedValue({ data: [] }),
        create: jest.fn().mockResolvedValue({ id: 'price_novo' }),
      },
      products: {
        retrieve: jest.fn().mockRejectedValue({ code: 'resource_missing' }),
        create: jest.fn().mockResolvedValue({}),
      },
    } as unknown as Stripe;
    const pacote = { quantidade: 3000, centavos: 7990 };
    expect(await precoDoPacote(stripe, pacote)).toBe('price_novo');
    expect(await precoDoPacote(stripe, pacote)).toBe('price_novo');
    const s = stripe as unknown as {
      prices: { create: jest.Mock; list: jest.Mock };
      products: { create: jest.Mock };
    };
    expect(s.prices.create).toHaveBeenCalledTimes(1);
    expect(s.prices.create.mock.calls[0][0]).toMatchObject({
      unit_amount: 7990,
      lookup_key: 'bellis-pacote-3000-7990',
      product: 'bellis_pacotes',
    });
    expect(s.prices.create.mock.calls[0][0].recurring).toBeUndefined();
    expect(s.products.create).toHaveBeenCalledWith({
      id: 'bellis_pacotes',
      name: 'Respostas extras de IA',
    });
  });
});

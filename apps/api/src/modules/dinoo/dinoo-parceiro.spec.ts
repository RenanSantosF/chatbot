import { createHmac } from 'node:crypto';
import { chamadaDoDinooValida, lerCodigoDeConexao } from './dinoo-parceiro';

const segredo = 'segredo-de-teste';
const corpo = '{"email":"a@b.com"}';
const agora = 1_800_000_000_000;
const assinar = (carimbo: string, c = corpo, s = segredo) =>
  createHmac('sha256', s).update(`${carimbo}.${c}`).digest('hex');

describe('chamadaDoDinooValida', () => {
  it('aceita a assinatura certa dentro da janela', () => {
    const t = String(agora - 1000);
    expect(chamadaDoDinooValida(corpo, segredo, t, assinar(t), agora)).toBe(
      true,
    );
  });

  it('recusa sem segredo configurado (falha fechada)', () => {
    const t = String(agora);
    expect(chamadaDoDinooValida(corpo, undefined, t, assinar(t), agora)).toBe(
      false,
    );
    expect(chamadaDoDinooValida(corpo, '', t, assinar(t), agora)).toBe(false);
  });

  it('recusa carimbo velho (chamada repetida)', () => {
    const t = String(agora - 10 * 60 * 1000);
    expect(chamadaDoDinooValida(corpo, segredo, t, assinar(t), agora)).toBe(
      false,
    );
  });

  it('recusa corpo alterado e segredo errado', () => {
    const t = String(agora);
    expect(
      chamadaDoDinooValida(
        '{"email":"x@y.com"}',
        segredo,
        t,
        assinar(t),
        agora,
      ),
    ).toBe(false);
    expect(
      chamadaDoDinooValida(
        corpo,
        segredo,
        t,
        assinar(t, corpo, 'outro'),
        agora,
      ),
    ).toBe(false);
  });
});

describe('lerCodigoDeConexao', () => {
  it('lê endereço e chave', () => {
    const codigo =
      'dnc_' +
      Buffer.from(
        JSON.stringify({ u: 'https://api.x.com', k: 'dnk_1' }),
      ).toString('base64url');
    expect(lerCodigoDeConexao(codigo)).toEqual({
      baseUrl: 'https://api.x.com',
      apiKey: 'dnk_1',
    });
  });

  it('chave comum ou lixo não é código', () => {
    expect(lerCodigoDeConexao('dnk_abc')).toBeNull();
    expect(lerCodigoDeConexao('dnc_!!!')).toBeNull();
  });
});

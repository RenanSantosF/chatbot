import { createHmac } from 'node:crypto';
import {
  assinaturaValida,
  finalDoTelefone,
  normalizarUrl,
} from './dinoo-assinatura';

describe('integração Dinoo', () => {
  it('aceita só a assinatura do corpo certo com o segredo certo', () => {
    const corpo = '{"event":"order.notice"}';
    const ass = createHmac('sha256', 'seg').update(corpo).digest('hex');
    expect(assinaturaValida(corpo, 'seg', ass)).toBe(true);
    expect(assinaturaValida(corpo + ' ', 'seg', ass)).toBe(false);
    expect(assinaturaValida(corpo, 'outro', ass)).toBe(false);
    expect(assinaturaValida(corpo, 'seg', undefined)).toBe(false);
  });

  it('casa telefone com e sem 55 e sem o 9', () => {
    expect(finalDoTelefone('5527988887777')).toBe(
      finalDoTelefone('552788887777'),
    );
    expect(finalDoTelefone('(27) 98888-7777')).toBe('88887777');
  });

  it('normaliza o endereço da API', () => {
    expect(normalizarUrl('api.dinoo.com.br/')).toBe('https://api.dinoo.com.br');
    expect(normalizarUrl('http://localhost:3001')).toBe(
      'http://localhost:3001',
    );
  });
});

import { ehCodigoDoDinoo, textoDoCodigo } from './codigo-do-dinoo';

describe('código do Dinoo', () => {
  it('reconhece a própria mensagem e nada além dela', () => {
    expect(ehCodigoDoDinoo(textoDoCodigo('123456'))).toBe(true);
    expect(ehCodigoDoDinoo('Seu pedido *123456* saiu')).toBe(false);
    expect(ehCodigoDoDinoo(undefined)).toBe(false);
  });
});

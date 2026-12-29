import { describe, expect, it } from 'vitest';

import { ItemTela, dataCurta, moeda, quantidade, totalMarcado } from './nota-fiscal.model';

function item(over: Partial<ItemTela>): ItemTela {
  return {
    codigo: '1',
    descricao: 'Café',
    nomeNormalizado: 'cafe',
    quantidade: 1,
    unidade: 'un',
    valorUnitario: 10,
    valorTotal: 10,
    categoria: 'Mercearia',
    codigoBarras: null,
    selecionado: false,
    marcado: true,
    jaNoEstoque: false,
    ...over,
  };
}

describe('nota-fiscal.model', () => {
  it('formata moeda em reais', () => {
    expect(moeda(18.9)).toContain('18,90');
  });

  /** null não pode virar R$ 0,00: a nota não trouxe valor, isso é diferente de zero. */
  it('não inventa zero para valor ausente', () => {
    expect(moeda(null)).toBe('—');
  });

  it('formata quantidade com unidade', () => {
    expect(quantidade(1.2, 'kg')).toBe('1,2 kg');
    expect(quantidade(2, 'un')).toBe('2 un');
  });

  /**
   * O total usa valorTotal da nota, não unitário × quantidade: com desconto
   * por item, a conta refeita aqui divergiria do que a pessoa pagou.
   */
  it('soma só os itens marcados, pelo valor da nota', () => {
    const itens = [
      item({ valorTotal: 10, marcado: true }),
      item({ valorTotal: 5, marcado: false }),
      item({ valorTotal: 2.5, marcado: true }),
    ];

    expect(totalMarcado(itens)).toBe(12.5);
  });

  it('total é zero quando nada está marcado', () => {
    expect(totalMarcado([item({ marcado: false })])).toBe(0);
  });

  it('data inválida não quebra a tela', () => {
    expect(dataCurta(null)).toBe('');
    expect(dataCurta('não é data')).toBe('');
  });
});

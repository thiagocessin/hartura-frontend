// NOVO (WhatsApp): funções puras para compartilhar a lista em texto.
import { ListItem, ShoppingList } from './list.model';

/**
 * Monta o texto da lista no formato que o WhatsApp exibe bem:
 * título em negrito (*texto*) e itens numerados.
 */
export function montarTextoLista(lista: ShoppingList): string {
  // NOVO: título em negrito, usando a sintaxe do WhatsApp.
  const linhas: string[] = [`*${lista.name}*`, ''];

  if (lista.items.length === 0) {
    linhas.push('(lista sem itens)');
  } else {
    lista.items.forEach((item: ListItem, indice: number) => {
      // NOVO: quantidade no formato brasileiro, sem casas decimais desnecessárias.
      const quantidade = Number(item.quantity).toLocaleString('pt-BR', {
        maximumFractionDigits: 2,
      });
      const unidade = item.unit ?? '';

      linhas.push(`${indice + 1}. ${item.name} - ${quantidade} ${unidade}`.trimEnd());
    });
  }

  return linhas.join('\n');
}

/**
 * Abre o WhatsApp com o texto pronto. O usuário escolhe o contato
 * e envia; o app não envia nada sozinho.
 */
export function abrirWhatsApp(texto: string): void {
  const url = `https://wa.me/?text=${encodeURIComponent(texto)}`;

  window.open(url, '_blank', 'noopener,noreferrer');
}
import { UNIDADES_SUGERIDAS } from '../pantry/pantry.model';

/**
 * Interpreta texto livre de lista de compras — do jeito que a pessoa escreve
 * no WhatsApp, uma linha por item.
 *
 * Exemplos aceitos:
 *   "2 leite"            -> { name: 'Leite', quantity: 2,  unit: 'un' }
 *   "arroz 5 kg"         -> { name: 'Arroz', quantity: 5,  unit: 'kg' }
 *   "banana"             -> { name: 'Banana', quantity: 1, unit: 'un' }
 *   "ovos 12"            -> { name: 'Ovos', quantity: 12, unit: 'un' }
 *   "5 kg de arroz"      -> { name: 'Arroz', quantity: 5,  unit: 'kg' }
 *   "farinha 500g"       -> { name: 'Farinha', quantity: 500, unit: 'g' }
 *   "1/2 kg de queijo"   -> { name: 'Queijo', quantity: 0.5, unit: 'kg' }
 *   "- 2 caixas de leite" -> { name: 'Leite', quantity: 2, unit: 'caixa' }
 *
 * Nada aqui toca em estado, API ou rota: é só apresentação.
 */

export interface ItemInterpretado {
  name: string;
  quantity: number;
  unit: string;
}

/** Apelidos (sem acento, minúsculos) -> unidade canônica de UNIDADES_SUGERIDAS. */
const APELIDOS_UNIDADE: Record<string, string> = {
  un: 'un',
  und: 'un',
  unid: 'un',
  unidade: 'un',
  unidades: 'un',
  uni: 'un',

  kg: 'kg',
  kgs: 'kg',
  quilo: 'kg',
  quilos: 'kg',
  kilo: 'kg',
  kilos: 'kg',

  g: 'g',
  gr: 'g',
  grs: 'g',
  grama: 'g',
  gramas: 'g',

  l: 'L',
  lt: 'L',
  lts: 'L',
  litro: 'L',
  litros: 'L',

  ml: 'ml',
  mls: 'ml',
  mililitro: 'ml',
  mililitros: 'ml',

  pacote: 'pacote',
  pacotes: 'pacote',
  pct: 'pacote',
  pcte: 'pacote',
  pac: 'pacote',

  caixa: 'caixa',
  caixas: 'caixa',
  cx: 'caixa',

  maco: 'maço',
  macos: 'maço',

  duzia: 'dúzia',
  duzias: 'dúzia',
  dz: 'dúzia',

  fatia: 'fatia',
  fatias: 'fatia',

  garrafa: 'garrafa',
  garrafas: 'garrafa',
  gar: 'garrafa',

  lata: 'lata',
  latas: 'lata',

  pote: 'pote',
  potes: 'pote',

  rolo: 'rolo',
  rolos: 'rolo',

  saco: 'saco',
  sacos: 'saco',
  sc: 'saco',
};

/** Sem acento, minúsculo, sem espaço extra. Usado só para comparações. */
function normalizar(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/** Primeira letra maiúscula, resto como a pessoa digitou. */
function capitalizar(valor: string): string {
  const texto = valor.trim().replace(/\s+/g, ' ');
  if (!texto) return '';
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** "2", "1,5", "1.5" ou "1/2" -> número. Devolve null se não for número. */
function lerNumero(bruto: string): number | null {
  const limpo = bruto.replace(/\s/g, '').replace(',', '.');
  if (!limpo) return null;

  if (limpo.includes('/')) {
    const [a, b] = limpo.split('/');
    const numerador = Number(a);
    const denominador = Number(b);
    if (!Number.isFinite(numerador) || !Number.isFinite(denominador) || denominador === 0) {
      return null;
    }
    return Number((numerador / denominador).toFixed(2));
  }

  const numero = Number(limpo);
  return Number.isFinite(numero) ? numero : null;
}

/** Lê um token tipo "2", "5kg", "1,5", "1/2", "2un". Null quando não é quantidade. */
function lerToken(token: string): { valor: number; unidade?: string } | null {
  const texto = token.trim();
  if (!texto) return null;

  const partes = texto.match(/^(\d+(?:[.,]\d+)?(?:\/\d+)?)([a-zA-Z]+)?\.?$/);
  if (!partes) return null;

  const valor = lerNumero(partes[1]);
  if (valor === null) return null;

  const sufixo = partes[2];
  if (!sufixo) return { valor };

  const unidade = APELIDOS_UNIDADE[normalizar(sufixo)];
  if (!unidade) return null; // token tipo "2xyz": não é quantidade
  return { valor, unidade };
}

/** Tira "- ", "• ", "* ", "1. ", "1) " do começo da linha. */
function limparLinha(linha: string): string {
  return linha
    .replace(/^[\s\-–—•*·>]+/, '')
    .replace(/^\d+\s*[.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Interpreta UMA linha. Devolve null quando a linha não tem nome
 * (linha vazia, ou só um número solto).
 */
export function interpretarLinha(linha: string): ItemInterpretado | null {
  const texto = limparLinha(linha);
  if (!texto) return null;

  let tokens = texto.split(' ').filter(Boolean);

  // Linha com um único token que é só número ("2"): não vira item.
  if (tokens.length === 1 && lerToken(tokens[0])) return null;

  let quantity: number | null = null;
  let unit: string | null = null;

  // 1) Quantidade no FIM: "arroz 5 kg", "leite 2", "farinha 500g"
  if (tokens.length >= 2) {
    const ultimo = tokens[tokens.length - 1];
    const penultimo = tokens[tokens.length - 2];
    const unidadeSolta = APELIDOS_UNIDADE[normalizar(ultimo)];

    if (unidadeSolta && tokens.length >= 3) {
      const numero = lerToken(penultimo);
      if (numero && numero.unidade === undefined) {
        quantity = numero.valor;
        unit = unidadeSolta;
        tokens = tokens.slice(0, -2);
      }
    }

    if (quantity === null) {
      const numero = lerToken(ultimo);
      if (numero) {
        quantity = numero.valor;
        unit = numero.unidade ?? 'un';
        tokens = tokens.slice(0, -1);
      }
    }
  }

  // 2) Quantidade no INÍCIO: "2 leite", "5 kg de arroz", "2x leite"
  if (quantity === null && tokens.length >= 2) {
    const primeiro = tokens[0];
    const multiplicador = primeiro.match(/^(\d+(?:[.,]\d+)?)x$/i);

    if (multiplicador) {
      quantity = lerNumero(multiplicador[1]);
      unit = 'un';
      tokens = tokens.slice(1);
    } else {
      const numero = lerToken(primeiro);
      if (numero) {
        quantity = numero.valor;
        unit = numero.unidade ?? null;
        tokens = tokens.slice(1);

        if (unit === null) {
          const proximo = tokens[0];
          const alias = proximo ? APELIDOS_UNIDADE[normalizar(proximo)] : undefined;
          if (alias) {
            unit = alias;
            tokens = tokens.slice(1);
          } else {
            unit = 'un';
          }
        }

        // "5 kg de arroz" -> descarta o "de"
        if (tokens[0] && normalizar(tokens[0]) === 'de') tokens = tokens.slice(1);
      }
    }
  }

  const name = capitalizar(tokens.join(' '));
  if (!name) return null;

  return {
    name,
    quantity: quantity && quantity > 0 ? quantity : 1,
    unit: unit && UNIDADES_SUGERIDAS.includes(unit as (typeof UNIDADES_SUGERIDAS)[number]) ? unit : 'un',
  };
}

/**
 * Interpreta o texto inteiro. Cada linha (ou trecho separado por ";")
 * vira um item. Nome repetido soma a quantidade quando a unidade é a mesma.
 */
export function interpretarItens(texto: string): ItemInterpretado[] {
  const itens: ItemInterpretado[] = [];
  const indicePorNome = new Map<string, number>();

  for (const bruta of (texto ?? '').split(/[\n;]+/)) {
    const item = interpretarLinha(bruta);
    if (!item) continue;

    const chave = normalizar(item.name);
    const indice = indicePorNome.get(chave);

    if (indice === undefined) {
      indicePorNome.set(chave, itens.length);
      itens.push(item);
      continue;
    }

    // Mesmo item repetido: soma só quando a unidade bate.
    if (itens[indice].unit === item.unit) {
      itens[indice] = {
        ...itens[indice],
        quantity: Number((itens[indice].quantity + item.quantity).toFixed(2)),
      };
    }
  }

  return itens;
}
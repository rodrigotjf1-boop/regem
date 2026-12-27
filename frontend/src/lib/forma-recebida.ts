import { ehPixTransferido, PIX_TRANSFERIDO } from './pix-transferido';

// A FORMA COM QUE A JANELA DE RECEBER ABRE (ERR-2061, 27/12/2026; protótipo `mockups/regem-caixa-que-bate.html`, FT-1). "Finalizar e
// pagar" abria sempre em Dinheiro: em três noites da loja-piloto, 59 pedidos de cartão, Pix e vale entraram na gaveta como dinheiro, e o
// turno fechou com falta no dinheiro e sobra na maquininha. A janela abre com a forma que o cliente escolheu no pedido; quando o pedido
// não diz qual (o cartão sem crédito ou débito), abre sem nada marcado e o botão espera a escolha.

export type FormaDoCadastro = { id?: string; nome: string; tipo?: string | null; ativo?: boolean; obs?: string | null };

/** Uma forma do pedido na porta, como o servidor a leu (`naPorta`): o grupo, o valor e o que ajuda a reconhecer. */
export type ParteNaPorta = { grupo: string; rotulo: string; valor: number; trocoPara?: number | null; bandeira?: string | null };

/** Sem o cadastro lido, as formas de sempre: a tela não trava o recebimento. */
const PADRAO: FormaDoCadastro[] = [
  { nome: 'Dinheiro', tipo: 'dinheiro' },
  { nome: 'Pix', tipo: 'pix' },
  { nome: 'Cartão de crédito', tipo: 'credito' },
  { nome: 'Cartão de débito', tipo: 'debito' },
];

/** As formas ligadas no cadastro, uma por nome. */
export function formasParaReceber(cadastro: readonly FormaDoCadastro[] | null | undefined): FormaDoCadastro[] {
  const vistas = new Set<string>();
  const ativas = (cadastro ?? []).filter((f) => {
    const nome = String(f?.nome ?? '').trim();
    const chave = nome.toLowerCase();
    if (!nome || f.ativo === false || vistas.has(chave)) return false;
    vistas.add(chave);
    return true;
  });
  return ativas.length ? ativas : PADRAO;
}

const nomeSemAcento = (f: FormaDoCadastro) => f.nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const ehCartaoSemTipo = (f: FormaDoCadastro) => f.tipo === 'outro' && /\bcartao\b/.test(nomeSemAcento(f));
const ehVale = (f: FormaDoCadastro) => f.tipo === 'vr' || (f.tipo === 'outro' && /\bvale\b|voucher|refeicao|alimentacao/.test(nomeSemAcento(f)));
const ehAlimentacao = (f: FormaDoCadastro) => /alimentacao/.test(nomeSemAcento(f));

/** As formas do cadastro que são a do pedido. Vazio = o pedido não diz, ou a loja não tem essa forma. */
export function formasDoGrupo(grupo: string, formas: readonly FormaDoCadastro[]): FormaDoCadastro[] {
  const doTipo = (tipo: string) => formas.filter((f) => f.tipo === tipo);
  switch (grupo) {
    case 'dinheiro':
      return doTipo('dinheiro');
    case 'pix':
      return doTipo('pix');
    case 'credito':
    case 'debito': {
      const exatas = doTipo(grupo);
      return exatas.length ? exatas : formas.filter(ehCartaoSemTipo);
    }
    case 'cartao':
      return formas.filter((f) => f.tipo === 'credito' || f.tipo === 'debito' || ehCartaoSemTipo(f));
    case 'vr':
    case 'va': {
      const vales = formas.filter(ehVale);
      const exatas = vales.filter((f) => ehAlimentacao(f) === (grupo === 'va'));
      return exatas.length ? exatas : vales;
    }
    default:
      return [];
  }
}

/** A forma que abre marcada: a única do cadastro que casa com a do pedido. Mais de uma, ou nenhuma: em branco, e a pessoa escolhe. */
export function formaDoPedido(grupo: string, formas: readonly FormaDoCadastro[]): string {
  const casam = formasDoGrupo(grupo, formas);
  return casam.length === 1 ? casam[0].nome : '';
}

/** A escolhida é outra que não a do pedido? Sem saber a do pedido ("a combinar"), não há com o que comparar. */
export function diferenteDoPedido(grupo: string | null | undefined, escolhida: string, formas: readonly FormaDoCadastro[]): boolean {
  if (!grupo || grupo === 'outro' || !escolhida) return false;
  return !formasDoGrupo(grupo, formas).some((f) => f.nome === escolhida);
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** "Cartão · Visa débito", "Dinheiro, troco para R$ 100,00", "Pix": o que o pedido dizia. */
export function textoDoPedido(p: ParteNaPorta): string {
  const nome = p.grupo === 'pix' ? 'Pix' : p.rotulo;
  const troco = p.grupo === 'dinheiro' && Number(p.trocoPara) > 0 ? `, troco para ${brl(Number(p.trocoPara))}` : '';
  return `${nome}${p.bandeira ? ` · ${p.bandeira}` : ''}${troco}`;
}

/** Como a janela começa: uma forma, ou a divisão que o pedido já trazia (uma linha por forma, com o valor de cada). */
export function comecoDoRecebimento(naPorta: readonly ParteNaPorta[] | null | undefined, cadastro: readonly FormaDoCadastro[], total: number) {
  const partes = (naPorta ?? []).filter((p) => p && Number(p.valor) > 0);
  const linhas = partes.length > 1
    ? partes.map((p) => ({ forma: formaDoPedido(p.grupo, cadastro), valor: Number(p.valor).toFixed(2) }))
    : [{ forma: partes[0] ? formaDoPedido(partes[0].grupo, cadastro) : '', valor: total.toFixed(2) }];
  return { dividir: partes.length > 1, forma: linhas.length === 1 ? linhas[0].forma : '', linhas, grupo: partes.length === 1 ? partes[0].grupo : null };
}

/** A gaveta conta o dinheiro pela palavra "dinheiro", como a loja chamar a forma. As outras vão com o nome do cadastro. */
export function formaParaEnviar(nome: string, formas: readonly FormaDoCadastro[]): string {
  return formas.find((f) => f.nome === nome)?.tipo === 'dinheiro' ? 'dinheiro' : nome;
}

export const ehDinheiro = (nome: string, formas: readonly FormaDoCadastro[]): boolean => formas.find((f) => f.nome === nome)?.tipo === 'dinheiro';

/** A chave do dono que o cliente usa, do cadastro (a observação da forma Pix transferido). */
export const chaveDoDono = (formas: readonly FormaDoCadastro[]): string | null =>
  String(formas.find((f) => f.tipo === PIX_TRANSFERIDO || ehPixTransferido(f.nome))?.obs ?? '').trim() || null;

import { quemPede } from '../envio/envio.textos';
import type { Entrega } from '../quanto-pedir';
import { diaBr, emLista } from '../quanto-pedir.textos';
import { diaComAno } from './diferenca.textos';
import { LIMITE_DO_ATRASO, atrasadas, mediaDoAtraso, type EntregaMedida, type SituacaoDaLicenca, type SituacaoDoFornecedor } from './fornecedor';

// O QUE SE LÊ de cada fornecedor: como ele entrega, a licença e o recado que a loja pode mandar. O atraso traz datas e horas, e nenhuma frase diz
// de quem é a culpa: a loja também demora a abrir a porta.

const limpo = (t: string | null | undefined): string => (t ?? '').replace(/\s+/g, ' ').trim();
const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;

/** "40 min", "1h40", "2h" */
export function duracao(minutos: number): string {
  if (minutos < 60) return `${minutos} min`;
  const [h, m] = [Math.floor(minutos / 60), minutos % 60];
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
}

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** "segunda, quarta e sexta, às 08:00" */
export const combinado = (e: Entrega): string => `${emLista(e.dias.map((d) => DIAS[d]))}${e.entregaAs ? `, às ${e.entregaAs}` : ''}`;

export const SELO_DO_FORNECEDOR: Readonly<Record<SituacaoDoFornecedor, { nome: string; tom: 'warn' | 'gold' | 'ok' }>> = {
  atrasa: { nome: 'Costuma atrasar', tom: 'warn' },
  errado: { nome: 'Entrega errado', tom: 'warn' },
  licenca: { nome: 'Licença pede você', tom: 'gold' },
  ok: { nome: 'Em dia', tom: 'ok' },
};

/** A linha de baixo da lista: `entregou` é se ele já entregou alguma vez, mesmo sem hora para medir. */
export function comoEntrega(o: { entregou: boolean; medidas: readonly EntregaMedida[] }): string {
  if (!o.entregou) return 'Nunca entregou';
  if (!o.medidas.length) return 'Sem hora para medir';
  const a = atrasadas(o.medidas).length;
  return a ? `Atrasou ${a} de ${o.medidas.length}` : o.medidas.length === 1 ? 'No horário na última' : `No horário nas últimas ${o.medidas.length}`;
}

/** Cada entrega da gaveta: "Lançada às 09:50", "1h50 depois" ou "No horário". */
export const entregaPorExtenso = (e: EntregaMedida): { dia: string; hora: string; selo: string; atrasou: boolean } => {
  const atrasou = e.minutos >= LIMITE_DO_ATRASO;
  return { dia: diaBr(e.dia), hora: `Lançada às ${e.hora}`, selo: atrasou ? `${duracao(e.minutos)} depois` : 'No horário', atrasou };
};
export const COMO_CONTO = (e: Entrega | null): string =>
  `${e ? `O combinado é ${combinado(e)}. ` : ''}Conto como atraso a partir de ${LIMITE_DO_ATRASO} minutos. A hora é a de quando a entrega foi lançada aqui, e só conto a lançada no mesmo dia.`;

export type Licenca = { situacao: SituacaoDaLicenca; dias: number | null; validade: string | null };
/** O selo da licença e a linha de baixo. */
export function licencaPorExtenso(l: Licenca): { nome: string; tom: 'neutral' | 'gold' | 'warn' | 'crit' | 'ok'; sub: string } {
  switch (l.situacao) {
    case 'nao_precisa':
      return { nome: 'Não precisa', tom: 'neutral', sub: 'Não é alimento' };
    case 'nao_mandou':
      return { nome: 'Não mandou', tom: 'gold', sub: '' };
    case 'venceu':
      return { nome: 'Venceu', tom: 'crit', sub: `Em ${diaComAno(l.validade as string)}` };
    case 'vence':
      return { nome: l.dias === 0 ? 'Vence hoje' : `Vence em ${plural(l.dias as number, 'dia', 'dias')}`, tom: 'warn', sub: `Em ${diaBr(l.validade as string)}` };
    default:
      return { nome: 'Em dia', tom: 'ok', sub: l.validade ? `Até ${diaComAno(l.validade)}` : 'Sem prazo escrito' };
  }
}

export type NaLista = { nome: string; licenca: Licenca };
/** A faixa das licenças: as que vencem com a data, e as que ninguém mandou. */
export function faixaDasLicencas(pedem: readonly NaLista[]): { titulo: string; texto: string } | null {
  if (!pedem.length) return null;
  const [vence, falta] = [pedem.filter((f) => f.licenca.validade), pedem.filter((f) => !f.licenca.validade)];
  return {
    titulo: plural(pedem.length, 'licença pede você', 'licenças pedem você'),
    texto: [
      ...vence.slice(0, 3).map((f) => `A de ${limpo(f.nome)} ${f.licenca.situacao === 'venceu' ? 'venceu' : 'vence'} em ${diaBr(f.licenca.validade as string)}.`),
      ...(vence.length > 3 ? [`E mais ${vence.length - 3}.`] : []),
      ...(falta.length ? [`${falta.length === 1 ? 'Não mandou' : 'Não mandaram'}: ${emLista(falta.slice(0, 3).map((f) => limpo(f.nome)))}${falta.length > 3 ? ` e mais ${falta.length - 3}` : ''}.`] : []),
    ].join(' '),
  };
}

/** A faixa do alto da gaveta: a primeira coisa que pede alguém. */
export function topoDoFornecedor(o: {
  situacao: SituacaoDoFornecedor;
  medidas: readonly EntregaMedida[];
  /** As que vieram diferentes, e entre quantas. */
  erradas: number;
  de: number;
  licenca: Licenca;
  novo: boolean;
}): { tom: 'warn' | 'gold' | 'ok'; titulo: string; texto: string } {
  const { tom } = SELO_DO_FORNECEDOR[o.situacao];
  switch (o.situacao) {
    case 'atrasa':
      return {
        tom,
        titulo: `Atrasou ${atrasadas(o.medidas).length} das últimas ${o.medidas.length} entregas`,
        texto: `Em média, ${duracao(mediaDoAtraso(o.medidas))}. Só conto o que foi lançado no mesmo dia.`,
      };
    case 'errado':
      return { tom, titulo: `${o.erradas} das últimas ${o.de} entregas vieram diferentes da nota`, texto: 'Cada uma está em Estoque › Recebimento › Diferenças, com a prova.' };
    case 'licenca':
      return {
        tom,
        titulo:
          o.licenca.situacao === 'nao_mandou'
            ? 'Falta a licença sanitária'
            : `A licença ${o.licenca.situacao === 'venceu' ? 'venceu' : 'vence'} em ${diaBr(o.licenca.validade as string)}`,
        texto: o.novo ? 'Nunca vendeu para você. O primeiro pedido pede o PIN.' : 'Avisa, e não trava a compra.',
      };
    default:
      return { tom, titulo: 'Em dia', texto: 'Nada pede você neste fornecedor.' };
  }
}

/** A regra da licença. A de São Paulo tem data para começar; nos outros estados é critério da loja, e não lei. */
export const REGRA_DA_LICENCA = (uf: string | null, hoje: string): string => {
  if (uf === 'SP')
    return hoje < '2027-02-01'
      ? 'No estado de São Paulo, conferir a licença de quem vende o alimento passa a ser regra em 01/02/2027 (Portaria CVS 3/2026).'
      : 'No estado de São Paulo, conferir a licença de quem vende o alimento é regra desde 01/02/2027 (Portaria CVS 3/2026).';
  return 'Conferir a licença de quem vende o alimento é um bom critério de escolha. No estado de São Paulo, passa a ser regra em 01/02/2027.';
};

// ─── Os recados ao fornecedor ────────────────────────────────────────────────

const ola = (contato: string | null, empresa: string, loja: string): string => `Olá${limpo(contato) ? `, ${limpo(contato)}` : ''}. Aqui é ${quemPede(empresa, loja)}.`;
export type Quem = { empresa: string; loja: string; contato: string | null };

export const assuntoDaLicenca = (empresa: string, loja: string): string => `Licença sanitária: ${quemPede(empresa, loja)}`;
export const textoDaLicenca = (q: Quem, o: { venceEm: string | null }): string =>
  `${ola(q.contato, q.empresa, q.loja)}\nGuardamos a licença sanitária de quem nos vende alimento. ${
    o.venceEm ? `A sua que temos vale até ${diaComAno(o.venceEm)}. Pode mandar uma foto da nova` : 'Pode mandar uma foto da sua'
  }, com a validade?`;

export const assuntoDaHora = (empresa: string, loja: string): string => `Horário de entrega: ${quemPede(empresa, loja)}`;
/** Só o combinado e a pergunta: a hora em que a loja abre o almoço é da loja, e quem manda escreve se quiser. */
export const textoDaHora = (q: Quem, o: { combinado: Entrega; pede: string }): string =>
  `${ola(q.contato, q.empresa, q.loja)}\nO nosso combinado é ${combinado(o.combinado)}, e a entrega tem chegado depois disso. Dá para vir às ${o.pede}?`;

export const assuntoDoContato = (empresa: string, loja: string): string => `Contato de compras: ${quemPede(empresa, loja)}`;
/** O aviso ao contato antigo. Não diz o novo: quem lê pode não ser mais da empresa, e a troca pode ter sido um golpe. */
export const textoDoContatoMudado = (q: Quem, fornecedor: string): string =>
  `${ola(q.contato, q.empresa, q.loja)}\nMudamos o contato para onde vão os nossos pedidos a ${limpo(fornecedor)}. Se você não pediu essa mudança, avise a loja pelo telefone que você já tem.`;

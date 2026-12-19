// Rótulos e formatos comuns das telas da admissão (Pessoas › Contratação › Admissões e o "Contratar" da ficha). Os textos
// saem do protótipo `mockups/regem-contratacao-intermitente.html`, aba "Admissão". Nada aqui calcula a lista do que falta
// (V74): o servidor manda os itens prontos; aqui só se escolhe o símbolo e a cor de cada estado.
import { dataHoraNaLoja, hojeNaLoja } from '@/lib/hoje-na-loja';
import type { EstadoDoItem, ResultadoDoEnvio, VinculoDaAdmissao } from '@/lib/api-admissao';

export const VINCULO_ROTULO: Record<VinculoDaAdmissao, string> = {
  intermitente: 'Intermitente',
  clt_12x36: 'CLT 12x36',
  clt_5x2: 'CLT 5x2',
};

export const VINCULOS: { v: VinculoDaAdmissao; rotulo: string; texto: string }[] = [
  { v: 'intermitente', rotulo: 'Intermitente', texto: 'Trabalha quando a loja convoca e ela aceita; recebe a cada dia trabalhado.' },
  { v: 'clt_12x36', rotulo: 'CLT 12x36', texto: '12 horas de trabalho por 36 de descanso, só com convenção ou acordo coletivo que a preveja (CI-7).' },
  { v: 'clt_5x2', rotulo: 'CLT 5x2', texto: '5 dias de trabalho e 2 de folga, com turno de até 8 horas (CI-6).' },
];

/** O símbolo de cada estado na lista do que falta (a legenda: "✓ feito … falta ! trava o 1º turno · espera outro passo"). */
export const SIMBOLO_DO_ESTADO: Record<EstadoDoItem, string> = { feito: '✓', falta: '…', trava: '!', espera: '·' };
export const NOME_DO_ESTADO: Record<EstadoDoItem, string> = { feito: 'feito', falta: 'falta', trava: 'trava o 1º turno', espera: 'espera outro passo' };
/** A cor do símbolo: verde só no "ok" (o feito), o aviso no que falta, o crítico no que trava, neutro no que espera. */
export const COR_DO_ESTADO: Record<EstadoDoItem, string> = {
  feito: 'bg-ok/15 text-foreground',
  falta: 'bg-warn/15 text-foreground',
  trava: 'bg-destructive/15 text-foreground',
  espera: 'bg-secondary text-secondary-foreground',
};

const real = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** "R$ 50,00 a hora" no intermitente; "R$ 2.100,00 por mês" na CLT; vazio quando o valor não veio. */
export function valorDoVinculo(l: { vinculo: VinculoDaAdmissao; horaDiaCentavos: number | null; salarioMesCentavos: number | null }): string {
  if (l.vinculo === 'intermitente') return l.horaDiaCentavos != null ? `${real(l.horaDiaCentavos)} a hora` : '';
  return l.salarioMesCentavos != null ? `${real(l.salarioMesCentavos)} por mês` : '';
}

export const reaisDe = (centavos: number | null | undefined) => (centavos == null ? '—' : real(centavos));

/** O primeiro nome nas frases da gaveta ("Esperando Carla abrir o link"): sem artigo, porque o sexo só chega pelo link (CI-14). */
export const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] || nome;

/** "hoje, 09:40" ou "18/01, 10:15" — no fuso da loja (V46). */
export function quandoCurto(instante: string | null | undefined): string {
  if (!instante) return '—';
  const hora = dataHoraNaLoja(instante, { hour: '2-digit', minute: '2-digit' });
  const dia = dataHoraNaLoja(instante, { year: 'numeric', month: '2-digit', day: '2-digit' }); // DD/MM/AAAA
  const iso = dia.split('/').reverse().join('-');
  return iso === hojeNaLoja() ? `hoje, ${hora}` : `${dia.slice(0, 5)}, ${hora}`;
}

/** "20/01/2027, 09:40" — no fuso da loja. */
export const dataHoraLonga = (instante: string | null | undefined) =>
  instante ? dataHoraNaLoja(instante, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

/** "13/01" — no fuso da loja. */
export const diaMes = (instante: string | null | undefined) => (instante ? dataHoraNaLoja(instante, { day: '2-digit', month: '2-digit' }) : '—');

/** "27/01/2027" — no fuso da loja. Data pura (AAAA-MM-DD) vira DD/MM/AAAA sem passar por fuso. */
export function dataLonga(valor: string | null | undefined): string {
  if (!valor) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) return valor.split('-').reverse().join('/');
  return dataHoraNaLoja(valor, { year: 'numeric', month: '2-digit', day: '2-digit' });
}

/** O "DD/MM HH:MM" do histórico. */
export const quandoDoEvento = (instante: string) =>
  `${dataHoraNaLoja(instante, { day: '2-digit', month: '2-digit' })} ${dataHoraNaLoja(instante, { hour: '2-digit', minute: '2-digit' })}`;

/**
 * Por que o link não saiu pelo WhatsApp do atendimento, em linguagem de dono. `nome` = o primeiro nome da pessoa.
 * `enviado` não tem motivo (o link saiu); `null` = esta chamada não mandou (outra ação já estava mandando o link).
 */
export function motivoDoEnvio(resultado: ResultadoDoEnvio | null, nome: string): string {
  switch (resultado) {
    case 'fora_da_janela':
      return `O link não saiu pelo WhatsApp do atendimento: já passou de 24 horas da última mensagem de ${nome}, e o WhatsApp só deixa mandar dentro desse prazo. Mande pelo seu WhatsApp, com o texto pronto.`;
    case 'equipe_na_conversa':
      return `O link não saiu: alguém da equipe está na conversa com ${nome}, e o Regem não fala por cima. Mande pelo seu WhatsApp, com o texto pronto.`;
    case 'sem_telefone':
      return `O link não saiu: a ficha de ${nome} não tem um WhatsApp que dê para usar. Confira o número e mande um link novo pela gaveta, em Admissões.`;
    case 'falhou':
      return 'O link não saiu: o WhatsApp não aceitou o envio. Mande pelo seu WhatsApp, com o texto pronto, ou tente de novo pela gaveta, em Admissões.';
    default:
      return '';
  }
}

/** Situações da lista (protótipo 2375–2378), na ordem das fichas. */
export const SITUACOES_DA_LISTA = [
  { v: 'faltam', rotulo: 'Faltam itens' },
  { v: 'prontas', rotulo: 'Prontas para trabalhar' },
  { v: 'vencido', rotulo: 'Link vencido' },
] as const;

import { diaCurto } from '../../common/horario-da-data';
import { diasEntre } from '../../common/regras-escala';
import { somarDias } from '../../common/data';
import { comMaiuscula, diaBr, diaComSemana, noDia, nomes, plural } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { ONDE } from '../prazos-pessoas/textos';
import {
  pecasQueFaltam, treinosFeitos, treinosQueFaltam, type ContaDaPessoa, type ExameAntes, type Falta, type OQueVale, type PessoaDaSaude, type Situacao,
} from './contas-da-saude';
import { deQuantoEmQuanto, diasDeAviso, PALAVRAS_DO_TREINO, TREINOS, type AjusteDasContas, type OQueOGrupoPede } from './regras-da-saude';

// AS FRASES DA SAÚDE E SEGURANÇA: o que a lista, a gaveta e o aviso escrevem, a partir das contas. Ninguém monta a frase de novo (V74).
//
// Duas regras valem para todas: a frase nunca diz o porquê de um exame ou de um afastamento, e nunca diz que alguém está apto. Ela repete
// a data e o que o papel do médico disse, e diz o que falta.

export { comMaiuscula, diaBr, diaComSemana, diaCurto, noDia, nomes, plural };
export const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);

/** "hoje", "ontem" ou "na segunda, 22/02". */
export const quandoFoi = (dia: string, hoje: string): string => (dia === hoje ? 'hoje' : dia === somarDias(hoje, -1) ? 'ontem' : noDia(dia, hoje));
/** "08:52", no relógio da loja. */
export const horaNaTela = (d: Date, fuso: string): string => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: fuso }).format(d);

/** O caminho do menu, como a pessoa lê, e a rota dele. Quem confere contra o menu de verdade é o check da tela (V65). */
export const ONDE_FICA = {
  equipe: { texto: 'Pessoas › Saúde e segurança', rota: '/saude-trabalho' },
  ajustes: { texto: 'Configurações › Saúde e segurança', rota: '/config/saude' },
} as const;

export type Tom = 'crit' | 'warn' | 'ok';

/** "faltam 15 dias" · "vence amanhã" · "vence hoje" · "venceu há 3 dias". */
export function quantoFalta(dia: string, hoje: string): string {
  const n = diasEntre(hoje, dia);
  if (n < 0) return `venceu há ${plural(-n, 'dia', 'dias')}`;
  if (n === 0) return 'vence hoje';
  return n === 1 ? 'vence amanhã' : `faltam ${n} dias`;
}

// ─── A linha da lista ────────────────────────────────────────────────────────

const treinoDe = (t: keyof typeof PALAVRAS_DO_TREINO): string => PALAVRAS_DO_TREINO[t].de;
/** De qual anotação se fala, na trilha e no nome da foto: "treino do moedor" · "entrega de luva de aço". */
export const nomeDaAnotacao = (l: { treino: keyof typeof PALAVRAS_DO_TREINO } | { peca: string }): string =>
  'treino' in l ? `treino ${treinoDe(l.treino)}` : `entrega de ${minuscula(l.peca)}`;

export function fraseDaFalta(f: Falta): string {
  switch (f.tipo) {
    case 'funcao': return 'Falta a função no cadastro';
    case 'grupo': return 'Falta dizer o grupo da função';
    case 'grupo_novo': return 'Falta dizer o grupo da função nova';
    case 'exame': return 'Falta a data do exame';
    case 'usou': return `Usou ${PALAVRAS_DO_TREINO[f.treino].comArtigo} sem o treino`;
    case 'treino': return `Falta o treino ${treinoDe(f.treino)}`;
    case 'confirmar_treino': return `Falta confirmar: treino ${treinoDe(f.treino)}`;
    case 'confirmar': return `Falta confirmar: ${minuscula(f.peca)}`;
    case 'trocar': return `Trocar: ${minuscula(f.peca)}`;
    case 'entregar': return `Falta entregar: ${nomes(f.pecas.map(minuscula))}`;
  }
}

export function fraseDoAntes(a: ExameAntes, hoje: string): string {
  if (a.porque === 'papel') return 'O papel diz que não pode trabalhar na função';
  if (a.porque === 'mudou' || !a.dia) return 'Já mudou de função, e falta o exame';
  if (a.dia >= hoje) return `Antes de ${a.porque}, ${diaComSemana(a.dia, hoje)}`;
  return a.porque === 'voltar' ? `Voltou ${noDia(a.dia, hoje)}, e falta o exame` : `Mudança marcada para ${diaComSemana(a.dia, hoje)}, e falta o exame`;
}

/** O que vai embaixo do selo da situação. Em dia, nada. */
export function fraseDaSituacao(c: ContaDaPessoa, hoje: string): string {
  if (c.antes) return fraseDoAntes(c.antes, hoje);
  if (c.exameVence && c.exame?.valeAte) return `Exame: ${quantoFalta(c.exame.valeAte, hoje)}`;
  if (c.treinosVencem.length) return `Treino ${treinoDe(c.treinosVencem[0].treino)}: ${quantoFalta(c.treinosVencem[0].ate, hoje)}`;
  if (!c.faltas.length) return '';
  return fraseDaFalta(c.faltas[0]) + (c.faltas.length > 1 ? ` e mais ${c.faltas.length - 1}` : '');
}

const NOME_DA_SITUACAO: Record<Situacao, { tom: Tom; texto: string }> = {
  antes: { tom: 'crit', texto: 'Exame antes' }, vence: { tom: 'warn', texto: 'Vence logo' }, falta: { tom: 'warn', texto: 'Falta algo' }, ok: { tom: 'ok', texto: 'Em dia' },
};
/** O selo. O que já passou da data não "vence logo": o selo diz, e a contagem da lista continua a mesma. */
export function seloDaPessoa(c: ContaDaPessoa, hoje: string): { tom: Tom; texto: string } {
  const passou = c.situacao === 'vence' && (c.exameVence ? c.exame!.valeAte! < hoje : c.treinosVencem[0].ate < hoje);
  return passou ? { tom: 'crit', texto: 'Venceu' } : NOME_DA_SITUACAO[c.situacao];
}

/** "Falta o extintor" · "Extintor e moedor". */
export function textoDosTreinos(p: PessoaDaSaude, v: Pick<OQueVale, 'pede'>): string {
  const faltam = treinosQueFaltam(p, v);
  if (faltam.length) return `Falta ${nomes(faltam.map((t) => PALAVRAS_DO_TREINO[t].comArtigo))}`;
  const feitos = treinosFeitos(p);
  return comMaiuscula(nomes(TREINOS.filter((t) => feitos.has(t)).map((t) => PALAVRAS_DO_TREINO[t].curto)));
}

/** "Trocar 1 de 4" · "Falta entregar 1 de 4" · "Confirmou os 3" · "Confirmou 2 de 3" · "Nada entregue". */
export function textoDoEquipamento(p: PessoaDaSaude, v: Pick<OQueVale, 'pede'>): string {
  const faltam = pecasQueFaltam(p, v).length;
  const total = p.pecas.length + faltam;
  if (!p.pecas.length) return faltam ? 'Nada entregue' : 'Nenhum';
  const trocar = p.pecas.filter((x) => x.trocar).length;
  if (trocar) return `Trocar ${trocar} de ${total}`;
  if (faltam) return `Falta entregar ${faltam} de ${total}`;
  const n = p.pecas.filter((x) => x.confirmada).length;
  if (n < total) return `Confirmou ${n} de ${total}`;
  return n === 1 ? 'Confirmou' : `Confirmou os ${n}`;
}

// ─── A gaveta da pessoa ──────────────────────────────────────────────────────

export interface Faixa {
  tom: Tom;
  titulo: string;
  texto: string;
}

export function topoDaGaveta(c: ContaDaPessoa, hoje: string): Faixa {
  const a = c.antes;
  if (a?.porque === 'papel') return { tom: 'crit', titulo: 'O papel diz que não pode trabalhar na função', texto: 'Só um exame novo muda isso. Não ponha a pessoa nessa função.' };
  if (a && (a.porque === 'mudou' || !a.dia)) return { tom: 'crit', titulo: 'Já mudou de função, e falta o exame', texto: 'O risco da função nova é outro. O exame era antes de mudar.' };
  if (a?.dia) {
    const passou = a.dia < hoje;
    const porque = a.porque === 'voltar' ? `${a.fora === 1 ? 'Foi' : 'Foram'} ${plural(a.fora ?? 0, 'dia', 'dias')} fora.` : 'O risco da função nova é outro.';
    return {
      tom: 'crit',
      titulo: passou ? fraseDoAntes(a, hoje) : `Exame antes de ${a.porque}, ${noDia(a.dia, hoje)}`,
      texto: `${porque} ${passou ? 'O exame era antes.' : 'Sem o exame, não ponha na escala.'}`,
    };
  }
  if (c.exameVence && c.exame?.valeAte) return venceEm('O exame', c.exame.valeAte, hoje);
  if (c.treinosVencem.length) return venceEm(`O treino ${treinoDe(c.treinosVencem[0].treino)}`, c.treinosVencem[0].ate, hoje);
  if (c.faltas.length) return { tom: 'warn', titulo: plural(c.faltas.length, 'coisa falta', 'coisas faltam'), texto: `${c.faltas.map(fraseDaFalta).join('. ')}.` };
  return { tom: 'ok', titulo: 'Em dia', texto: `O próximo exame é ${noDia(c.exame!.valeAte!, hoje)}.` };
}
const venceEm = (o: string, dia: string, hoje: string): Faixa => ({
  tom: dia < hoje ? 'crit' : 'warn', titulo: `${o} ${dia < hoje ? 'venceu' : 'vence'} ${noDia(dia, hoje)}`, texto: `${comMaiuscula(quantoFalta(dia, hoje))}.`,
});

/** "Pelo programa de riscos, para cozinha e chapa" · "Pelo caminho mais seguro, sem o programa de riscos". */
export function deOndeVemOPrazo(g: OQueOGrupoPede, ajuste: Pick<AjusteDasContas, 'exames'>): string {
  if (ajuste.exames === 'anual' && g.meses > 12) return 'Pelo ajuste da empresa: todo ano para todos';
  return `${g.origem === 'programa' ? 'Pelo programa de riscos' : 'Pelo caminho mais seguro, sem o programa de riscos'}, para ${minuscula(g.nome)}`;
}
/** "Exame todo ano" · "Exame a cada 2 anos". */
export const seloDoGrupo = (meses: number): string => `Exame ${deQuantoEmQuanto(meses)}`;

// ─── A faixa do topo e "O que pede você" ─────────────────────────────────────

export interface PessoaNaTela {
  p: Pick<PessoaDaSaude, 'id' | 'nome' | 'usou'>;
  conta: ContaDaPessoa;
  loja: { id: string | null; hoje: string };
  /** O dia já pedido à clínica, de hoje em diante, sem exame nenhum anotado depois do pedido. */
  pedidoPara?: string | null;
  /** Quem pede não mexe nos dados dela (é do mesmo nível, ou é ele mesmo): o exame de rotina não pede ele. */
  comOutro?: boolean;
}

/** "Caíque volta em 25/02" · "Igor muda para a chapa em 01/03", com a data do jeito que o lugar pede. */
function emUmaFrase(x: PessoaNaTela, quando: (dia: string) => string): string {
  const a = x.conta.antes!;
  const nome = x.p.nome;
  if (a.porque === 'papel') return `O papel de ${nome} diz que não pode trabalhar na função`;
  if (a.porque === 'mudou' || !a.dia) return `${nome} já mudou de função`;
  const passou = a.dia < x.loja.hoje;
  if (a.porque === 'voltar') return `${nome} ${passou ? 'voltou' : 'volta'} ${quando(a.dia)}`;
  return passou ? `A mudança de ${nome} era ${quando(a.dia)}` : `${nome} muda para ${a.para} ${quando(a.dia)}`;
}

/** Quantas frases a faixa escreve antes do "mais N". */
const NA_FAIXA = 4;
const ate = (frases: string[]): string =>
  frases.length > NA_FAIXA ? `${frases.slice(0, NA_FAIXA - 1).join(' ')} E mais ${frases.length - NA_FAIXA + 1}.` : frases.join(' ');
const nomesDe = (lista: readonly PessoaNaTela[]): string => nomes(lista.map((x) => x.p.nome));
const valeDe = (x: PessoaNaTela): string => x.conta.exame!.valeAte!;

/** A faixa do alto da lista. `lista` já vem na ordem dela. */
export function faixaDaEquipe(lista: readonly PessoaNaTela[], ajuste: AjusteDasContas): Faixa | null {
  const antes = lista.filter((x) => x.conta.antes);
  if (antes.length)
    return {
      tom: 'crit', titulo: `${plural(antes.length, 'pessoa precisa', 'pessoas precisam')} do exame antes`, texto: ate(antes.map((x) => `${emUmaFrase(x, (dia) => `em ${diaCurto(dia)}`)}.`)),
    };
  const vencem = lista.filter((x) => x.conta.exameVence);
  if (!vencem.length) return null;
  const passaram = vencem.filter((x) => valeDe(x) < x.loja.hoje);
  if (passaram.length) {
    const mais = vencem.length - passaram.length;
    return { tom: 'crit', titulo: plural(passaram.length, 'exame venceu', 'exames venceram'), texto: `${nomesDe(passaram)}.${mais ? ` Mais ${plural(mais, 'vence', 'vencem')} logo.` : ''}` };
  }
  const { hoje } = vencem[0].loja;
  const primeiro = valeDe(vencem[0]);
  const quantos = plural(vencem.length, 'exame vence', 'exames vencem');
  if (vencem.some((x) => valeDe(x) !== primeiro))
    return { tom: 'warn', titulo: `${quantos} nos próximos ${diasDeAviso(ajuste.avisar)} dias`, texto: `O primeiro é o de ${vencem[0].p.nome}, ${noDia(primeiro, hoje)}.` };
  const n = diasEntre(hoje, primeiro);
  return { tom: 'warn', titulo: `${quantos} ${n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`}`, texto: `${nomesDe(vencem)}, ${noDia(primeiro, hoje)}.` };
}

export interface PedeVoce {
  chave: string;
  titulo: string;
  texto: string;
  /**
   * `ver`: a gaveta da pessoa. `marcar`: a mensagem à clínica. `saida`: anotar o exame de saída. `grupos`: dizer o que a função pede. `acidente`: o
   * caso, na parte dos acidentes.
   */
  fazer: 'ver' | 'marcar' | 'saida' | 'grupos' | 'acidente';
  pessoas: string[];
  loja: string | null;
  /** O do acidente. */
  caso?: string;
}

function doAntes(x: PessoaNaTela): PedeVoce {
  const a = x.conta.antes!;
  const { hoje, id } = x.loja;
  const passou = a.porque === 'mudou' || (a.dia !== null && a.dia < hoje);
  const semPedido = a.porque === 'papel' ? 'Só um exame novo muda isso' : passou ? 'O exame era antes. Marque logo' : 'O exame é antes. Sem ele, não ponha na escala';
  const texto = x.pedidoPara ? `Pedido à clínica para ${diaComSemana(x.pedidoPara, hoje)}. Sem o exame, não ponha na escala` : semPedido;
  return { chave: `antes:${x.p.id}`, titulo: emUmaFrase(x, (dia) => noDia(dia, hoje)), texto, fazer: 'ver', pessoas: [x.p.id], loja: id };
}

/** Os exames de rotina de uma loja vão numa mensagem só: a clínica é uma por loja. Os já pedidos não pedem você de novo até o dia passar. */
function doVencimento(daLoja: readonly PessoaNaTela[]): PedeVoce {
  const { id, hoje } = daLoja[0].loja;
  const primeiro = valeDe(daLoja[0]);
  const passou = primeiro < hoje;
  const quando = noDia(primeiro, hoje);
  const texto = daLoja.some((x) => valeDe(x) !== primeiro)
    ? `O primeiro ${passou ? 'venceu' : 'vence'} ${quando}`
    : `${daLoja.length > 1 ? (passou ? 'Venceram' : 'Vencem') : passou ? 'Venceu' : 'Vence'} ${quando}`;
  return { chave: `exames:${id ?? ''}`, titulo: `Exame de ${nomesDe(daLoja)}`, texto, fazer: 'marcar', pessoas: daLoja.map((x) => x.p.id), loja: id };
}

export interface ExameDeSaidaNaTela {
  id: string;
  nome: string;
  loja: string | null;
  ate: string;
  hoje: string;
}

/**
 * "O que pede você" da equipe, na ordem (o acidente vem antes de tudo, em `acidente-na-tela.ts`): o exame antes, os de rotina de cada loja, quem usou a máquina sem o treino, o de saída e a função que
 * ninguém ligou a um grupo. `lista` já vem na ordem dela. `funcoes`: só para quem pode dizer o grupo.
 */
export function oQuePedeVoce(lista: readonly PessoaNaTela[], saidas: readonly ExameDeSaidaNaTela[], funcoes: readonly string[]): PedeVoce[] {
  const r = lista.filter((x) => x.conta.antes).map(doAntes);
  const porLoja = new Map<string | null, PessoaNaTela[]>();
  for (const x of lista) if (x.conta.exameVence && !x.pedidoPara && !x.comOutro) porLoja.set(x.loja.id, [...(porLoja.get(x.loja.id) ?? []), x]);
  r.push(...[...porLoja.values()].map(doVencimento));
  for (const x of lista)
    if (x.p.usou && x.conta.faltas.some((f) => f.tipo === 'usou'))
      r.push({
        chave: `usou:${x.p.id}`, titulo: `${x.p.nome} usou ${PALAVRAS_DO_TREINO[x.p.usou.treino].comArtigo} sem o treino`, texto: `Foi ${noDia(x.p.usou.dia, x.loja.hoje)}`,
        fazer: 'ver', pessoas: [x.p.id], loja: x.loja.id,
      });
  for (const s of saidas)
    r.push({
      chave: `saida:${s.id}`, titulo: `Exame de saída de ${s.nome}`, texto: `${s.ate < s.hoje ? 'O prazo era' : 'Até'} ${diaComSemana(s.ate, s.hoje)}`, fazer: 'saida', pessoas: [s.id], loja: s.loja,
    });
  if (funcoes.length)
    r.push({
      chave: 'grupos', titulo: `Falta dizer o grupo de ${plural(funcoes.length, 'função', 'funções')}`, texto: `${nomes(funcoes)}. É ele que diz o exame, os treinos e o equipamento`, fazer: 'grupos', pessoas: [], loja: null,
    });
  return r;
}

// ─── Quem não aparece ────────────────────────────────────────────────────────

/** Quem está no cadastro como empregado e fica fora da lista: quem é, por quê e onde se arruma (a tela põe o link no fim da frase). Ninguém some calado. */
export function foraDaLista({ bloqueados: b, presidentes: p }: { bloqueados: readonly string[]; presidentes: readonly string[] }) {
  return [
    {
      motivo: 'bloqueado' as const, quantos: b.length, quem: nomes(b), onde: ONDE.desligamento,
      texto: `${plural(b.length, 'pessoa está', 'pessoas estão')} com o acesso bloqueado e sem a saída registrada: as datas ${b.length === 1 ? 'dela' : 'delas'} não aparecem aqui.`,
    },
    {
      motivo: 'presidente' as const, quantos: p.length, quem: nomes(p), onde: ONDE.colaboradores,
      texto: `${plural(p.length, 'pessoa fica', 'pessoas ficam')} fora por ter o acesso de presidente. ${p.length === 1 ? 'Se ela é empregada, mude a função dela.' : 'Se alguma é empregada, mude a função dela.'}`,
    },
  ].filter((x) => x.quantos > 0);
}

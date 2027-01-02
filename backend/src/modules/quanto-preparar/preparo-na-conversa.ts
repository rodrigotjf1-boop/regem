import { emLista, quanto } from '../compras-prontas/quanto-pedir.textos';
import { comPonto, diaCurto, plural } from '../cozinha/cozinha-textos';
import { horaDita } from '../dados-da-loja/ditado-na-conversa';
import { deFora } from '../governo/governo.textos';
import { limpo } from '../manutencao-nuvem/mister/na-conversa';
import { escrito, umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { diaDaSemana, diasEntre, somarDias } from '../perfil-cliente/calendario-regra';
import type { ContaDaLoja, ContaDoItem } from './conta-do-preparo';
import { arredondar, DIAS_AO_VIVO, DIAS_DA_PROVA, MINIMO_DA_PROVA, MINIMO_DE_DIAS, SEMANAS, type DataMedida } from './dias-parecidos';
import type { LinhaDoPreparo } from './lista-do-preparo';
import { ASSUNTOS_DO_PREPARO, MOTIVOS_DA_QUANTIDADE, MOTIVOS_DO_DIA } from './preparo.nomes';
import type { PreparoService } from './preparo.service';
import type { VaiAcabar } from './vai-acabar';

// O QUANTO PREPARAR NA CONVERSA COM O MISTER (QP4) — só texto e leitura do que foi dito, sem banco. Os números são os da tela, já na unidade do
// item (V132): a conversa não refaz conta nenhuma. O nome do item vem do cadastro, escrito por uma pessoa: é dado, e passa pela limpeza.

type Dados = Record<string, unknown>;
type ItemDaTela = Awaited<ReturnType<PreparoService['item']>>;
type Acertos = Awaited<ReturnType<PreparoService['acertos']>>;

export type AssuntoDoPreparo = (typeof ASSUNTOS_DO_PREPARO)[number];

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export const diaDaLoja = (dia: string): string => `${DIAS[diaDaSemana(dia)]}, ${diaCurto(dia)}`;
/** "As sextas", "Os sábados". */
const semanas = (dia: string): string => `${[0, 6].includes(diaDaSemana(dia)) ? 'Os' : 'As'} ${DIAS[diaDaSemana(dia)]}s`;
const pct = (v: number): string => `${Math.round(Math.abs(v) * 100)}%`;
const aMais = (v: number): string => (Math.round(Math.abs(v) * 100) ? `${pct(v)} a ${v < 0 ? 'menos' : 'mais'}` : 'o mesmo de sempre');
export const nome = (n: string): string => deFora(n, 120);

// ─── O que a pessoa perguntou ────────────────────────────────────────────────

export interface PerguntaDoPreparo {
  assunto: AssuntoDoPreparo;
  item: string;
  amanha: boolean;
}
export function lerPerguntaDoPreparo(en: Dados): PerguntaDoPreparo {
  const item = escrito(en.qualItem, 120);
  const pedido = umDe(ASSUNTOS_DO_PREPARO, en.assuntoDoPreparo);
  return { assunto: item && pedido !== 'erros' ? 'conta' : (pedido ?? 'lista'), item, amanha: umDe(['hoje', 'amanha'], en.diaDoPreparo) === 'amanha' };
}

// ─── Por que a ordem não é oferecida ─────────────────────────────────────────

/** Nulo: a lista oferece. A frase diz quanto falta, para ninguém achar que é defeito. */
export function porqueSoMostra(i: Pick<ContaDoItem, 'conta' | 'prova' | 'aoVivo' | 'emTesteAte' | 'passo' | 'rendeEm' | 'unidade'>): string | null {
  if (i.passo === null) return `A receita rende em ${i.rendeEm}, e o estoque é em ${i.unidade}: a ordem se abre em "Nova ordem", na tela.`;
  if (i.conta === 'oferece') return null;
  if (i.conta === 'cedo')
    return `Só mostro: medi ${plural(i.prova.n, 'dia', 'dias')} deste item, e preciso de ${MINIMO_DA_PROVA} para saber quanto a conta erra. ${i.prova.n === MINIMO_DA_PROVA - 1 ? 'Falta 1.' : `Faltam ${MINIMO_DA_PROVA - i.prova.n}.`}`;
  if (i.conta === 'vivo') {
    const faltam = Math.max(1, DIAS_AO_VIVO - i.aoVivo.n);
    return `Só mostro: este item está em teste${i.emTesteAte ? ` até ${diaCurto(i.emTesteAte)}` : ''}. ${faltam === 1 ? 'Falta 1 dia' : `Faltam ${faltam} dias`} para eu oferecer a ordem, se a conta continuar ganhando.`;
  }
  const p = i.aoVivo.n >= DIAS_AO_VIVO && !(i.aoVivo.conta < i.aoVivo.semana) ? i.aoVivo : i.prova;
  return `Só mostro: neste item, repetir a semana passada erra ${pct(p.semana)}, e a conta erra ${pct(p.conta)}. Enquanto for assim, quem decide a quantidade é a pessoa.`;
}

// ─── A lista ─────────────────────────────────────────────────────────────────

const ate = (l: Pick<LinhaDoPreparo, 'prontoAte' | 'comecarAs'>): string =>
  `${l.prontoAte ? `, pronto até ${l.prontoAte}` : ''}${l.comecarAs ? ` (começar às ${l.comecarAs})` : ''}`;
/** "Hambúrguer: 115 unidades, pronto até 17:30 (começar às 16:15)". */
export const linhaDaOrdem = (l: Pick<LinhaDoPreparo, 'nome' | 'unidade' | 'prontoAte' | 'comecarAs'>, q: number): string => `${nome(l.nome)}: ${quanto(q, l.unidade)}${ate(l)}`;

const DE_ONDE = { estoque: ' no estoque', guardado: ' do que foi guardado ontem com etiqueta', pessoa: '' } as const;
/** Por que a lista pede menos do que a conta: um lote para usar primeiro, ou a mudança de fazer menos. Vazio quando a conta vale inteira. */
export function freioNaConversa(l: Pick<LinhaDoPreparo, 'freio' | 'unidade'>): string {
  const f = l.freio;
  if (!f) return '';
  const q = (v: number) => quanto(v, l.unidade);
  if (f.tipo === 'lote') return `Usar primeiro o lote que já tem${f.codigo ? `, o ${nome(f.codigo)}` : ''}: restam ${q(f.resta)}${f.validade ? `, até ${diaCurto(f.validade)}` : ''}. A lista não pede mais enquanto ele não acabar.`;
  return `${f.ficou ? 'A loja passou a fazer menos neste dia' : 'Há um teste de fazer menos neste dia'}: no máximo ${q(f.teto)} hoje, ${q(f.menos)} a menos do que fazia, porque sobrava.`;
}
/** Uma linha como a conversa a recebe. */
export function linhaNaConversa(l: LinhaDoPreparo, i: ContaDoItem): string {
  const q = (v: number) => quanto(v, l.unidade);
  const tem = l.tem === null ? 'não sei quanto tem pronto' : `tem ${q(l.tem)}${DE_ONDE[l.temDeQuem ?? 'pessoa']}`;
  const freio = freioNaConversa(l);
  const saiu = l.saiuHoje > 0 ? `, já saíram ${q(l.saiuHoje)}` : '';
  if (l.situacao === 'aberta') {
    const o = l.ordem!;
    return `${nome(l.nome)}: ordem de ${quanto(o.quantidade, o.unidade)} aberta às ${o.abertaAs}${o.pronta ? ', e já ficou pronta' : o.pronto ? `, pronta até ${o.pronto}` : ''}. Agora ${tem}${saiu}.`;
  }
  if (l.situacao === 'tem') return `${nome(l.nome)}: nada a fazer, ${tem} e devem sair ${q(l.deveSair!)}${saiu}.${freio ? ` ${freio}` : ''}`;
  if (l.situacao === 'cedo') return `${nome(l.nome)}: ${ainda(i)}`;
  const conta = `devem sair ${q(l.deveSair!)}, ${tem}${saiu}`;
  const motivo = porqueSoMostra(i);
  return `${l.fazer ? linhaDaOrdem(l, l.fazer) : `${nome(l.nome)}${ate(l)}`}. ${comPonto(conta.charAt(0).toUpperCase() + conta.slice(1))}${freio ? ` ${freio}` : ''}${motivo ? ` ${motivo}` : ''}`;
}
/** Sem os dias de que a conta precisa: o que se sabe, e quando passa a valer. */
export function ainda(i: Pick<ContaDoItem, 'falta' | 'semanaPassada' | 'unidade'>): string {
  const passada = i.semanaPassada ? ` Na semana passada, ${diaDaLoja(i.semanaPassada.dia)}, saíram ${quanto(i.semanaPassada.saiu, i.unidade)}.` : '';
  if (!i.falta) return `ainda não dá para dizer.${passada}`;
  const { vistos, valeEm } = i.falta;
  return `ainda não dá para dizer: ${vistos ? `só ${vistos === 1 ? 'passou 1 dia parecido' : `passaram ${vistos} dias parecidos`}` : 'nenhum dia parecido passou'}, e a conta precisa de ${MINIMO_DE_DIAS}. Passa a valer em ${diaDaLoja(valeEm)}.${passada}`;
}
/** "amanhã tem jogo": o que a loja já viveu daquela data, e se ela muda a conta. */
export function dataNaConversa(d: DataMedida | null, mandou: boolean): string | null {
  if (!d) return null;
  const vezes = d.vezes ? `a loja já viveu ${plural(d.vezes, 'vez', 'vezes')}, com ${aMais(d.variacao)}` : 'a loja nunca viveu esta data';
  const conta = mandou ? 'Alguém mandou contar, e ela já está na conta.' : d.vale ? 'Já está na conta.' : d.podeContar ? 'Não está na conta: a pessoa pode mandar contar mesmo assim.' : 'Não entra na conta.';
  return `${nome(d.nome)}: ${vezes}. ${conta}`;
}

export type LojaNaLista = { id: string; nome: string; conta: ContaDaLoja; fechada: boolean; linhas: { linha: LinhaDoPreparo; item: ContaDoItem }[] };
const NA_LISTA = 40;
export function listaNaConversa(l: LojaNaLista, comNome: boolean, amanha: boolean): Dados {
  const { conta } = l;
  const de = (s: LinhaDoPreparo['situacao']) => l.linhas.filter((x) => x.linha.situacao === s).map((x) => linhaNaConversa(x.linha, x.item)).slice(0, NA_LISTA);
  const mandou = (dia: string) => conta.mandouContar.some((m) => m.dia === dia);
  const diaDeAmanha = somarDias(conta.hoje, 1);
  const base = { ...(comNome ? { loja: nome(l.nome) } : {}), hoje: diaDaLoja(conta.hoje), dataDeHoje: dataNaConversa(conta.dataDeHoje, mandou(conta.hoje)), dataDeAmanha: dataNaConversa(conta.dataDeAmanha, mandou(diaDeAmanha)) };
  if (amanha)
    return limpo({
      ...base, dia: `amanhã, ${diaDaLoja(diaDeAmanha)}`, fechada: conta.amanhaFechada ? 'A loja não abre amanhã.' : null,
      devemSairAmanha: conta.amanhaFechada ? [] : conta.itens.flatMap((i) => (i.amanha ? [`${nome(i.nome)}: ${quanto(arredondar(i.amanha.valor, i.unidade), i.unidade)}`] : [])).slice(0, NA_LISTA),
      aindaNaoDa: conta.itens.filter((i) => !i.amanha).map((i) => nome(i.nome)).slice(0, NA_LISTA),
      aviso: 'É só o que deve sair. A lista de amanhã, com o que já tem pronto e a folga, fica pronta amanhã.',
    });
  if (l.fechada) return { ...base, fechada: 'A loja não abre hoje, e não há o que preparar.' };
  return limpo({
    ...base, paraAbrir: de('abrir'), soMostro: de('mostra'), aindaNaoDa: de('cedo'), jaTem: de('tem'), ordensAbertas: de('aberta'),
    semItens: l.linhas.length ? null : 'Esta loja não tem nenhum item preparado que saiu nas últimas 8 semanas.',
  });
}

// ─── A conta aberta de um item ───────────────────────────────────────────────

const FORA: Record<string, string> = { fechada: 'a loja não abriu', tirado: 'alguém tirou da conta', data: 'data especial', chuva: 'choveu', acabou: 'acabou cedo, e não se sabe quanto faltou' };
export function contaNaConversa(t: ItemDaTela, i: ContaDoItem, comLoja: boolean): Dados {
  const { linha: l, conta: c } = t;
  const q = (v: number) => quanto(v, l.unidade);
  const ajuste = (a: NonNullable<typeof c>['chuva']) => a && `${nome(a.nome)}: ${a.soma < 0 ? 'tira' : 'soma'} ${q(Math.abs(a.soma))} (${aMais(a.variacao)}, medido em ${plural(a.vezes, 'vez', 'vezes')})`;
  const dia = (d: string) => diaDaLoja(d);
  return limpo({
    item: nome(l.nome), ...(comLoja ? { loja: nome(t.loja.nome) } : {}), hoje: dia(t.hoje),
    fazer: l.situacao === 'aberta' || l.situacao === 'cedo' ? linhaNaConversa(l, i) : l.fazer ? q(l.fazer) : l.situacao === 'tem' ? (l.freio ? 'nada' : 'nada: já tem o que deve sair') : null,
    porQueMenosQueAConta: freioNaConversa(l) || null,
    porQueNaoOferecoAOrdem: l.situacao === 'aberta' || l.situacao === 'cedo' ? null : porqueSoMostra(i),
    aConta: c && [
      `Média de ${plural(c.dias, 'dia parecido', 'dias parecidos')}: ${q(c.media)}`, ...(ajuste(c.chuva) ? [ajuste(c.chuva)!] : []), ...(ajuste(c.data) ? [ajuste(c.data)!] : []),
      ...(c.folga ? [`Folga de ${c.folga.pct}%: mais ${q(c.folga.soma)}`] : []),
      c.tem === null ? 'O que já tem pronto: não sei, e por isso não descontei' : `Já tem${l.temDeQuem === 'guardado' ? ', do que foi guardado ontem com etiqueta' : ''}: menos ${q(c.tem)}`, ...(c.saiuHoje ? [`Já saiu hoje: menos ${q(c.saiuHoje)}`] : []),
      ...(c.aCaminho ? [`Já em ordem aberta: menos ${q(c.aCaminho)}`] : []), ...(l.passo ? [`Sobe para a receita inteira, que rende ${q(l.passo)}`] : []),
    ],
    diasQueEntraram: t.parecidos.filter((p) => !p.fora).map((p) => `${dia(p.dia)}: saíram ${q(p.saiu)}${p.acabouAs ? `, acabou às ${p.acabouAs} e precisava de ${q(p.precisou ?? p.saiu)}` : ''}`),
    diasDeFora: t.parecidos.filter((p) => p.fora).map((p) => `${dia(p.dia)}: saíram ${q(p.saiu)}, ficou de fora (${p.fora!.nome ? nome(p.fora!.nome) : FORA[p.fora!.tipo]})`),
    diasParecidosSao: `${semanas(t.hoje)} das últimas ${SEMANAS} semanas`,
    amanha: i.amanha ? `Amanhã devem sair ${q(arredondar(i.amanha.valor, i.unidade))}` : null,
    quantoErra: t.prova && `Nos últimos ${t.prova.dias} dias, a conta errou ${pct(t.prova.conta)}; repetir a semana passada erraria ${pct(t.prova.semana)}`,
    quantoDemora: t.tempo && `Cerca de ${t.tempo.minutos} minutos, medido em ${plural(t.tempo.ordens, 'ordem', 'ordens')}`,
    vaiEm: t.quemUsa.slice(0, 6).map((u) => nome(u.nome)),
    ultimosDias: t.ultimos.map((d) => `${dia(d.dia)}: previ ${q(d.previsto)}, precisou de ${q(d.precisou)}${d.acabouAs ? `, acabou às ${d.acabouAs}` : ''}`),
  });
}

// ─── Quanto ele errou ────────────────────────────────────────────────────────

export function errosNaConversa(a: Acertos): Dados {
  const varias = a.lojas.length > 1;
  const daLoja = (id: string) => (varias ? `, ${nome(a.lojas.find((l) => l.id === id)?.nome ?? '')}` : '');
  const ontem = a.lojas[0]?.ontem;
  return limpo({
    ontem: ontem && a.ontem.itens ? `${diaDaLoja(ontem)}: acertei ${a.ontem.acertos} de ${plural(a.ontem.itens, 'item', 'itens')}, com até 10% de diferença` : null,
    fugiramOntem: a.ontem.fugiram.map((f) => `${nome(f.nome)}${daLoja(f.loja)}: previ ${quanto(f.previsto, f.unidade)}, precisou de ${quanto(f.precisou, f.unidade)}${f.acabouAs ? `, acabou às ${f.acabouAs}` : ''}`),
    oQueJaContaramDeOntem: a.lojas.flatMap((l) => (l.motivo ? [`${varias ? `${nome(l.nome)}: ` : ''}${nome(l.motivo.motivo ?? '')}`] : [])),
    nosUltimosDias: a.erro && `Nos últimos ${DIAS_DA_PROVA} dias, errei ${pct(a.erro.conta)} em média; repetir a semana passada erraria ${pct(a.erro.semana)}. Ganho em ${a.erro.ganhaEm} de ${plural(a.erro.itens, 'item', 'itens')}`,
    diasQueMaisFugiram: a.piores.map((p) => `${diaDaLoja(p.dia)}${daLoja(p.loja)}: errei ${pct(p.erro)} em média${p.porque ? ` (${nome(p.porque)})` : ', e ninguém contou o que houve'}`),
    soMostroAinda: a.itens.filter((i) => i.situacao !== 'oferece').map((i) => `${nome(i.nome)}${daLoja(i.loja)}`).slice(0, NA_LISTA),
    podeContarOQueHouve: `O dia que fugiu por um motivo conhecido pode sair da conta: ${emLista(MOTIVOS_DO_DIA.map((m) => m.toLowerCase()))}.`,
  });
}

// ─── O que a pessoa mandou fazer ─────────────────────────────────────────────

export type ItemMandado = { item: string; quanto: number | null; motivo: (typeof MOTIVOS_DA_QUANTIDADE)[number] | null; soHoje: boolean | null };
export type Mandado = { itens: ItemMandado[]; soEstes: boolean };
/** O que a IA repassou. O vazio é "não disse" (V134). */
export function lerMandado(v: unknown): Mandado | { erro: string } {
  const o = (v ?? {}) as Dados;
  const itens: ItemMandado[] = [];
  for (const x of Array.isArray(o.itens) ? (o.itens as Dados[]).slice(0, 60) : []) {
    const item = escrito(x?.qualItem, 120);
    if (!item) continue;
    const q = x.quantoFazer;
    const dito = q === null || q === undefined || q === '' || Number(q) === 0;
    const n = typeof q === 'number' ? q : Number(String(q).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    if (!dito && !(n > 0 && n <= 100_000)) return { erro: `Não entendi quanto fazer de ${item}. Pergunte a quantidade, em número.` };
    itens.push({ item, quanto: dito ? null : n, motivo: umDe(MOTIVOS_DA_QUANTIDADE.map((m) => m.toLowerCase()), x.porque) ? MOTIVOS_DA_QUANTIDADE.find((m) => m.toLowerCase() === escrito(x.porque, 30).toLowerCase())! : null, soHoje: typeof x.soHoje === 'boolean' ? x.soHoje : null });
  }
  return { itens, soEstes: o.soEstes === true };
}
/** O grupo, a festa e a loja que fecha mais cedo são de hoje: o dia não ensina a conta. */
export const naoEnsina = (m: ItemMandado): boolean => m.soHoje ?? (m.motivo !== null && m.motivo !== 'Outro motivo');

export type DiaMandado = { dia: string; tipo: 'fora' | 'contar'; motivo: (typeof MOTIVOS_DO_DIA)[number] | null } | { dia: string; tipo: 'acabou'; item: string; hora: string };
export function lerDiaMandado(v: unknown, hoje: string): DiaMandado | { erro: string } {
  const o = (v ?? {}) as Dados;
  const tipo = umDe(['fora', 'acabou', 'contar'] as const, o.oQueFazerComODia);
  if (!tipo) return { erro: 'Diga o que houve no dia: fora (o dia foi diferente, e sai da conta), acabou (um item acabou cedo) ou contar (a data de hoje ou de amanhã entra na conta).' };
  const dia = escrito(o.dia, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return { erro: `Falta o dia, AAAA-MM-DD. Hoje é ${hoje}.` };
  if (tipo === 'acabou') {
    const hora = horaDita(o.hora);
    const item = escrito(o.qualItem, 120);
    if (!item || !hora || hora === 'invalida') return { erro: 'Pergunte o que acabou e a que horas.' };
    return { dia, tipo, item, hora };
  }
  if (tipo === 'contar') return { dia, tipo, motivo: null };
  const dito = escrito(o.motivo, 40).toLowerCase();
  const motivo = MOTIVOS_DO_DIA.find((m) => m.toLowerCase() === dito) ?? null;
  if (!motivo) return { erro: `Falta o motivo do dia, um destes: ${MOTIVOS_DO_DIA.join('; ')}. Se não for nenhum, diga que não dá para anotar outro motivo ainda.` };
  return { dia, tipo, motivo };
}

// ─── Os avisos ───────────────────────────────────────────────────────────────

/** Até onde uma mensagem com botões chega inteira. */
export const LETRAS_DA_LISTA = 700;

export function tituloDaLista(loja: string, hoje: string, varias: boolean): string {
  return `Preparo de ${diaDaLoja(hoje)}${varias ? `, ${nome(loja)}` : ''}`;
}
/** As linhas que cabem, e quantas ficaram para a tela. */
export function queCabem(linhas: readonly string[], letras = LETRAS_DA_LISTA): { cabem: string[]; fora: number } {
  const cabem: string[] = [];
  let soma = 0;
  for (const l of linhas) {
    if (soma + l.length + 3 > letras) break;
    cabem.push(l);
    soma += l.length + 3;
  }
  return { cabem, fora: linhas.length - cabem.length };
}

export function textoDoAcaba(l: Pick<LinhaDoPreparo, 'nome' | 'unidade'>, a: VaiAcabar, motivo: string | null): { titulo: string; detalhe: string } {
  const q = (v: number) => quanto(v, l.unidade);
  const ritmo = arredondar(a.porHora, l.unidade);
  return {
    titulo: `${nome(l.nome)} acaba por volta das ${a.acabaAs}`,
    detalhe: [
      `Sobram ${q(a.tem)}${ritmo > 0 ? `, e neste ritmo saem ${q(ritmo)} por hora` : ''}.`,
      a.fazer ? `Mais ${q(a.fazer)} ${a.prontoAs ? `ficam prontos por volta das ${a.prontoAs}` : 'cobrem o resto da noite. Ainda não medi quanto demora'}.` : (motivo ?? 'Quanto fazer, decida você.'),
    ].join(' '),
  };
}

export type SemanaDaConta = { erro: number; semana: number | null; itens: number; oferecem: number; passaram: string[]; pior: { dia: string; erro: number; porque: string | null } | null };
/** Os sete dias que terminaram ontem, com o erro de cada item em cada dia. Nulo: nada medido na semana. */
export function semanaDaConta(contas: readonly ContaDaLoja[]): SemanaDaConta | null {
  const dias = contas.flatMap((c) =>
    c.itens.flatMap((i) => i.ultimos.filter((d) => diasEntre(d.dia, c.hoje) <= 7).flatMap((d) => (d.precisou > 0 ? [{ dia: d.dia, erro: Math.abs(d.previsto - d.precisou) / d.precisou }] : []))),
  );
  if (!dias.length) return null;
  const media = (l: readonly { erro: number }[]) => l.reduce((s, d) => s + d.erro, 0) / l.length;
  const porDia = new Map<string, { erro: number }[]>();
  for (const d of dias) porDia.set(d.dia, [...(porDia.get(d.dia) ?? []), d]);
  const [pior] = [...porDia].map(([dia, l]) => ({ dia, erro: media(l) })).sort((a, b) => b.erro - a.erro || (a.dia < b.dia ? 1 : -1));
  const provas = contas.flatMap((c) => c.itens.map((i) => i.prova)).filter((p) => p.n >= MINIMO_DA_PROVA);
  const itens = contas.flatMap((c) => c.itens);
  return {
    erro: media(dias), semana: provas.length ? provas.reduce((s, p) => s + p.semana, 0) / provas.length : null, itens: itens.length, oferecem: itens.filter((i) => i.conta === 'oferece').length,
    // O teste ao vivo de 14 dias terminou dentro da semana.
    passaram: [...new Set(itens.filter((i) => i.conta === 'oferece' && i.aoVivo.n >= DIAS_AO_VIVO && i.aoVivo.n < DIAS_AO_VIVO + 7).map((i) => nome(i.nome)))].slice(0, 6),
    pior: pior && pior.erro >= 0.2 ? { ...pior, porque: contas.flatMap((c) => c.piores).find((p) => p.dia === pior.dia)?.porque ?? null } : null,
  };
}
export function textoDaSemana(s: SemanaDaConta): string {
  return [
    `Na semana que passou, a conta errou ${pct(s.erro)} em média${s.semana === null ? '' : `; repetir a semana anterior costuma errar ${pct(s.semana)}`}.`,
    `De ${plural(s.itens, 'item', 'itens')}, ${s.oferecem === 1 ? '1 já tem' : `${s.oferecem} já têm`} a ordem oferecida; nos outros eu só mostro.`,
    s.passaram.length ? `${s.passaram.length === 1 ? 'Passou' : 'Passaram'} no teste: ${emLista(s.passaram)}.` : '',
    s.pior ? `O dia que mais fugiu foi ${diaDaLoja(s.pior.dia)}, com ${pct(s.pior.erro)}${s.pior.porque ? ` (${nome(s.pior.porque)})` : '. Se você souber de algo diferente nesse dia, me conte, e ele sai da conta'}.` : '',
  ].filter(Boolean).join(' ');
}

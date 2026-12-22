import { validarAlocacao, type DiaDeTrabalho, type Violacao } from './regras-escala';
import {
  conferirRegrasDaLoja,
  diaComNome,
  diasDe,
  quadroDaEscala,
  regrasDoPeriodo,
  type DiaNaConferencia,
  type NomesDaLoja,
  type RegraNaConferencia,
} from './regras-da-loja';
import { somarDias } from './data';

// A ESCALA DE UM PERÍODO, PARA RESPONDER (fase E5 de `docs/plano-escala-pela-conversa.md`; o protótipo, "No Mister"): quem trabalha e
// quem folga em cada dia, quanta gente falta e quem pode cobrir uma pessoa que faltou. Só leitura e sem banco: usa a mesma conta da
// conferência (`quadroDaEscala`, `conferirRegrasDaLoja`) e a mesma régua de quem escala alguém pela tela (`validarAlocacao`).

/** A vaga de um dia (o posto sem ninguém). */
export type VagaDoDia = { data: string; funcaoId: string | null; horaInicio: string; horaFim: string; oferecida: boolean };

export type EscalaLida = {
  de: string;
  ate: string;
  /** A faixa lida em volta (os domingos e as semanas de antes e de depois): `dias` cobre toda ela, em todas as lojas. */
  janelaDe: string;
  janelaAte: string;
  /** Já com o que aconteceu por cima do que estava escrito (`comOsFatos`). */
  dias: DiaNaConferencia[];
  vagas: VagaDoDia[];
  /** Quem está na escala, mas com a falta anotada: `${pessoa}|${dia}`. */
  faltas: ReadonlySet<string>;
  regras: RegraNaConferencia[];
  fechados: Set<string>;
  nomes: NomesDaLoja;
  hoje: string;
};

export type TurnoDaPessoa = { nome: string; funcao: string; horario: string; faltou?: true };

export type DiaDoPeriodo = {
  data: string;
  dia: string;
  fechada: boolean;
  trabalham: TurnoDaPessoa[];
  folgam: string[];
  ferias: string[];
  afastadas: string[];
  vagas: { funcao: string; horario: string; quantas: number; oferecidas: number }[];
  /** "1 de 2 em Cozinha": o mínimo da loja que o dia não alcança. */
  abaixoDoMinimo: string[];
  /** Quantas pessoas faltam no dia, sem contar duas vezes a vaga que é a falta do mínimo. */
  faltam: number;
};

const hhmm = (h: string | null | undefined) => String(h ?? '').slice(0, 5);
const horario = (z: { horaInicio: string; horaFim: string }) => `${hhmm(z.horaInicio)} às ${hhmm(z.horaFim)}`;
const emOrdem = (a: string, b: string) => a.localeCompare(b, 'pt-BR') || (a < b ? -1 : a > b ? 1 : 0);

/** Cada dia do período: quem trabalha, quem folga, quem está fora e quanta gente falta. */
export function diasDoPeriodo(l: EscalaLida): DiaDoPeriodo[] {
  const regras = regrasDoPeriodo(l.regras, l.de, l.ate);
  const q = quadroDaEscala(l, regras);
  const nome = (p: string) => l.nomes.pessoas.get(p) ?? 'Pessoa sem nome';
  const funcao = (f: string | null) => (f ? (l.nomes.funcoes.get(f) ?? '') : '');
  // Quem é desta loja agora: tem turno nela até 14 dias antes ou depois do período (quem só trabalha em outra loja não "folga" aqui).
  const [antes, depois] = [somarDias(l.de, -14), somarDias(l.ate, 14)];
  const daqui = [...new Set(l.dias.filter((d) => d.daLoja && d.data >= antes && d.data <= depois).map((d) => d.colaboradorId))];
  const minimos = conferirRegrasDaLoja(l).filter((r) => r.tipo === 'minimo_do_dia');
  const grupoDe = new Map(regras.filter((r) => r.tipo === 'minimo_do_dia').map((r) => [r.id, new Set((r.params as { funcaoIds: string[] }).funcaoIds)]));

  return diasDe(l.de, l.ate).map((d): DiaDoPeriodo => {
    const la = q.daLojaNoDia.get(d) ?? [];
    const fora = (qual: 'ferias' | 'afastamento') => daqui.filter((p) => q.ausencia(p, d) === qual).map(nome).sort(emOrdem);
    const vagasDoDia = l.vagas.filter((v) => v.data === d);
    const vagas = new Map<string, DiaDoPeriodo['vagas'][number]>();
    for (const v of vagasDoDia) {
      const k = `${v.funcaoId}|${horario(v)}`;
      const g = vagas.get(k) ?? { funcao: funcao(v.funcaoId), horario: horario(v), quantas: 0, oferecidas: 0 };
      g.quantas++;
      if (v.oferecida) g.oferecidas++;
      vagas.set(k, g);
    }
    // A vaga de uma função do grupo e a falta do mínimo dele são a mesma pessoa que falta: vale o maior dos dois.
    const soltas = [...vagasDoDia];
    let faltam = 0;
    const abaixoDoMinimo: string[] = [];
    for (const m of minimos) {
      const o = m.ocorrencias.find((x) => x.data === d);
      const grupo = grupoDe.get(m.regraId);
      const minhas = soltas.filter((v) => v.funcaoId && grupo?.has(v.funcaoId));
      for (const v of minhas) soltas.splice(soltas.indexOf(v), 1);
      faltam += Math.max(minhas.length, o?.faltam ?? 0);
      if (o) abaixoDoMinimo.push(o.msg.replace(/^[^:]+: /, '').replace(/\.$/, ''));
    }
    return {
      data: d,
      dia: diaComNome(d),
      fechada: q.fechados.has(d),
      trabalham: la
        .map((z) => ({ nome: nome(z.colaboradorId), funcao: funcao(z.funcaoId), horario: horario(z), ...(l.faltas.has(`${z.colaboradorId}|${d}`) ? { faltou: true as const } : {}) }))
        .sort((a, b) => emOrdem(a.horario, b.horario) || emOrdem(a.nome, b.nome)),
      folgam: daqui.filter((p) => q.folga(p, d)).map(nome).sort(emOrdem),
      ferias: fora('ferias'),
      afastadas: fora('afastamento'),
      vagas: [...vagas.values()].sort((a, b) => emOrdem(a.funcao, b.funcao) || emOrdem(a.horario, b.horario)),
      abaixoDoMinimo,
      faltam: faltam + soltas.length,
    };
  });
}

/** Quem trabalha na loja, como a conferência de uma pessoa precisa. */
export type PessoaParaCobrir = {
  id: string;
  nome: string;
  /** A função do posto que ela mais usa na escala. */
  funcaoId: string;
  jornadaTipo: string | null;
  domingoQuinzenal: boolean;
  menor18: boolean;
  admissaoPendente: boolean;
  intermitente: boolean;
  /** Por que ela não entra na escala agora (admissão pendente, desligamento); nulo = entra. */
  motivo: string | null;
};

export type QuemCobre = {
  podem: { nome: string; funcao: string; avisos: string[] }[];
  naoPodem: { nome: string; funcao: string; motivos: string[] }[];
  /** Faz outra função, está livre no dia e nenhuma regra da loja diz que ela conta como a que falta. */
  livresDeOutraFuncao: { nome: string; funcao: string }[];
  /** Entram pelo turno oferecido, na tela da Escala. */
  intermitentes: string[];
};

const chaveDaViolacao = (v: Violacao) => `${v.regra}|${v.msg}`;

/**
 * Quem pode cobrir o turno de `ausente` no dia: quem faz a mesma função (ou uma que a loja diz que conta como ela), está livre no dia
 * e, com o dia a mais, segue dentro da lei e das regras obrigatórias da loja. Cada recusa vai com o motivo.
 */
export function quemPodeCobrir(l: EscalaLida, turno: DiaNaConferencia, gente: PessoaParaCobrir[]): QuemCobre {
  const d = turno.data;
  // As regras que olham em volta do dia: a semana de antes e a de depois (a emenda do domingo, o "nunca juntas", o rodízio).
  const de = somarDias(d, -7);
  const ate = somarDias(d, 7);
  const q = quadroDaEscala({ ...l, de: d, ate: d }, regrasDoPeriodo(l.regras, d, d));
  const funcao = (f: string | null) => (f ? (l.nomes.funcoes.get(f) ?? '') : '');
  const base = l.dias.filter((x) => !(x.colaboradorId === turno.colaboradorId && x.data === d && x.turnoId === turno.turnoId && x.daLoja));
  const conferir = (dias: DiaNaConferencia[]) => conferirRegrasDaLoja({ ...l, de, ate, dias });
  const antes = new Set(conferir(base).flatMap((r) => r.ocorrencias.map((o) => `${r.regraId}|${o.msg}`)));

  const doDia = q.daLojaNoDia.get(d) ?? [];
  const cobrem = regrasDoPeriodo(l.regras, d, d)
    .filter((r) => r.tipo === 'quem_cobre')
    .map((r) => r.params as { cobre: string; coberta: string; aPartirDe: number })
    .filter((p) => p.coberta === turno.funcaoId);
  const contaComo = (f: string) =>
    cobrem.some((p) => p.cobre === f && new Set(doDia.filter((z) => z.funcaoId === f).map((z) => z.colaboradorId)).size + 1 >= p.aPartirDe);

  const out: QuemCobre = { podem: [], naoPodem: [], livresDeOutraFuncao: [], intermitentes: [] };
  for (const p of [...gente].sort((a, b) => emOrdem(a.nome, b.nome) || emOrdem(a.id, b.id))) {
    if (p.id === turno.colaboradorId) continue;
    if (p.intermitente) {
      out.intermitentes.push(p.nome);
      continue;
    }
    const quem = { nome: p.nome, funcao: funcao(p.funcaoId) };
    const mesma = !!turno.funcaoId && (p.funcaoId === turno.funcaoId || contaComo(p.funcaoId));
    const fora = q.ausencia(p.id, d);
    if (!mesma) {
      if (!p.motivo && !fora && !q.trabalha(p.id, d)) out.livresDeOutraFuncao.push(quem);
      continue;
    }
    if (q.trabalha(p.id, d)) {
      out.naoPodem.push({ ...quem, motivos: ['já trabalha neste dia'] });
      continue;
    }
    if (p.motivo || fora) {
      out.naoPodem.push({ ...quem, motivos: [p.motivo ?? (fora === 'ferias' ? 'está de férias' : 'está afastada')] });
      continue;
    }
    const outras: DiaDeTrabalho[] = l.dias
      .filter((x) => x.colaboradorId === p.id)
      .map((x) => ({ data: x.data, turno: { horaInicio: x.horaInicio, horaFim: x.horaFim, pausaInicio: x.pausaInicio, pausaFim: x.pausaFim } }));
    const daLei = validarAlocacao({
      jornadaTipo: p.jornadaTipo,
      data: d,
      turno: { horaInicio: turno.horaInicio, horaFim: turno.horaFim, pausaInicio: turno.pausaInicio, pausaFim: turno.pausaFim },
      outras,
      domingoQuinzenal: p.domingoQuinzenal,
      menor18: p.menor18,
      admissaoPendente: p.admissaoPendente,
    });
    // O mínimo do dia fica fora da comparação: uma pessoa a mais nunca o piora ("0 de 2" vira "1 de 2").
    const novas = conferir([...base, { ...turno, colaboradorId: p.id, funcaoId: p.funcaoId }]).filter((r) => r.tipo !== 'minimo_do_dia').flatMap((r) =>
      r.ocorrencias.filter((o) => !antes.has(`${r.regraId}|${o.msg}`)).map((o) => ({ forca: r.forca, msg: o.msg })),
    );
    const motivos = [
      ...new Map(daLei.filter((v) => v.nivel === 'bloqueio').map((v) => [chaveDaViolacao(v), v.msg])).values(),
      ...novas.filter((n) => n.forca === 'obrigatoria').map((n) => `quebra uma regra da loja: ${n.msg}`),
    ];
    if (motivos.length) out.naoPodem.push({ ...quem, motivos });
    else
      out.podem.push({
        ...quem,
        avisos: [
          ...new Map(daLei.map((v) => [chaveDaViolacao(v), v.msg])).values(),
          ...novas.map((n) => `sai de uma preferência da loja: ${n.msg}`),
        ],
      });
  }
  return out;
}

import { randomInt, randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { BancoDasCampanhas, naLoja, type LojaDoTeste } from '../campanhas-com-teto/banco-das-campanhas.teste-spec';
import type { LinhaDaConferencia } from '../prazos-pessoas/banco-dos-prazos.teste-spec';
import { FICHAS_DO_DESENHO, diasMarcados, respostasDe, type FichaDoDesenho } from './fichas-do-desenho.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O banco de verdade das vagas em ordem: o das Campanhas (o mesmo teto que o aviso da vaga gasta) com a conversa do WhatsApp (215 e 342) e a daqui
// (664) por cima. Tudo num schema só da spec.

export { AGORA, HOJE, MES, naLoja, recusaDe, SO_O_RELOGIO, URL_PG, type LojaDoTeste } from '../campanhas-com-teto/banco-das-campanhas.teste-spec';

export const DESTA_FRENTE_DAS_VAGAS = '664_vagas_em_ordem';
const CADEIA = ['215_whatsapp_mensagem', '342_robo_pausa_e_config'];
/** Dos filhos para os pais. */
const DAS_VAGAS = [
  'entrevista_horario', 'entrevista_convite', 'vaga_aberta', 'vaga_ajuste', 'vaga_aviso', 'vaga_abertura', 'pre_entrevista', 'candidato_decisao', 'candidato_evento', 'candidato_experiencia',
  'candidato', 'vaga_qr', 'vaga_pagina', 'whatsapp_mensagem', 'robo_pausa',
];

/** O que saiu pelo WhatsApp da loja, de mentira. */
export type Recado = { para: string; texto: string; link: string | null };

export interface Desenho {
  presidente: AuthUser;
  /** Da Loja Centro. */
  gerente: AuthUser;
  gerenteDoNorte: AuthUser;
  chapa: string;
  salao: string;
  /** As fichas pelo primeiro nome, em minúsculas. */
  fichas: Record<string, string>;
}

export class BancoDasVagas extends BancoDasCampanhas {
  conferenciaDasVagas: LinhaDaConferencia[] = [];

  override async montar(): Promise<void> {
    await super.montar();
    for (const nome of [...CADEIA, DESTA_FRENTE_DAS_VAGAS]) await this.aplicar(nome);
    const r = await this.aplicar(DESTA_FRENTE_DAS_VAGAS);
    this.conferenciaDasVagas = (Array.isArray(r) ? r[r.length - 1] : r).rows;
  }

  override async limpar(): Promise<void> {
    await this.esvaziar(DAS_VAGAS);
    await super.limpar();
  }

  /** A Página de vagas de uma loja, com as funções abertas. */
  async pagina(loja: LojaDoTeste, abertas: Record<string, string>, o: { t?: string; ligada?: boolean; idade?: number; fechadas?: Record<string, string> } = {}): Promise<string> {
    const funcoes = (de: Record<string, string>, aberta: boolean) => Object.entries(de).map(([codigo, nome]) => ({ codigo, nome, salario: '', lideranca: false, aberta }));
    const codigo = `loja-${randomUUID().slice(0, 12)}`;
    await this.novo('vaga_pagina', {
      tenant_id: o.t ?? this.T, unidade_id: loja.id, codigo, ligada: o.ligada ?? true, funcoes: JSON.stringify([...funcoes(abertas, true), ...funcoes(o.fechadas ?? {}, false)]),
      beneficios: JSON.stringify(['Comida no turno', 'Vale-transporte']), idade_minima: o.idade ?? 18,
    });
    return codigo;
  }

  vaga = (loja: LojaDoTeste, funcao: string, o: Record<string, unknown> & { t?: string } = {}): Promise<string> => {
    const { t = this.T, ...campos } = o;
    return this.novo('vaga_aberta', {
      tenant_id: t, unidade_id: loja.id, funcao, dias: ['sex', 'sab', 'dom'], entrada: '18:00', saida: '02:00', aberta_em: naLoja('2027-03-29', '10:00'), aberta_por_nome: 'Paula Presidente', ...campos,
    });
  };

  /** Uma ficha como a página de vagas a grava, com o que o teste quiser diferente. */
  async ficha(loja: LojaDoTeste, campos: Record<string, unknown> & { t?: string; tempo?: string; descricao?: string } = {}): Promise<string> {
    const { t = this.T, tempo, descricao, ...resto } = campos;
    const id = await this.novo('candidato', {
      tenant_id: t, unidade_id: loja.id, protocolo: randomUUID().slice(0, 12).toUpperCase(), telefone: this.telefone(), nome: 'Alguém', maior_de_18: true, tipo_vaga: 'horista',
      dias: ['sex', 'sab', 'dom'], turno: 'tanto', funcoes: ['chapa'], experiencia: tempo ? 'sim' : 'primeiro', comeca: 'imediato', consentimento_em: naLoja('2027-04-01', '10:00'),
      consentimento_versao: 'teste', expurgo_em: '2028-04-01', recebido_em: naLoja('2027-04-10', '12:00'), ...resto,
    });
    if (tempo) await this.novo('candidato_experiencia', { candidato_id: id, tenant_id: t, tipo: 'trabalho', ordem: 1, empresa: 'Lanchonete', funcao: 'Chapa', tempo, vinculo: 'carteira', descricao: descricao ?? null });
    return id;
  }

  private async fichaDoDesenho(x: FichaDoDesenho, i: number): Promise<string> {
    const r = respostasDe(x);
    return this.ficha(x.vaga === 'chapa' ? this.centro : this.norte, {
      nome: `${x.nome} Souza`, funcoes: [x.vaga], maior_de_18: r.maiorDe18, experiencia: r.experiencia, dias: diasMarcados(x), turno: r.turno, comeca: r.comeca, tempo: r.tempos[0],
      recebido_em: naLoja(x.chegou, '12:00'), respostas: JSON.stringify(x.diz ? { sobre: x.diz } : {}),
      // As 14 da chapa: 9 pela página, 3 pelo texto da Catho e 2 pelo do Sine.
      origem: x.vaga === 'salao' || i < 9 ? null : i < 12 ? 'catho' : 'sine',
    });
  }

  /** As duas vagas, as 17 fichas e os 7 horários do protótipo, com a entrevista de Cris já marcada. */
  async desenho(o: { fichas?: boolean } = {}): Promise<Desenho> {
    const quem = await this.quemMexe();
    await this.novo('cardapio_config', { tenant_id: this.T, token: `vagas-${randomUUID()}`, nome_publico: 'Burger da Praça', provedor: 'evolution' });
    await this.pagina(this.centro, { chapa: 'Chapa' }, { fechadas: { caixa: 'Caixa' } });
    await this.pagina(this.norte, { salao: 'Salão' });
    const chapa = await this.vaga(this.centro, 'chapa');
    const salao = await this.vaga(this.norte, 'salao', { entrada: '17:00', saida: '23:00', aberta_em: naLoja('2027-04-05', '10:00') });
    const fichas: Record<string, string> = {};
    if (o.fichas !== false) for (const [i, x] of FICHAS_DO_DESENHO.entries()) fichas[x.nome.toLowerCase()] = await this.fichaDoDesenho(x, i);
    const horarios = [
      ['14', '15:00'], ['14', '15:30'], ['14', '16:00'], ['15', '15:00'], ['15', '15:30'],
    ].map(([d, h]) => this.horario(this.centro, `2027-04-${d}`, h));
    await Promise.all([...horarios, this.horario(this.norte, '2027-04-14', '16:00'), this.horario(this.norte, '2027-04-14', '16:30')]);
    if (fichas.cris) await this.marcada(fichas.cris, this.centro, chapa, naLoja('2027-04-14', '15:00'));
    return { ...quem, chapa, salao, fichas };
  }

  horario = (loja: LojaDoTeste, dia: string, hora: string, t = this.T): Promise<string> =>
    this.novo('entrevista_horario', { tenant_id: t, unidade_id: loja.id, inicio: naLoja(dia, hora), criado_por_nome: 'Gil Gerente' });

  /** A entrevista já escolhida pela pessoa, no horário que a loja abriu. */
  async marcada(candidatoId: string, loja: LojaDoTeste, vagaId: string, inicio: string): Promise<string> {
    const convite = await this.novo('entrevista_convite', {
      tenant_id: this.T, unidade_id: loja.id, candidato_id: candidatoId, vaga_id: vagaId, codigo_hash: randomUUID(), vence_em: naLoja('2027-04-17', '10:00'), pedido: randomUUID(), saiu_por: 'regem',
      criado_em: naLoja('2027-04-10', '10:00'), criado_por_nome: 'Gil Gerente', escolheu_em: naLoja('2027-04-10', '11:00'),
    });
    await this.q(`update entrevista_horario set convite_id = $1, tomado_em = $2 where unidade_id = $3 and inicio = $4`, [convite, naLoja('2027-04-10', '11:00'), loja.id, inicio]);
    await this.q(`update candidato set entrevista_em = $2, situacao = 'entrevista' where id = $1`, [candidatoId, inicio]);
    return convite;
  }

  /** Gente no banco de talentos que aceitou mensagens. */
  async noBanco(n: number, funcao = 'chapa', loja = this.centro, campos: Record<string, unknown> = {}): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 0; i < n; i++)
      ids.push(await this.ficha(loja, { nome: `Pessoa ${String(i).padStart(3, '0')} do Banco`, situacao: 'banco', funcoes: [funcao], comunicacao_aceita_em: naLoja('2027-02-01', '10:00'), ...campos }));
    return ids;
  }

  /** Da página à contratação, com os números do desenho: 212, 96, 61, 9 e 2. As 17 fichas de `desenho()` já contam. */
  async oCaminho(): Promise<void> {
    const { T, centro, norte } = this;
    await this.q(
      `insert into vaga_abertura (tenant_id, unidade_id, dia, origem, aberturas) values ($1, $2, '2027-04-02', '', 150), ($1, $3, '2027-04-09', '', 62), ($1, $2, '2027-03-13', '', 40)`,
      [T, centro.id, norte.id],
    );
    // 44 que terminaram a conversa, 17 que pararam na condução e 18 que pararam antes ou depois dela.
    const conversas = [...Array(44).fill('fim'), ...Array(9).fill('bairro'), ...Array(5).fill('gasto'), ...Array(3).fill('volta'), ...Array(12).fill('dias'), ...Array(6).fill('adaptacao')];
    await this.q(
      `insert into pre_entrevista (tenant_id, unidade_id, telefone, passo, canal, situacao, iniciada_em, atividade_em, expurgo_em)
       select $1, $2, '2197' || lpad(x.i::text, 7, '0'), x.passo, 'evolution', case when x.passo = 'fim' then 'concluida' when x.i % 2 = 0 then 'desistiu' else 'vencida' end, $4, $4, '2027-07-01'
         from unnest($3::text[]) with ordinality as x(passo, i)`,
      [T, centro.id, conversas, naLoja('2027-04-05', '19:00')],
    );
    // Quem fez a entrevista chegou antes destes 30 dias, e por isso não conta de novo como ficha.
    const fizeram = await Promise.all(
      Array.from({ length: 9 }, (_, i) => this.ficha(centro, { nome: `Entrevistada ${i}`, situacao: 'banco', recebido_em: naLoja('2027-02-20', '12:00'), entrevista_em: naLoja('2027-04-07', `1${i}:00`) })),
    );
    for (const id of fizeram.slice(0, 2)) await this.novo('candidato_evento', { candidato_id: id, tenant_id: T, tipo: 'situacao', texto: 'Contratada', de: 'aprovado', para: 'contratado', criado_em: naLoja('2027-04-09', '12:00') });
  }

  /** O WhatsApp da loja, de mentira. `falha` devolve o erro com que o próximo recado cai. */
  recados(o: { falha?: (r: Recado) => Error | null } = {}): { saidas: Recado[]; cloud: any; whatsapp: any } {
    const saidas: Recado[] = [];
    const sair = async (r: Recado) => {
      const erro = o.falha?.(r);
      if (erro) throw erro;
      saidas.push(r);
    };
    return {
      saidas,
      cloud: { enviarTexto: (_t: string, para: string, texto: string) => sair({ para, texto, link: null }), enviarLink: (_t: string, para: string, texto: string, url: string) => sair({ para, texto, link: url }) },
      whatsapp: { enviar: (_t: string, para: string, texto: string) => sair({ para, texto, link: /https?:\/\/\S+/.exec(texto)?.[0] ?? null }) },
    };
  }
  /** A pessoa falou com a loja nas últimas 24 horas: o recado pode sair pelo número da loja. O banco vive hoje, e não em 2027. */
  async conversou(candidatoId: string): Promise<void> {
    await this.q(
      `insert into pre_entrevista (tenant_id, unidade_id, telefone, candidato_id, passo, canal, situacao, iniciada_em, atividade_em, expurgo_em)
       select tenant_id, unidade_id, telefone, id, 'fim', 'evolution', 'concluida', now() - interval '1 year', now(), '2099-12-31' from candidato where id = $1`, [candidatoId],
    );
  }

  // ─── o que ficou gravado ───────────────────────────────────────────────

  situacaoDe = async (id: string): Promise<string> => (await this.q(`select situacao from candidato where id = $1`, [id]))[0].situacao;
  situacoesDasFichas = (): Promise<{ id: string; situacao: string }[]> =>
    this.q(`select id::text as id, situacao from candidato where tenant_id = any($1::uuid[]) order by id`, [[this.T, this.T2]]);
  sorteado = (): string => String(randomInt(1e14));
}

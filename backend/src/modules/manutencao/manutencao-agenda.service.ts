import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { diaDito, quandoDito } from '../cozinha/cozinha-textos';
import { nomeCurto } from '../etiqueta-validade/etiqueta-conteudo';
import type { DesfazerDto, FalhaDto, FeitoDto, ServicoMudadoDto, ServicoNovoDto } from './dto/manutencao.dto';
import { FOLGA_DA_EMPRESA, mesmoPrazo, prazoQueNaoDa, registrosQueValem } from './manutencao-contas';
import { lerAparelhos, lerRegistros, lerServicos, type ServicoLido } from './manutencao-dados';
import { papelServe } from './manutencao-papel';
import { ManutencaoPrazosService, prazoPedido, type RegrasDaLoja, SEM_PRAZO } from './manutencao-prazos.service';
import {
  anotarNaTrilha,
  conferirDia,
  conflito,
  cortar,
  emMs,
  type Executor,
  exigirQuemMuda,
  fotoDaEmpresa,
  type Gravado,
  instante,
  linhas,
  type Loja,
  lojaDaEscrita,
  lojaDaLinha,
  naoAchei,
  naoAcheiOAparelho,
  naoAcheiOServico,
  outraNoLugar,
  podeMudar,
  proibido,
  recusar,
  TEXTOS,
  travarALoja,
} from './manutencao.comum';
import { ehServico, serveAoAparelho, type ServicoDoCatalogo, servicoDaChave } from './prazos-sugeridos';

/** Quantas anotações se leem para saber se o prazo não está dando. */
const PARA_A_PROPOSTA = 60;

/** O que o cadastro da manutenção guarda e a pessoa muda. */
type Cadastro = Pick<
  ServicoLido,
  | 'nome'
  | 'que'
  | 'prazo'
  | 'origem'
  | 'origemTexto'
  | 'origemUrl'
  | 'empresa'
  | 'empresaNome'
  | 'folga'
  | 'ultimaInformada'
  | 'cabe'
  | 'tem'
  | 'temNoDia'
  | 'temEm'
  | 'porDia'
  | 'papelId'
  | 'emUso'
>;
const EM_BRANCO = { ...SEM_PRAZO, empresaNome: null, folga: null, ultimaInformada: null, cabe: null, tem: null, temNoDia: null, temEm: null, porDia: null, papelId: null, emUso: true } as const;

/** De que serviço se fala, e o que vale agora para conferir o que veio. */
interface Onde {
  c: ServicoDoCatalogo;
  aparelhoId: string | null;
  quandoEncher: boolean;
  hoje: string;
  agora: number;
  regras: RegrasDaLoja;
  daProposta: Parameters<typeof prazoPedido>[4];
}

/** O cadastro com o que veio: ausente fica como estava, nulo tira. Toda recusa sai daqui, antes de gravar. */
function cadastroDepois(antes: Cadastro, dto: Partial<Omit<ServicoMudadoDto, 'versao'>>, o: Onde): Cadastro {
  const { c, hoje } = o;
  if (dto.nome !== undefined && o.aparelhoId) recusar('O nome é o do aparelho: ele muda na ficha.', 'NOME_SEM_LUGAR');
  if (dto.que !== undefined && c.que) recusar('Este serviço já tem o nome dele.', 'QUE_SEM_LUGAR');
  const nome = dto.nome === undefined ? antes.nome : cortar(dto.nome, 60);
  const que = dto.que === undefined ? antes.que : cortar(dto.que, 80);
  if (!nome) recusar('Diga o que vai ser cuidado.', 'FALTA_O_NOME');
  if (!que) recusar('Diga qual é o serviço.', 'FALTA_O_QUE');

  const empresa = dto.empresa ?? antes.empresa;
  if (!empresa && (dto.empresaNome || dto.folga !== undefined)) recusar('O nome e os dias de folga são de quando uma empresa faz.', 'FOLGA_SEM_EMPRESA');
  if (!o.quandoEncher && [dto.cabe, dto.tem, dto.porDia].some((n) => n !== undefined && n !== null))
    recusar('Quanto cabe e quanto tem são do que se chama quando enche.', 'RECIPIENTE_SEM_LUGAR');
  const cabe = dto.cabe === undefined ? antes.cabe : dto.cabe;
  const tem = dto.tem === undefined ? { tem: antes.tem, temNoDia: antes.temNoDia, temEm: antes.temEm } : { tem: dto.tem, temNoDia: dto.tem === null ? null : hoje, temEm: dto.tem === null ? null : o.agora };
  if (cabe !== null && tem.tem !== null && tem.tem > cabe) recusar('Tem mais do que cabe: confira os dois números.', 'TEM_MAIS_DO_QUE_CABE');
  if (dto.ultimaEm) conferirDia(dto.ultimaEm, hoje);
  return {
    nome,
    que,
    ...prazoPedido(dto, c, antes, o.regras, o.daProposta),
    empresa,
    // A equipe da casa não tem nome de empresa nem folga própria: vale a do ajuste da loja.
    empresaNome: !empresa ? null : dto.empresaNome === undefined ? antes.empresaNome : dto.empresaNome && cortar(dto.empresaNome, 60),
    folga: !empresa ? null : (dto.folga ?? antes.folga ?? c.folga ?? FOLGA_DA_EMPRESA),
    ultimaInformada: dto.ultimaEm === undefined ? antes.ultimaInformada : dto.ultimaEm,
    cabe,
    ...tem,
    porDia: dto.porDia === undefined ? antes.porDia : dto.porDia,
    papelId: dto.papelId === undefined ? antes.papelId : dto.papelId && dto.papelId.toLowerCase(),
    emUso: dto.emUso ?? antes.emUso,
  };
}

/** O mesmo pedido de cadastro que já tinha chegado? Compara o que a pessoa mandou, e não o que saiu dele. */
function mesmoPedido(ja: ServicoLido, dto: ServicoNovoDto): boolean {
  const igual = <T>(veio: T | null | undefined, gravado: T | null) => veio === undefined || veio === gravado;
  return (
    ja.chave === dto.chave &&
    ja.aparelhoId === (dto.aparelhoId?.toLowerCase() ?? null) &&
    ja.empresa === dto.empresa &&
    (dto.origem ?? null) === ja.origem &&
    (!dto.origem || mesmoPrazo(ja.prazo, { n: dto.prazoN!, u: dto.prazoUnidade! })) &&
    igual(dto.nome && cortar(dto.nome, 60), ja.nome) &&
    igual(dto.que && cortar(dto.que, 80), ja.que) &&
    igual(dto.empresaNome && cortar(dto.empresaNome, 60), ja.empresaNome) &&
    igual(dto.folga, ja.folga) &&
    igual(dto.ultimaEm, ja.ultimaInformada) &&
    igual(dto.cabe, ja.cabe) &&
    igual(dto.tem, ja.tem) &&
    igual(dto.porDia, ja.porDia)
  );
}

const valorDoPrazo = (s: Pick<Cadastro, 'prazo' | 'origem' | 'origemTexto'>) => (s.prazo ? { n: s.prazo.n, unidade: s.prazo.u, origem: s.origem, texto: s.origemTexto } : null);
const naTrilha = (c: Cadastro) => ({
  nome: c.nome,
  que: c.que,
  prazo: valorDoPrazo(c),
  empresa: c.empresa,
  empresaNome: c.empresaNome,
  folga: c.folga,
  ultima: c.ultimaInformada,
  cabe: c.cabe,
  tem: c.tem === null ? null : { litros: c.tem, dia: c.temNoDia },
  porDia: c.porDia,
  papel: c.papelId,
  naAgenda: c.emUso,
});

/** Uma anotação pronta para gravar. */
interface Anotacao {
  dia: string;
  quemFez: string | null;
  valorCentavos: number | null;
  fotoRef: string | null;
  nota: string | null;
  desfazId: string | null;
  /** O que a trilha diz além do serviço e do dia. Quanto custou, nunca. */
  detalhe: Record<string, unknown>;
}
interface AnotacaoGravada extends Omit<Anotacao, 'detalhe'> {
  servicoId: string;
  tipo: string;
  por: string | null;
}
interface PedidoDeAnotar {
  tipo: 'feito' | 'falha' | 'desfez';
  acao: string;
  id: string;
  versao: string;
  /** A mesma anotação, repetida pela rede ou por dois toques? */
  mesma: (ja: AnotacaoGravada) => boolean;
  conferir: (tx: Executor, s: ServicoLido, hoje: string) => Promise<Anotacao>;
}

/**
 * A AGENDA: cadastrar e mudar a manutenção (o gerente da loja e o presidente) e as anotações dela (quem está na loja com a permissão da
 * manutenção): "já foi feito", "deu problema antes da hora" e "desfazer". Anotação é só acréscimo: errou, entra uma linha que desfaz.
 */
@Injectable()
export class ManutencaoAgendaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly prazos: ManutencaoPrazosService,
  ) {}

  // ───────────────────────────────────────────── o cadastro ───────────────────────────────────

  async incluir(u: AuthUser, unidade: string | null, dto: ServicoNovoDto, agora = Date.now()): Promise<Gravado> {
    exigirQuemMuda(u);
    if (!ehServico(dto.chave)) recusar('Escolha o serviço da lista.', 'SERVICO_INVALIDO');
    const loja = await lojaDaEscrita(this.db, u, unidade, dto.lojaId);
    const hoje = relogioDaLoja(loja.fuso).dia(agora);
    const id = dto.id.toLowerCase();
    const c = servicoDaChave(dto.chave);
    // Lidas antes da transação: a regra da cidade é da distribuição, e não muda com ela.
    const regras = await this.prazos.daLoja(u.tenantId, loja.id, hoje);
    const repetido = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await travarALoja(tx, loja.id);
        const [ja] = await lerServicos(tx, u.tenantId, [loja.id], { id });
        if (ja && mesmoPedido(ja, dto)) return true;
        if (ja) throw outraNoLugar('SERVICO_JA_GRAVADO');
        const a = await this.aparelhoDe(tx, u.tenantId, loja.id, dto.aparelhoId ?? null);
        if (!serveAoAparelho(c, a?.tipo ?? null)) recusar('Este serviço não é deste aparelho. Escolha de novo.', 'SERVICO_SEM_LUGAR');
        const onde: Onde = { c, aparelhoId: a?.id ?? null, quandoEncher: c.quandoEncher, hoje, agora, regras, daProposta: null };
        const novo = cadastroDepois({ ...EM_BRANCO, nome: a?.nome ?? c.nome ?? '', que: c.que, empresa: dto.empresa }, dto, onde);
        await this.conferirRepetido(tx, u.tenantId, loja.id, { id, chave: c.chave, aparelhoId: onde.aparelhoId }, novo);
        const criado = linhas(
          await tx.execute(sql`
            insert into manutencao_servico (id, tenant_id, unidade_id, aparelho_id, chave, nome, que, prazo_n, prazo_unidade, origem, origem_texto, origem_url, empresa, empresa_nome, folga,
                                            ultima_em, quando_encher, cabe, tem, tem_dia, tem_em, por_dia, papel_tipo, por, por_nome)
            values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${onde.aparelhoId}::uuid, ${c.chave}, ${novo.nome}, ${novo.que}, ${novo.prazo?.n ?? null}::int, ${novo.prazo?.u ?? null}::text,
                    ${novo.origem}::text, ${novo.origemTexto}::text, ${novo.origemUrl}::text, ${novo.empresa}, ${novo.empresaNome}::text, ${novo.folga}::int, ${novo.ultimaInformada}::date,
                    ${c.quandoEncher}, ${novo.cabe}::numeric, ${novo.tem}::numeric, ${novo.temNoDia}::date, ${novo.temEm === null ? sql`null` : instante(novo.temEm)}, ${novo.porDia}::numeric,
                    ${c.papel}::text, ${u.colaboradorId}::uuid, ${u.nome ?? null}::text)
            on conflict (id) do nothing returning id`),
        );
        if (!criado.length) throw outraNoLugar('SERVICO_JA_GRAVADO');
        await anotarNaTrilha(this.auditoria, tx, u, { lojaId: loja.id, entidade: 'manutencao_servico', id, acao: 'incluiu_manutencao_na_agenda', detalhe: naTrilha(novo) });
        return false;
      }),
    );
    return { id, repetido, texto: 'Está na agenda.' };
  }

  /** O aparelho escolhido, desta loja e em uso. Nulo = o serviço é da loja. */
  private async aparelhoDe(tx: Executor, tenantId: string, lojaId: string, aparelhoId: string | null) {
    if (!aparelhoId) return null;
    const [a] = await lerAparelhos(tx, tenantId, [lojaId], { id: aparelhoId });
    if (!a) throw naoAcheiOAparelho();
    if (!a.emUso) throw conflito('Este aparelho está fora de uso.', 'FORA_DE_USO');
    return a;
  }

  /** A mesma manutenção duas vezes na agenda avisaria em dobro. A comparação do nome é toda do banco. */
  private async conferirRepetido(tx: Executor, tenantId: string, lojaId: string, s: { id: string; chave: string; aparelhoId: string | null }, c: Pick<Cadastro, 'nome' | 'que'>): Promise<void> {
    const [outro] = linhas(
      await tx.execute(sql`
        select 1 as ha from manutencao_servico
         where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and em_uso and id <> ${s.id}::uuid and chave = ${s.chave}
           and aparelho_id is not distinct from ${s.aparelhoId}::uuid and (aparelho_id is not null or lower(btrim(nome)) = lower(${c.nome}))
           and (chave <> 'outro' or lower(btrim(que)) = lower(${c.que})) limit 1`),
    );
    if (outro) throw conflito('Esta manutenção já está na agenda desta loja.', 'SERVICO_REPETIDO');
  }

  async mudar(u: AuthUser, unidade: string | null, id: string, dto: ServicoMudadoDto, agora = Date.now()): Promise<Gravado> {
    exigirQuemMuda(u);
    const onde = await lojaDaLinha(this.db, u, unidade, 'manutencao_servico', id, agora);
    if (!onde) throw naoAcheiOServico();
    const { loja, hoje } = onde;
    const regras = await this.prazos.daLoja(u.tenantId, loja.id, hoje);
    const feito = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await travarALoja(tx, loja.id);
        const [antes] = await lerServicos(tx, u.tenantId, [loja.id], { id, travar: true });
        if (!antes) throw naoAcheiOServico();
        if (antes.versao !== dto.versao) throw await this.mudouNoMeio(tx, u.tenantId, antes, dto.versao, loja, agora);
        const volta = dto.emUso === true && !antes.emUso;
        if (!antes.emUso && !volta) throw conflito('Esta manutenção está fora da agenda. Volte com ela antes de mudar.', 'FORA_DA_AGENDA');
        if (!antes.aparelhoEmUso) throw conflito('O aparelho desta manutenção está fora de uso.', 'FORA_DE_USO');
        const c = servicoDaChave(antes.chave);
        const depois = cadastroDepois(antes, dto, {
          c,
          aparelhoId: antes.aparelhoId,
          quandoEncher: antes.quandoEncher,
          hoje,
          agora,
          regras,
          daProposta: dto.origem === 'loja' ? await this.daProposta(tx, u.tenantId, antes, c) : null,
        });
        const [a, d] = [naTrilha(antes), naTrilha(depois)];
        // Dizer de novo quanto tem é sempre notícia: os mesmos litros, vistos hoje, empurram a data.
        const mudou = (Object.keys(d) as (keyof typeof d)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(d[k]) || (k === 'tem' && typeof dto.tem === 'number'));
        if (!mudou.length) return null;
        if (depois.emUso && (volta || mudou.includes('nome') || mudou.includes('que'))) await this.conferirRepetido(tx, u.tenantId, loja.id, antes, depois);
        if (depois.papelId && mudou.includes('papel') && !(await papelServe(tx, u, antes, depois.papelId))) recusar('Este papel não está em Vencimentos, nesta loja.', 'PAPEL_INVALIDO');
        await tx.execute(sql`
          update manutencao_servico set nome = ${depois.nome}, que = ${depois.que}, prazo_n = ${depois.prazo?.n ?? null}::int, prazo_unidade = ${depois.prazo?.u ?? null}::text,
                 origem = ${depois.origem}::text, origem_texto = ${depois.origemTexto}::text, origem_url = ${depois.origemUrl}::text, empresa = ${depois.empresa},
                 empresa_nome = ${depois.empresaNome}::text, folga = ${depois.folga}::int, ultima_em = ${depois.ultimaInformada}::date, cabe = ${depois.cabe}::numeric, tem = ${depois.tem}::numeric,
                 tem_dia = ${depois.temNoDia}::date, tem_em = ${depois.temEm === null ? sql`null` : instante(depois.temEm)}, por_dia = ${depois.porDia}::numeric, papel_id = ${depois.papelId}::uuid,
                 em_uso = ${depois.emUso}, por = ${u.colaboradorId}::uuid, por_nome = ${u.nome ?? null}::text, updated_at = now()
           where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        await anotarNaTrilha(this.auditoria, tx, u, {
          lojaId: loja.id,
          entidade: 'manutencao_servico',
          id,
          acao: 'mudou_manutencao_da_agenda',
          detalhe: { manutencao: `${antes.nome}: ${antes.que}`, ...Object.fromEntries(mudou.map((k) => [k, { antes: a[k], depois: d[k] }])) },
        });
        return { saiu: !depois.emUso, volta, soOPrazo: mudou.length === 1 && mudou[0] === 'prazo' };
      }),
    );
    const texto = !feito ? 'Nada mudou.' : feito.saiu ? 'Fora da agenda. O que foi anotado continua guardado.' : feito.volta ? 'De volta à agenda.' : feito.soOPrazo ? 'Prazo mudado.' : 'Guardado.';
    return { id, repetido: !feito, texto };
  }

  /** O prazo menor que o Regem está propondo agora, com o texto que diz de onde ele veio (MT-4). */
  private async daProposta(tx: Executor, tenantId: string, s: ServicoLido, c: ServicoDoCatalogo): Promise<Onde['daProposta']> {
    if (!c.falha || !s.prazo) return null;
    const registros = (await lerRegistros(tx, tenantId, [s.id], PARA_A_PROPOSTA, false)).get(s.id) ?? [];
    const novo = prazoQueNaoDa(registrosQueValem(registros), s)?.novo;
    return novo ? { prazo: novo, texto: `A loja escolheu: com o de antes, ${c.falha} duas vezes antes da hora` } : null;
  }

  /** O 409 de quem chegou depois diz o que entrou no meio: a pessoa sabe que nada se perdeu nem foi gravado em dobro. */
  private async mudouNoMeio(tx: Executor, tenantId: string, s: ServicoLido, versao: string, loja: Loja, agora: number) {
    const quantas = (v: string) => Number(v.split('-')[1]);
    const entrou =
      quantas(s.versao) > quantas(versao)
        ? linhas(
            await tx.execute(sql`
              select tipo, por_nome as quem, ${emMs(sql`em`)} as em from manutencao_registro where servico_id = ${s.id}::uuid and tenant_id = ${tenantId}::uuid
               order by manutencao_registro.em desc, id desc limit 1`),
          )[0]
        : null;
    if (!entrou) return conflito(TEXTOS.mudouServico, 'SERVICO_MUDOU');
    const oQue = entrou.tipo === 'feito' ? 'já anotou como feita' : entrou.tipo === 'falha' ? 'anotou que deu problema' : 'desfez uma anotação';
    const quando = quandoDito(Number(entrou.em), agora, relogioDaLoja(loja.fuso));
    return conflito(`${nomeCurto(entrou.quem) || 'Alguém da equipe'} ${oQue}, ${quando}. Nada foi gravado em dobro: confira como está agora.`, 'SERVICO_MUDOU');
  }

  // ───────────────────────────────────────────── as anotações ─────────────────────────────────

  /** Grava uma anotação: o escopo, a repetição, a versão que a pessoa viu, as conferências e a linha, nesta ordem e com o serviço seguro. */
  private async anotar(u: AuthUser, unidade: string | null, servicoId: string, p: PedidoDeAnotar, agora: number): Promise<boolean> {
    const onde = await lojaDaLinha(this.db, u, unidade, 'manutencao_servico', servicoId, agora);
    if (!onde) throw naoAcheiOServico();
    const { loja, hoje } = onde;
    const id = p.id.toLowerCase();
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const [s] = await lerServicos(tx, u.tenantId, [loja.id], { id: servicoId, travar: true });
        if (!s) throw naoAcheiOServico();
        const [ja] = linhas(
          await tx.execute(sql`
            select servico_id::text as "servicoId", tipo, dia::text as dia, quem_fez as "quemFez", valor_centavos as "valorCentavos", foto_ref as "fotoRef", nota, desfaz_id::text as "desfazId",
                   por::text as por from manutencao_registro where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`),
        ) as AnotacaoGravada[];
        // Repetir é da mesma pessoa. A de outra com este id é recusada sem comparar: a resposta diria o que está gravado.
        if (ja && ja.servicoId === servicoId && ja.tipo === p.tipo && ja.por === u.colaboradorId && p.mesma(ja)) return true;
        if (ja) throw outraNoLugar('ANOTACAO_JA_GRAVADA');
        if (s.versao !== p.versao) throw await this.mudouNoMeio(tx, u.tenantId, s, p.versao, loja, agora);
        if (!s.emUso || !s.aparelhoEmUso) throw conflito('Esta manutenção está fora da agenda. Volte com ela antes de anotar.', 'FORA_DA_AGENDA');
        const { detalhe, ...n } = await p.conferir(tx, s, hoje);
        const criada = linhas(
          await tx.execute(sql`
            insert into manutencao_registro (id, tenant_id, unidade_id, servico_id, tipo, dia, quem_fez, valor_centavos, foto_ref, nota, desfaz_id, em, por, por_nome)
            values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${s.id}::uuid, ${p.tipo}, ${n.dia}::date, ${n.quemFez}::text, ${n.valorCentavos}::int, ${n.fotoRef}::text, ${n.nota}::text,
                    ${n.desfazId}::uuid, ${instante(agora)}, ${u.colaboradorId}::uuid, ${u.nome ?? null}::text)
            on conflict (id) do nothing returning id`),
        );
        if (!criada.length) throw outraNoLugar('ANOTACAO_JA_GRAVADA');
        await anotarNaTrilha(this.auditoria, tx, u, { lojaId: loja.id, entidade: 'manutencao_servico', id: s.id, acao: p.acao, detalhe: { manutencao: `${s.nome}: ${s.que}`, dia: n.dia, ...detalhe } });
        return false;
      }),
    );
  }

  /** Já há uma anotação igual valendo no mesmo dia? */
  private async umaPorDia(tx: Executor, tenantId: string, s: ServicoLido, tipo: 'feito' | 'falha', dia: string, hoje: string): Promise<void> {
    const [outra] = linhas(
      await tx.execute(sql`
        select 1 as ha from manutencao_registro r
         where r.servico_id = ${s.id}::uuid and r.tenant_id = ${tenantId}::uuid and r.tipo = ${tipo} and r.dia = ${dia}::date
           and not exists (select 1 from manutencao_registro d where d.servico_id = r.servico_id and d.tenant_id = r.tenant_id and d.tipo = 'desfez' and d.desfaz_id = r.id) limit 1`),
    );
    if (outra) throw conflito(`Já está anotado em ${diaDito(dia, hoje)}. Se foi engano, desfaça a outra antes.`, 'JA_ANOTADO');
  }

  async feito(u: AuthUser, unidade: string | null, servicoId: string, dto: FeitoDto, agora = Date.now()): Promise<Gravado> {
    const [quemFez, nota] = [dto.quemFez && cortar(dto.quemFez, 60), dto.nota === undefined ? null : cortar(dto.nota, 300)];
    const repetido = await this.anotar(
      u,
      unidade,
      servicoId,
      {
        tipo: 'feito',
        acao: 'fez_manutencao',
        id: dto.id,
        versao: dto.versao,
        // Da foto, só se existe: a do servidor da loja troca de endereço quando sobe para a nuvem.
        mesma: (ja) => ja.dia === dto.dia && (!quemFez || ja.quemFez === quemFez) && ja.valorCentavos === (dto.valorCentavos ?? null) && !ja.fotoRef === !dto.fotoRef && ja.nota === nota,
        conferir: async (tx, s, hoje) => {
          const dia = conferirDia(dto.dia, hoje);
          if (dto.valorCentavos !== undefined && !s.empresa) recusar('Quanto custou é de quando uma empresa faz.', 'VALOR_SEM_EMPRESA');
          const fotoRef = fotoDaEmpresa(dto.fotoRef, u.tenantId);
          await this.umaPorDia(tx, u.tenantId, s, 'feito', dia, hoje);
          const quem = quemFez || (s.empresa ? s.empresaNome : (u.nome ?? null));
          return { dia, quemFez: quem, valorCentavos: dto.valorCentavos ?? null, fotoRef, nota, desfazId: null, detalhe: { quemFez: quem, comValor: dto.valorCentavos !== undefined, comFoto: !!fotoRef, nota } };
        },
      },
      agora,
    );
    return { id: dto.id.toLowerCase(), repetido, texto: 'Guardado, com a data e quem anotou.' };
  }

  /** "Entupiu antes da hora": o que diz se o prazo está dando (MT-4). Sozinha, não muda data nenhuma. */
  async falha(u: AuthUser, unidade: string | null, servicoId: string, dto: FalhaDto, agora = Date.now()): Promise<Gravado> {
    const nota = dto.nota === undefined ? null : cortar(dto.nota, 300);
    const repetido = await this.anotar(
      u,
      unidade,
      servicoId,
      {
        tipo: 'falha',
        acao: 'anotou_problema_na_manutencao',
        id: dto.id,
        versao: dto.versao,
        mesma: (ja) => ja.dia === dto.dia && ja.nota === nota,
        conferir: async (tx, s, hoje) => {
          if (!servicoDaChave(s.chave).falha || s.quandoEncher) recusar('Nesta manutenção não se anota problema antes da hora.', 'SEM_FALHA');
          const dia = conferirDia(dto.dia, hoje);
          await this.umaPorDia(tx, u.tenantId, s, 'falha', dia, hoje);
          return { dia, quemFez: null, valorCentavos: null, fotoRef: null, nota, desfazId: null, detalhe: { nota } };
        },
      },
      agora,
    );
    return { id: dto.id.toLowerCase(), repetido, texto: 'Anotado, com a data e quem anotou.' };
  }

  /** Desfaz quem anotou, o gerente da loja ou o presidente. A linha errada fica, com o motivo ao lado. */
  async desfazer(u: AuthUser, unidade: string | null, servicoId: string, dto: DesfazerDto, agora = Date.now()): Promise<Gravado> {
    const alvo = dto.registroId.toLowerCase();
    const motivo = cortar(dto.motivo, 200);
    const repetido = await this.anotar(
      u,
      unidade,
      servicoId,
      {
        tipo: 'desfez',
        acao: 'desfez_anotacao_da_manutencao',
        id: dto.id,
        versao: dto.versao,
        mesma: (ja) => ja.desfazId === alvo && ja.nota === motivo,
        conferir: async (tx, s) => {
          const [r] = linhas(
            await tx.execute(sql`
              select tipo, dia::text as dia, por::text as por,
                     exists (select 1 from manutencao_registro d where d.servico_id = r.servico_id and d.tenant_id = r.tenant_id and d.tipo = 'desfez' and d.desfaz_id = r.id) as desfeita
                from manutencao_registro r where r.id = ${alvo}::uuid and r.servico_id = ${s.id}::uuid and r.tenant_id = ${u.tenantId}::uuid`),
          );
          if (!r || r.tipo === 'desfez') throw naoAchei(TEXTOS.naoAcheiRegistro, 'REGISTRO_NAO_ENCONTRADO');
          if (!podeMudar(u) && r.por !== u.colaboradorId) throw proibido('Quem desfaz é quem anotou, o gerente da loja ou o presidente.', 'SEM_ACESSO');
          if (r.desfeita) throw conflito('Esta anotação já foi desfeita.', 'JA_DESFEITA');
          // Leva o dia da desfeita: as duas andam juntas na leitura, que é limitada.
          return { dia: String(r.dia), quemFez: null, valorCentavos: null, fotoRef: null, nota: motivo, desfazId: alvo, detalhe: { desfez: r.tipo, motivo } };
        },
      },
      agora,
    );
    return { id: dto.id.toLowerCase(), repetido, texto: 'Desfeito. A data voltou ao que era antes desta anotação.' };
  }
}

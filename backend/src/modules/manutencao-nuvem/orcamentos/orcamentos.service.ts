import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { comprasProntasLigada } from '../../../common/compras-prontas';
import { somarDias } from '../../../common/data';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { type EnvioLido, lerUltimos } from '../../compras-prontas/envio/envio.banco';
import { lerQuemPede } from '../../compras-prontas/envio/mensagens';
import { ehDia } from '../../cozinha/cozinha-contas';
import { diaDito, plural } from '../../cozinha/cozinha-textos';
import { conflito, cortar, type Executor, type Gravado, instante, linhas, listaPg, naoAchei, outraNoLugar, podeMudar, proibido, recusar } from '../../manutencao/manutencao.comum';
import type { DeQueOrcamentoDto, EscolherDto, OrcamentoNovoDto, ProcurarEmpresaDto, RespostaDaEmpresaDto } from '../dto/manutencao-nuvem.dto';
import { type LojaNaNuvem, lojasNaNuvem, naTrilha, semValores, veValoresNa } from '../manutencao-nuvem.comum';
import { acharPelosNomes, chaveDoNome, type EmpresaDoCadastro, lerDoCadastro, lerQuemJaFez, notaDaEmpresa, procurarNoCadastro, quemConhece } from './empresas.leitura';
import { type EmpresaLida, lerOrcamentos, type OrcamentoLido } from './orcamentos.leitura';
import { aindaVale, EMPRESAS_NO_ORCAMENTO, porQueNaoPede, quantasDeCadaVez, textoDoOrcamento } from './orcamentos.regras';
import { type ParaATela, telaDoNovo, telaDoOrcamento, type TelaDoOrcamento } from './orcamentos.tela';
import { acharOrcamento, type DeQue, lerDeQue, type OrcamentoDePe } from './orcamentos-de-pe';

/** Quantas a busca mostra de cada vez. */
const NA_BUSCA = 20;

const MUDOU = 'Alguém mexeu neste orçamento enquanto você olhava. Confira como está agora e tente de novo.';

/** Uma empresa do pedido, conferida: do cadastro ou só pelo nome, com ou sem a resposta. */
interface Nova {
  id: string;
  fornecedorId: string | null;
  nome: string;
  precoCentavos: number | null;
  vemEm: string | null;
  inclui: string | null;
}

const mesmaResposta = (a: Pick<EmpresaLida, 'precoCentavos' | 'vemEm' | 'inclui'>, b: Pick<EmpresaLida, 'precoCentavos' | 'vemEm' | 'inclui'>): boolean =>
  a.precoCentavos === b.precoCentavos && a.vemEm === b.vemEm && a.inclui === b.inclui;

/**
 * OS ORÇAMENTOS DE MANUTENÇÃO (M2; MT-6): o que se pede, a quem, o que cada empresa respondeu, lado a lado, e a escolha de uma pessoa. Quem
 * manda a mensagem é `orcamentos-envio.service.ts`, pelo envio numerado das compras. O que a empresa escreve é dado: o preço, o dia e o que
 * inclui só valem quando alguém da loja anota aqui, e nada daqui muda contato, preço combinado nem ajuste (V126).
 *
 * Pedir segue o ajuste da loja ("Quem manda o pedido de orçamento"); anotar a resposta é do gerente e do presidente; escolher, de quem vê
 * valores. O Regem não contrata: anota a escolha e avisa na véspera.
 */
@Injectable()
export class OrcamentosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** A chamada chegou até aqui por um caminho que não é o botão: a régua é a mesma. */
  private exigirQuemMexe(u: AuthUser): void {
    if (!podeMudar(u)) throw proibido('Quem pede e anota orçamento é o gerente da loja ou o presidente.', 'SEM_ACESSO');
  }

  // ───────────────────────────────────────────── ler ───────────────────────────────

  /** O orçamento como esta pessoa o vê. `ultimos` = as mensagens que saíram. */
  async naTela(u: AuthUser, lojas: readonly LojaNaNuvem[], x: OrcamentoDePe): Promise<TelaDoOrcamento> {
    return telaDoOrcamento(x, await this.paraATela(u, lojas, x));
  }

  private async paraATela(u: AuthUser, lojas: readonly LojaNaNuvem[], x: OrcamentoDePe): Promise<ParaATela> {
    const { loja } = x.de;
    const envios: ReadonlyMap<string, EnvioLido> = await lerUltimos(this.db, u.tenantId, x.o.empresas.flatMap((e) => e.rascunhoId ?? []));
    return {
      lojas,
      ve: veValoresNa(u, loja),
      muda: podeMudar(u),
      quemId: u.colaboradorId ?? null,
      naoPede: porQueNaoPede(u, loja.nuvem.quemManda),
      comprasLigada: comprasProntasLigada(),
      quem: await lerQuemPede(this.db, u.tenantId, loja.nome),
      envios,
    };
  }

  async ver(u: AuthUser, unidade: string | null, id: string, agora = Date.now()): Promise<TelaDoOrcamento> {
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    return this.naTela(u, lojas, await acharOrcamento(this.db, u.tenantId, lojas, id));
  }

  /** O que vai na gaveta do serviço da agenda, ao lado do que a M1 já mostra: o orçamento que ainda vale, e se dá para pedir. */
  async doServico(u: AuthUser, unidade: string | null, id: string, agora = Date.now()) {
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    const de = await lerDeQue(this.db, u.tenantId, lojas, { servicoId: id });
    const aberto = await this.abertoDe(this.db, u.tenantId, de);
    return {
      orcamento: aberto ? await this.naTela(u, lojas, { o: aberto, de, vale: true }) : null,
      /** Só o serviço que uma empresa faz pede orçamento. */
      pode: { pedir: podeMudar(u) && de.emUso, porque: podeMudar(u) ? porQueNaoPede(u, de.loja.nuvem.quemManda) : null },
    };
  }

  /** O que ainda vale deste serviço, ou deste aparelho; nulo = nenhum. */
  private async abertoDe(ex: Executor, tenantId: string, de: DeQue): Promise<OrcamentoLido | null> {
    const [o] = await lerOrcamentos(ex, tenantId, [de.loja.id], { ...(de.que === 'servico' ? { servicos: [de.id] } : { aparelhos: [de.id] }), abertos: true });
    return o && aindaVale(o, de.feitos, de.loja.relogio) ? o : null;
  }

  /** "Pedir orçamento": o que se pede, até quando, e quem a loja já conhece. Nada é gravado. */
  async novo(u: AuthUser, unidade: string | null, q: DeQueOrcamentoDto, agora = Date.now()) {
    this.exigirQuemMexe(u);
    this.conferirDeQue(q);
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    const de = await lerDeQue(this.db, u.tenantId, lojas, q);
    const aberto = await this.abertoDe(this.db, u.tenantId, de);
    const jaFez = await lerQuemJaFez(this.db, u.tenantId);
    const cadastro = await acharPelosNomes(this.db, u.tenantId, quemConhece(de, jaFez));
    return telaDoNovo({ lojas, de, aberto, jaFez, cadastro, comprasLigada: comprasProntasLigada(), naoPede: porQueNaoPede(u, de.loja.nuvem.quemManda) });
  }

  /** O texto para a pessoa copiar, sem guardar nada: é o que a conversa do Mister mostra com o envio pelo Regem desligado. */
  async textoPara(u: AuthUser, unidade: string | null, q: DeQueOrcamentoDto, p: { oQue: string; ate: string | null }, agora = Date.now()): Promise<string> {
    this.exigirQuemMexe(u);
    this.conferirDeQue(q);
    const { loja } = await lerDeQue(this.db, u.tenantId, await lojasNaNuvem(this.db, u, unidade, agora), q);
    return textoDoOrcamento({ de: await lerQuemPede(this.db, u.tenantId, loja.nome), ...p, hoje: loja.hoje });
  }

  /** "Outra empresa": o cadastro de fornecedores, pelo pedaço do nome. */
  async empresas(u: AuthUser, q: ProcurarEmpresaDto) {
    this.exigirQuemMexe(u);
    const achadas = await procurarNoCadastro(this.db, u.tenantId, q.busca ?? '', NA_BUSCA + 1);
    const jaFez = await lerQuemJaFez(this.db, u.tenantId);
    return {
      empresas: achadas.slice(0, NA_BUSCA).map((e: EmpresaDoCadastro) => ({ fornecedorId: e.id, nome: e.nome, contato: e.contato, nota: notaDaEmpresa(e, { fez: null, costuma: null }, jaFez) })),
      /** Há mais do que coube: a pessoa escreve mais um pedaço do nome. */
      mais: achadas.length > NA_BUSCA,
    };
  }

  // ───────────────────────────────────────────── pedir ─────────────────────────────

  private conferirDeQue(d: DeQueOrcamentoDto): void {
    if ((d.servicoId === undefined) === (d.aparelhoId === undefined)) recusar('Diga de qual serviço da agenda, ou de qual aparelho, é o orçamento.', 'DE_QUE');
  }

  /**
   * As empresas que vão orçar. A que ainda não respondeu espera a mensagem (`orcamentos-envio`), ou a loja fala com ela; a que já veio com o
   * preço entra na comparação na hora ("Já tenho um orçamento"). Um aberto por serviço e um por aparelho: as novas entram nele.
   */
  async pedir(u: AuthUser, unidade: string | null, dto: OrcamentoNovoDto, agora = Date.now()): Promise<Gravado> {
    this.exigirQuemMexe(u);
    this.conferirDeQue(dto);
    const pedidas = dto.empresas.map((e) => {
      if ((e.fornecedorId === undefined) === (e.nome === undefined)) recusar('Cada empresa vem do cadastro ou só pelo nome, um dos dois.', 'QUAL_EMPRESA');
      if (e.precoCentavos === undefined && (e.vemEm !== undefined || e.inclui !== undefined)) recusar('Anote também o preço que ela deu.', 'FALTA_O_PRECO');
      return {
        id: e.id.toLowerCase(),
        fornecedorId: e.fornecedorId?.toLowerCase() ?? null,
        nome: e.nome === undefined ? null : cortar(e.nome, 120),
        precoCentavos: e.precoCentavos ?? null,
        vemEm: e.vemEm ?? null,
        inclui: e.inclui === undefined ? null : cortar(e.inclui, 300),
      };
    });
    const oQue = cortar(dto.oQue, 200)!;
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const de = await lerDeQue(tx, u.tenantId, lojas, dto, true);
        const { loja } = de;

        // A repetição vem antes de toda conferência: o que já foi gravado não se recusa porque o resto mudou (V149).
        const ids = pedidas.map((e) => e.id);
        const [gravadas] = linhas(
          await tx.execute(sql`
            select min(e.orcamento_id::text) as id, count(*)::int as n from manutencao_orcamento_empresa e where e.tenant_id = ${u.tenantId}::uuid and e.id = any(${listaPg(ids)}::uuid[])`),
        );
        if (gravadas?.n) {
          const [o] = await lerOrcamentos(tx, u.tenantId, [loja.id], { id: String(gravadas.id) });
          const igual =
            !!o &&
            (o.servicoId ?? o.aparelhoId) === de.id &&
            o.oQue === oQue &&
            o.ate === dto.ate &&
            pedidas.every((n) => {
              const ja = o.empresas.find((e) => e.id === n.id);
              return !!ja && (n.fornecedorId ? ja.fornecedorId === n.fornecedorId : ja.nome === n.nome) && (n.precoCentavos === null || mesmaResposta(ja, n));
            });
          if (!igual) throw outraNoLugar('ORCAMENTO_JA_GRAVADO');
          return { id: o.id, repetido: true, texto: this.textoDoPedido(pedidas) };
        }

        if (!de.emUso) throw conflito(de.que === 'servico' ? 'Este serviço está fora da agenda.' : 'Este aparelho está fora de uso.', 'FORA_DE_USO');
        const esperam = pedidas.filter((e) => e.precoCentavos === null).length;
        if (esperam) {
          const porque = porQueNaoPede(u, loja.nuvem.quemManda);
          if (porque) throw proibido(porque, 'NAO_MANDA');
          if (esperam > loja.nuvem.quantasEmpresas) recusar(quantasDeCadaVez(loja.nuvem.quantasEmpresas), 'EMPRESAS_DEMAIS');
        }
        const segue = await this.abertoDe(tx, u.tenantId, de);
        this.conferirPorVir(dto.ate, loja.hoje, segue?.ate ?? null);
        for (const e of pedidas) this.conferirPorVir(e.vemEm, loja.hoje);
        if (segue && (segue.oQue !== oQue || segue.ate !== dto.ate))
          throw conflito('Já há um orçamento aberto aqui, com outro pedido. Confira como está agora.', 'ORCAMENTO_MUDOU', { orcamentoId: segue.id });
        const novas = await this.comONome(tx, u.tenantId, pedidas);
        this.semRepetir(segue?.empresas ?? [], novas);

        const id = segue?.id ?? dto.id.toLowerCase();
        if (segue) await tx.execute(sql`update manutencao_orcamento set versao = versao + 1 where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        else {
          // O que já acabou sai da frente; e o do aparelho que mudou de loja fica na loja de antes, encerrado.
          await tx.execute(sql`
            update manutencao_orcamento set encerrado_em = ${instante(agora)}, encerrado_por = ${u.colaboradorId ?? null}::uuid, encerrado_por_nome = ${u.nome ?? null}::text, versao = versao + 1
             where tenant_id = ${u.tenantId}::uuid and encerrado_em is null and ${de.que === 'servico' ? sql`servico_id` : sql`aparelho_id`} = ${de.id}::uuid`);
          const criado = linhas(
            await tx.execute(sql`
              insert into manutencao_orcamento (id, tenant_id, unidade_id, servico_id, aparelho_id, o_que, ate, criado_por, criado_por_nome, criado_em)
              values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${de.que === 'servico' ? de.id : null}::uuid, ${de.que === 'aparelho' ? de.id : null}::uuid, ${oQue}, ${dto.ate}::date,
                      ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}::text, ${instante(agora)})
              on conflict (id) do nothing returning id`),
          );
          if (!criado.length) throw outraNoLugar('ORCAMENTO_JA_GRAVADO');
        }
        for (const e of novas) {
          const comResposta = e.precoCentavos !== null;
          const criada = linhas(
            await tx.execute(sql`
              insert into manutencao_orcamento_empresa (id, tenant_id, unidade_id, orcamento_id, fornecedor_id, nome, preco_centavos, vem_em, inclui, anotado_em, anotado_por, anotado_por_nome, criado_em)
              values (${e.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${id}::uuid, ${e.fornecedorId}::uuid, ${e.nome}, ${e.precoCentavos}::bigint, ${e.vemEm}::date, ${e.inclui}::text,
                      ${comResposta ? instante(agora) : sql`null`}, ${comResposta ? (u.colaboradorId ?? null) : null}::uuid, ${comResposta ? (u.nome ?? null) : null}::text, ${instante(agora)})
              on conflict (id) do nothing returning id`),
          );
          if (!criada.length) throw outraNoLugar('ORCAMENTO_JA_GRAVADO');
        }
        await naTrilha(this.auditoria, tx, u, {
          lojaId: loja.id,
          entidade: 'manutencao_orcamento',
          id,
          acao: esperam ? 'pediu_orcamento_de_manutencao' : 'anotou_orcamento_de_manutencao',
          detalhe: { [de.que]: de.nome, oQue, empresas: novas.map((e) => e.nome) },
        });
        return { id, repetido: false, texto: this.textoDoPedido(pedidas) };
      }),
    );
  }

  private textoDoPedido(empresas: readonly { precoCentavos: number | null }[]): string {
    if (empresas.every((e) => e.precoCentavos !== null)) return 'Guardado. Está lado a lado com os outros.';
    return comprasProntasLigada() ? 'Guardado. Agora confira a mensagem e mande.' : 'Guardado. Copie o texto e mande você. Quando responderem, anote aqui.';
  }

  /** Um dia que ainda não passou, no calendário de verdade. Nulo passa. */
  private conferirPorVir(dia: string | null, hoje: string, antes: string | null = null): void {
    if (dia === null || dia === antes) return;
    if (!ehDia(dia)) recusar('Este dia não existe no calendário.', 'DIA_INVALIDO');
    if (dia < hoje) recusar('Este dia já passou.', 'DIA_PASSOU');
    if (dia > somarDias(hoje, 730)) recusar('Confira o ano.', 'DIA_LONGE');
  }

  /** O nome de quem está no cadastro é o do cadastro. O excluído, e o de outra empresa, respondem como o que não existe. */
  private async comONome(tx: Executor, tenantId: string, pedidas: readonly (Omit<Nova, 'nome'> & { nome: string | null })[]): Promise<Nova[]> {
    const cadastro = await lerDoCadastro(tx, tenantId, pedidas.flatMap((e) => e.fornecedorId ?? []));
    return pedidas.map((e) => {
      if (!e.fornecedorId) return { ...e, nome: e.nome! };
      const c = cadastro.get(e.fornecedorId);
      if (!c) throw naoAchei('Esta empresa não está mais em Cadastros › Fornecedores.', 'EMPRESA_NAO_ENCONTRADA');
      return { ...e, nome: cortar(c.nome, 120)! };
    });
  }

  private semRepetir(dentro: readonly Pick<EmpresaLida, 'fornecedorId' | 'nome'>[], novas: readonly Nova[]): void {
    const nomes = new Set(dentro.map((e) => chaveDoNome(e.nome)));
    const cadastros = new Set(dentro.flatMap((e) => e.fornecedorId ?? []));
    for (const e of novas) {
      if (nomes.has(chaveDoNome(e.nome)) || (e.fornecedorId && cadastros.has(e.fornecedorId))) throw conflito(`${e.nome} já está neste orçamento.`, 'EMPRESA_JA_ESTA');
      nomes.add(chaveDoNome(e.nome));
      if (e.fornecedorId) cadastros.add(e.fornecedorId);
    }
    if (dentro.length + novas.length > EMPRESAS_NO_ORCAMENTO)
      throw conflito(`Cabem até ${EMPRESAS_NO_ORCAMENTO} empresas em cada orçamento. Encerre este e peça outro.`, 'ORCAMENTO_CHEIO');
  }

  // ───────────────────────────────────────────── a resposta, a escolha e o fim ────────────────────

  /**
   * Muda um orçamento: a loja, a linha segura, a versão que a pessoa viu e as conferências, nesta ordem. `ja` = o que ela pede já está assim
   * (a rede repetiu, ou dois toques): nada é gravado, e a versão velha não vira recusa.
   */
  private async mudar(
    u: AuthUser,
    unidade: string | null,
    id: string,
    p: {
      versao: number;
      ja: (x: OrcamentoDePe) => boolean;
      fazer: (tx: Executor, x: OrcamentoDePe) => Promise<{ acao: string; detalhe: Record<string, unknown> }>;
      texto: (x: OrcamentoDePe) => string;
    },
    agora: number,
  ): Promise<Gravado> {
    this.exigirQuemMexe(u);
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const x = await acharOrcamento(tx, u.tenantId, lojas, id, true);
        if (p.ja(x)) return { id, repetido: true, texto: p.texto(x) };
        if (!x.vale) throw conflito('Este orçamento já acabou. Peça outro.', 'ORCAMENTO_ENCERRADO');
        if (x.o.versao !== p.versao) throw conflito(MUDOU, 'ORCAMENTO_MUDOU');
        const { acao, detalhe } = await p.fazer(tx, x);
        await tx.execute(sql`update manutencao_orcamento set versao = versao + 1 where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        await naTrilha(this.auditoria, tx, u, { lojaId: x.o.lojaId, entidade: 'manutencao_orcamento', id, acao, detalhe: { [x.de.que]: x.de.nome, ...detalhe } });
        return { id, repetido: false, texto: p.texto(x) };
      }),
    );
  }

  private aEmpresa(x: OrcamentoDePe, empresaId: string): EmpresaLida {
    const e = x.o.empresas.find((l) => l.id === empresaId);
    if (!e) throw naoAchei('Esta empresa não está neste orçamento.', 'EMPRESA_NAO_ENCONTRADA');
    return e;
  }

  /** O que ela respondeu, anotado por uma pessoa: o preço, o dia em que pode vir e o que inclui; ou que não faz. Tudo em branco tira a anotação. */
  async resposta(u: AuthUser, unidade: string | null, id: string, dto: RespostaDaEmpresaDto, agora = Date.now()): Promise<Gravado> {
    const empresaId = dto.empresaId.toLowerCase();
    const inclui = dto.inclui === null ? null : cortar(dto.inclui, 300);
    if (dto.naoFaz && (dto.precoCentavos !== null || dto.vemEm !== null)) recusar('Quem não faz o serviço não tem preço nem dia.', 'NAO_FAZ_SEM_PRECO');
    const emBranco = !dto.naoFaz && dto.precoCentavos === null && dto.vemEm === null && inclui === null;
    if (!dto.naoFaz && dto.precoCentavos === null && !emBranco) recusar('Anote também o preço que ela deu.', 'FALTA_O_PRECO');
    const nova = { precoCentavos: dto.precoCentavos, vemEm: dto.vemEm, inclui };
    return this.mudar(
      u,
      unidade,
      id,
      {
        versao: dto.versao,
        ja: (x) => {
          const e = this.aEmpresa(x, empresaId);
          // Quem não vê valores não fica sabendo, pela resposta, se o preço que está lá é igual ao que mandou.
          const dele = veValoresNa(u, x.de.loja) || e.anotadoPor === (u.colaboradorId ?? null) || e.anotadoEm === null;
          return dele && (e.anotadoEm === null) === emBranco && e.naoFaz === dto.naoFaz && mesmaResposta(e, nova);
        },
        fazer: async (tx, x) => {
          const e = this.aEmpresa(x, empresaId);
          const ve = veValoresNa(u, x.de.loja);
          if (e.precoCentavos !== null && !ve && e.anotadoPor !== (u.colaboradorId ?? null)) throw semValores();
          if (e.escolhidaEm !== null && dto.precoCentavos === null) throw conflito(`${e.nome} é a escolhida. Desfaça a escolha antes.`, 'EMPRESA_ESCOLHIDA');
          this.conferirPorVir(dto.vemEm, x.de.loja.hoje, e.vemEm);
          await tx.execute(sql`
            update manutencao_orcamento_empresa
               set preco_centavos = ${nova.precoCentavos}::bigint, vem_em = ${nova.vemEm}::date, inclui = ${nova.inclui}::text, nao_faz = ${dto.naoFaz},
                   anotado_em = ${emBranco ? sql`null` : instante(agora)}, anotado_por = ${emBranco ? null : (u.colaboradorId ?? null)}::uuid, anotado_por_nome = ${emBranco ? null : (u.nome ?? null)}::text
             where id = ${e.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
          return { acao: emBranco ? 'tirou_resposta_do_orcamento' : 'anotou_resposta_do_orcamento', detalhe: { empresa: e.nome, vemEm: dto.vemEm, naoFaz: dto.naoFaz } };
        },
        texto: () => (emBranco ? 'Tirado. Ela voltou a esperar a resposta.' : dto.naoFaz ? 'Anotado: ela não faz este serviço.' : 'Guardado. Está lado a lado com os outros.'),
      },
      agora,
    );
  }

  /** A escolha de quem vê os valores; nulo desfaz. O Regem anota e avisa na véspera: quem fecha com a empresa é a pessoa. */
  async escolher(u: AuthUser, unidade: string | null, id: string, dto: EscolherDto, agora = Date.now()): Promise<Gravado> {
    const empresaId = dto.empresaId?.toLowerCase() ?? null;
    return this.mudar(
      u,
      unidade,
      id,
      {
        versao: dto.versao,
        ja: (x) => {
          if (!veValoresNa(u, x.de.loja)) throw semValores();
          return (x.o.empresas.find((e) => e.escolhidaEm !== null)?.id ?? null) === empresaId;
        },
        fazer: async (tx, x) => {
          const e = empresaId ? this.aEmpresa(x, empresaId) : null;
          if (e && e.precoCentavos === null) throw conflito(`${e.nome} ainda não deu o preço.`, 'SEM_PRECO');
          const antes = x.o.empresas.find((l) => l.escolhidaEm !== null);
          await tx.execute(sql`
            update manutencao_orcamento_empresa set escolhida_em = null, escolhida_por = null, escolhida_por_nome = null
             where orcamento_id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and escolhida_em is not null`);
          if (e)
            await tx.execute(sql`
              update manutencao_orcamento_empresa set escolhida_em = ${instante(agora)}, escolhida_por = ${u.colaboradorId ?? null}::uuid, escolhida_por_nome = ${u.nome ?? null}::text
               where id = ${e.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
          return { acao: e ? 'escolheu_orcamento' : 'desfez_escolha_do_orcamento', detalhe: { empresa: e?.nome ?? null, antes: antes?.nome ?? null } };
        },
        texto: (x) => {
          const e = empresaId ? this.aEmpresa(x, empresaId) : null;
          if (!e) return 'Desfeito. Nenhuma está escolhida.';
          return ['Anotado.', this.quandoAviso(e.vemEm, x.de.loja.hoje), 'Quem fecha com a empresa é você.'].filter(Boolean).join(' ');
        },
      },
      agora,
    );
  }

  private quandoAviso(vemEm: string | null, hoje: string): string {
    if (!vemEm) return 'Quando ela disser o dia, anote: eu aviso na véspera.';
    const vespera = somarDias(vemEm, -1);
    if (vespera > hoje) return `Aviso na véspera, ${diaDito(vespera, hoje)}.`;
    return vemEm >= hoje ? `Ela vem ${vemEm === hoje ? 'hoje' : 'amanhã'}.` : '';
  }

  /** A pessoa desistiu, ou resolveu por outro caminho. O que saiu e o que responderam continuam guardados. */
  async encerrar(u: AuthUser, unidade: string | null, id: string, versao: number, agora = Date.now()): Promise<Gravado> {
    return this.mudar(
      u,
      unidade,
      id,
      {
        versao,
        ja: (x) => x.o.encerradoEm !== null,
        fazer: async (tx, x) => {
          await tx.execute(sql`
            update manutencao_orcamento set encerrado_em = ${instante(agora)}, encerrado_por = ${u.colaboradorId ?? null}::uuid, encerrado_por_nome = ${u.nome ?? null}::text
             where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and encerrado_em is null`);
          return { acao: 'encerrou_orcamento_de_manutencao', detalhe: { empresas: plural(x.o.empresas.length, 'empresa', 'empresas') } };
        },
        texto: () => 'Encerrado. O que responderam continua guardado.',
      },
      agora,
    );
  }
}

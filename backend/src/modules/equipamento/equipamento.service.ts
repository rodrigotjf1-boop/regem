import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { foraDaEmpresa } from '../../db/pool-com-empresa';
import { equipamento } from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CreateEquipamentoDto } from './dto/create-equipamento.dto';
import { edgeAtivo, lojasComEdgeAtivo } from '../../common/edge-ativo';
import { conferirProximoKds, proximoEfetivo } from '../../common/fluxo-kds';
import { correnteDosKds, empresaDeUmaLoja, temVaiDoKdsDaRede, tirarVaiDoKdsDaRede } from '../../common/vai-da-loja';
import { garantirImpressoraDaLoja } from '../../common/impressora-da-loja';
import { ForbiddenException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ehServidorLocal } from '../../common/modo';
import { soltarAvisosParados } from '../gogem/aviso-gogem';
import { DIAS_SEM_SINAL_PARA_REVOGAR, revogarServidoresSubstituidos } from '../licenca/servidor-da-loja';
import { JANELA_PRESENCA_MS, PresencaService, TIPOS_PRESENTES } from './presenca.service';
import { redeDaSaude } from '../edge/rede-local';
import { tamanhosDaTela } from '../tela-senhas/tela-senhas.regras';
import { mesmoLugarDeParear, ondeDigitar } from '../../common/onde-digitar';
import { CANAIS, PAGINA_NAO_ABRIU, VIVA_POR_MS, ehCanalDaPonte, quemResponde, type PonteCandidata } from '../ponte-chat/lideranca';
import { instanteDe } from '../../common/fuso-sql';
import { hojeISO } from '../../common/data';
import {
  impressoraRecebeProducao,
  impressoraServeAoDocumento,
  motivoDaImpressoraQueNaoServe,
  motivoDaImpressoraSemProducao,
} from '../producao-pedido/documento-da-impressora';
import { uuidDeChave } from '../../common/id-deterministico';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { intencaoDoCadastro, lerChaveDoCadastro } from './cadastro-com-chave';
import { ehCodigoDaRevisao, lerRevisaoDaPlay, segredoDaRevisao, VARIAVEL_DA_REVISAO, type RevisaoDaPlay } from './revisao-da-play';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O "último uso" do terminal é regravado no máximo a cada 5 min. O app aberto avisa a presença a cada
 * 30 s (`POST /edge/presenca`), com o terminal; gravar a cada chamada seria uma escrita — e uma linha
 * de sincronismo — por requisição de cada caixa. O "agora" mora na presença; o uso, no banco.
 */
export const USO_GRAVAR_A_CADA_MS = 5 * 60_000;

/** O que a lista leva de cada PC que falou com o servidor da loja (terminal e estação). */
export type PresencaPublica = {
  vistoEm: string;
  ip: string | null;
  endereco: string | null;
  maquina: string | null;
  versao: string | null;
};

/** Quem se identifica pelo `X-Integrador` hoje. Valor fora da lista é ignorado. */
export const INTEGRADORES = new Set(['gogem']);
/** "Reativar" vale até quantos dias depois da revogação (ERR-236). A tela usa o mesmo número. */
export const DIAS_PARA_REATIVAR = 30;
/** O "visto" do integrador é regravado no máximo de hora em hora — o GoGeM chama a cada poucos minutos. */
const INTEGRADOR_VISTO_MINUTOS = 60;
/**
 * Quanto vale o código de pareamento (gerar e reativar). A resposta leva o vencimento E a duração (`validoPorSeg`): a tela conta
 * pela duração num relógio que não pula (EDGE-R1-113, V144) — o relógio do PC 20 min adiantado dizia "venceu" na hora.
 */
export const CODIGO_VALE_MS = 15 * 60 * 1000;

/** Quem fez a alteração, para a auditoria (vem do usuário logado, no controller). */
export type AtorEquipamento = { id: string; perfil: string };

/**
 * Por onde veio a ação quando não há usuário logado — o ícone do servidor da loja (fase 4 do pedido de 22–23/10/2026,
 * "o ícone é livre"): a auditoria leva o tipo do ator, a origem e o computador/usuário do Windows no detalhe.
 */
export type ViaDaAcao = { atorTipo: string; origem: string; detalhe: Record<string, unknown> };

/** A forma da via de produção de uma impressora (mig 335), conferida: só as duas que existem. */
function formaDaVia(v: unknown): 'itens' | 'completo' {
  if (v === 'itens' || v === 'completo') return v;
  throw new BadRequestException('Forma de impressão inválida: escolha "só os itens desta impressora" ou "pedido completo".');
}

@Injectable()
export class EquipamentoService {
  private readonly logger = new Logger('Equipamento');
  /** Recusa de marca já logada (por equipamento): o GoGeM mal configurado não enche o log. */
  private readonly recusaDeIntegradorLogada = new Map<string, number>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    // Opcional: os testes montam o serviço só com o banco e a auditoria.
    @Optional() private readonly presenca?: PresencaService,
  ) {}

  // F10 — com edge ATIVO, o servidor local é a fonte da verdade da config de
  // impressão: a nuvem não sobrescreve (impressora/roteamento/KDS). Edite no edge.
  // EDGE-R1-76 (auditoria do edge, rodada 1 do prompt único, 04/12/2026): a pergunta é pela LOJA DO EQUIPAMENTO
  // (`unidadeId`) — antes era "a empresa tem algum servidor?", e o servidor da loja A recusava parear a TV da loja B, que
  // não tem servidor. Sem loja no equipamento (ou sem saber qual), vale a empresa inteira, como sempre (V4/V53, `edgeAtivo`).
  private async garantirConfigLocal(tenantId: string, tipo?: string, unidadeId: string | null = null) {
    if (await edgeAtivo(this.db, tenantId, unidadeId)) {
      // A tela de senhas segue a mesma regra (ela mostra a cozinha do servidor da loja), com o nome dela no aviso.
      const oQue = tipo === 'tela_senhas' ? 'A tela de senhas desta loja é configurada' : 'Configuração de impressão gerenciada';
      throw new ForbiddenException(`${oQue} pelo servidor local (edge) desta loja. Edite direto no servidor local.`);
    }
  }

  /**
   * A mesma trava, pela loja do equipamento `id`. Sem servidor nenhum na empresa, nada a decidir nem a ler (a consulta de
   * sempre). Com algum: a loja do equipamento decide; sem loja (ou sem achar — a rota diz "não encontrado"), a empresa inteira.
   */
  private async garantirConfigLocalDoEquipamento(tenantId: string, id: string, tipo?: string) {
    if (!(await edgeAtivo(this.db, tenantId))) return;
    let unidadeId: string | null = null;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id ?? ''))) {
      const [row] = await this.db
        .select({ unidadeId: equipamento.unidadeId })
        .from(equipamento)
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id)));
      unidadeId = row?.unidadeId ?? null;
    }
    await this.garantirConfigLocal(tenantId, tipo, unidadeId);
  }

  // Consulta para o front decidir, POR EQUIPAMENTO, se mostra a config em modo somente-leitura: `ativo` (algum servidor da
  // empresa, a resposta de sempre) e as lojas com servidor — a tela aplica a regra do `edgeAtivo` com a loja (EDGE-R1-76).
  edgeAtivo(tenantId: string) {
    return lojasComEdgeAtivo(this.db, tenantId);
  }

  private novoToken() {
    return randomBytes(24).toString('hex');
  }

  // Toda mudança no cadastro de equipamentos fica na auditoria com `entidade_tipo = 'equipamento'`
  // — é por aí que a tela de Equipamentos monta o histórico (`historico`).
  private auditar(
    tenantId: string,
    ator: AtorEquipamento | undefined,
    acao: string,
    alvo: { id: string; unidadeId?: string | null },
    detalhe: Record<string, unknown>,
  ) {
    return this.auditoria.registrar({
      tenantId,
      unidadeId: alvo.unidadeId ?? null,
      atorId: ator?.id ?? null,
      atorPerfil: ator?.perfil ?? null,
      tipo: 'config',
      acao,
      entidadeTipo: 'equipamento',
      entidadeId: alvo.id,
      detalhe,
    });
  }

  /** Quem mexeu nos equipamentos (os 100 registros mais recentes). */
  historico(tenantId: string) {
    return this.auditoria.listarPorEntidade(tenantId, 'equipamento', 100);
  }

  /** Nome de outro equipamento da empresa (impressora de destino, próximo KDS) para o histórico. */
  private async nomeDe(tenantId: string, id?: string | null): Promise<string | null> {
    if (!id) return null;
    const [r] = await this.db
      .select({ nome: equipamento.nome })
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id)));
    return r?.nome ?? id;
  }

  /** Nome de um setor DA EMPRESA (null se não existe nela, ou se não veio id). */
  private async nomeDoSetor(tenantId: string, id?: string | null): Promise<string | null> {
    if (!id || !/^[0-9a-f-]{36}$/i.test(String(id))) return null;
    const r: any = await this.db.execute(sql`select nome from setor where id = ${String(id)}::uuid and tenant_id = ${tenantId} and deleted_at is null`);
    return (r.rows ?? r)[0]?.nome ?? null;
  }

  /** Para onde a impressora manda: `ip:porta` na rede, ou o nome dela no Windows. */
  private destinoImpressora(r: { conexao?: string | null; host?: string | null; porta?: number | null; dispositivo?: string | null }) {
    return r.conexao === 'local' ? (r.dispositivo ?? null) : r.host ? `${r.host}${r.porta ? `:${r.porta}` : ''}` : null;
  }

  // ===== Pareamento do PC (mig 142) =====
  // O PC se identificava só pelo id no localStorage: qualquer usuário logado
  // podia trocar o valor no navegador e assumir OUTRO terminal da empresa, com o
  // caixa e a unidade dele. Agora o gestor gera um CÓDIGO curto de uso único, o
  // PC troca esse código por um SEGREDO, e é o segredo que identifica dali em
  // diante. Guardamos só o hash — o valor em claro aparece uma vez para o PC.
  private hash(v: string) {
    return createHash('sha256').update(v).digest('hex');
  }

  /**
   * O APP "REGEM ATENDIMENTO" (mig 353) é cadastrado, pareado e revogado só na NUVEM — é com ela que o app fala (decisão
   * do dono, 02/11/2026: "nuvem agora, loja depois"). No servidor da loja a linha é CÓPIA: desce no pull e não sobe (o
   * sync-daemon não envia esse tipo), então uma mudança feita aqui ficaria só aqui — e o celular seguiria valendo na nuvem.
   * Com uma origem só, não há conflito de segredo nem de revogação entre os dois lados.
   */
  private recusarAppNaLoja(tipo: string | null | undefined) {
    if (tipo === 'atendimento' && ehServidorLocal())
      throw new ForbiddenException(
        'O app de atendimento só se cadastra e se pareia pela nuvem: abra esta mesma tela no Regem na nuvem. Aqui, no servidor da loja, ele só aparece.',
      );
    // A ponte do chat do iFood e da 99 (mig 366): o mesmo caminho — o programa fala com a nuvem.
    if (tipo === 'ponte_chat' && ehServidorLocal())
      throw new ForbiddenException(
        'A ponte do chat só se cadastra e se pareia pela nuvem: abra esta mesma tela no Regem na nuvem. Aqui, no servidor da loja, ela só aparece.',
      );
  }

  // O código de parear é único no sistema (o aparelho o digita sem dizer de que empresa é; índice da mig 142): a conferência olha as
  // outras empresas também no caminho com a separação no banco (A18).
  private async codigoEmUso(codigo: string): Promise<boolean> {
    const achados = await foraDaEmpresa(this.db, this.db, (db) =>
      db.select({ id: equipamento.id }).from(equipamento).where(eq(equipamento.pareamentoCodigo, codigo)).limit(1),
    );
    return achados.length > 0;
  }

  // Código de 6 dígitos, fácil de ditar por telefone no suporte.
  async gerarCodigo(tenantId: string, id: string, atorId: string | null, atorPerfil: string | null, via?: ViaDaAcao) {
    const [alvo] = await this.db
      .select({ id: equipamento.id, nome: equipamento.nome, tipo: equipamento.tipo, unidadeId: equipamento.unidadeId })
      .from(equipamento)
      .where(and(eq(equipamento.id, id), eq(equipamento.tenantId, tenantId)));
    if (!alvo) throw new NotFoundException('Equipamento não encontrado.');
    // A estação e a tela de senhas pareiam no servidor DA LOJA DELAS: o código gerado na nuvem não chega a ele a tempo. A loja
    // sem servidor pareia pela nuvem, mesmo com outra loja da empresa com o dela (EDGE-R1-76).
    if (alvo.tipo === 'estacao_impressao' || alvo.tipo === 'tela_senhas') await this.garantirConfigLocal(tenantId, alvo.tipo, alvo.unidadeId ?? null);
    this.recusarAppNaLoja(alvo.tipo);

    // Evita 0 à esquerda sumindo e colisão com código já pendente de outro PC.
    let codigo = '';
    for (let i = 0; i < 5; i++) {
      codigo = String(100000 + Math.floor(randomInt(900000)));
      if (!(await this.codigoEmUso(codigo))) break;
      codigo = '';
    }
    if (!codigo) throw new BadRequestException('Não consegui gerar um código agora. Tente de novo.');

    const expira = new Date(Date.now() + CODIGO_VALE_MS); // 15 min é bastante
    await this.db
      .update(equipamento)
      .set({ pareamentoCodigo: codigo, pareamentoExpiraEm: expira })
      .where(eq(equipamento.id, id));

    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'config',
      acao: 'terminal_codigo_gerado',
      entidadeTipo: 'equipamento',
      entidadeId: id,
      detalhe: { nome: alvo.nome, ...via?.detalhe },
      ...(via ? { atorTipo: via.atorTipo, origem: via.origem } : {}),
    });
    // Onde digitar (parear sem reinstalar, 22/10/2026): a tela diz o lugar certo de cada tipo, não o instalador.
    // `validoPorSeg` (EDGE-R1-113): a tela conta o prazo pela DURAÇÃO no relógio que não pula, não pelo relógio do PC.
    return { codigo, expiraEm: expira, validoPorSeg: CODIGO_VALE_MS / 1000, nome: alvo.nome, onde: ondeDigitar(alvo.tipo) };
  }

  // O PC troca o código pelo segredo. Público (o PC ainda não tem credencial),
  // por isso o código é curto, de uso único e expira. Convive com o `parear()`
  // por token, que continua valendo para quem já configurou assim.
  // "Trocar máquina" (Fase 4/DR): reseta o binding do dispositivo — segredo,
  // fingerprint e anti-rollback — e gera um NOVO código de pareamento. A máquina
  // nova pareia do zero; a antiga fica inerte (segredo revogado).
  async trocarMaquina(tenantId: string, id: string, atorId: string, atorPerfil: string) {
    const [alvo] = await this.db
      .select({ id: equipamento.id, nome: equipamento.nome, tipo: equipamento.tipo })
      .from(equipamento)
      .where(and(eq(equipamento.id, id), eq(equipamento.tenantId, tenantId)));
    if (!alvo) throw new NotFoundException('Equipamento não encontrado.');
    this.recusarAppNaLoja(alvo.tipo);
    let codigo = '';
    for (let i = 0; i < 5; i++) {
      codigo = String(100000 + Math.floor(randomInt(900000)));
      if (!(await this.codigoEmUso(codigo))) break;
      codigo = '';
    }
    if (!codigo) throw new BadRequestException('Não consegui gerar um código agora. Tente de novo.');
    await this.db
      .update(equipamento)
      .set({
        segredoHash: null,
        fingerprint: null,
        lastPushTs: null,
        pareadoEm: null,
        revogadoEm: null,
        pareamentoCodigo: codigo,
        pareamentoExpiraEm: new Date(Date.now() + 15 * 60 * 1000),
      })
      .where(eq(equipamento.id, id));
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'config',
      acao: 'terminal_trocado',
      entidadeTipo: 'equipamento',
      entidadeId: id,
      detalhe: { nome: alvo.nome },
    });
    return { ok: true, codigo, nome: alvo.nome };
  }

  // `tipo` (opcional): o aparelho diz o que ele é. Código de OUTRO tipo é recusado SEM ser gasto — o código do PDV
  // digitado por engano na TV não pode trocar o segredo do PDV (ele ficaria sem pareamento). Quem não manda, como
  // sempre.
  async parearPorCodigo(codigo: string, fingerprint?: string, tipo?: string) {
    const c = String(codigo ?? '').replace(/\D/g, '');
    if (!/^\d{6}$/.test(c)) throw new BadRequestException('Código inválido.');
    // O código fixo do revisor do Google Play (só na nuvem, só com a variável da distribuição — revisao-da-play.ts).
    if (!ehServidorLocal()) {
      const { revisao, invalida } = lerRevisaoDaPlay();
      if (invalida) this.logger.warn(`${VARIAVEL_DA_REVISAO} fora do formato "0NNNNN:<id do equipamento>": ignorada.`);
      if (ehCodigoDaRevisao(c, revisao)) return this.parearRevisaoDaPlay(revisao, fingerprint, tipo);
    }
    const [row] = await this.db
      .select()
      .from(equipamento)
      .where(eq(equipamento.pareamentoCodigo, c));
    if (!row) throw new BadRequestException('Código não encontrado. Gere um novo no Regem.');
    if (row.pareamentoExpiraEm && row.pareamentoExpiraEm.getTime() < Date.now())
      throw new BadRequestException('Código expirado. Gere um novo no Regem.');
    if (row.revogadoEm) throw new BadRequestException('Este equipamento foi revogado.');
    this.recusarAppNaLoja(row.tipo); // a cópia daqui traz o código da nuvem: o celular pareia lá
    // Código digitado no aparelho errado: recusa SEM gastar (senão troca o segredo do aparelho dono do código) e diz
    // onde ele vale. O caixa e o garçom pareiam pela mesma tela. Quem não manda o tipo (estação antiga) segue aceito.
    if (tipo && !mesmoLugarDeParear(row.tipo, tipo)) {
      const onde = ondeDigitar(row.tipo);
      throw new BadRequestException(
        tipo === 'tela_senhas'
          ? 'Este código é de outro equipamento, não de uma tela de senhas. Gere o código na tela de senhas, em Equipamentos.'
          : `Este código é de "${row.nome}", não deste aparelho${onde ? ` — digite-o ${onde.titulo.charAt(0).toLowerCase()}${onde.titulo.slice(1)}` : ''}. Ele continua valendo.`,
      );
    }

    const segredo = randomBytes(32).toString('hex');
    await this.db
      .update(equipamento)
      .set({
        segredoHash: this.hash(segredo),
        pareadoEm: new Date(),
        pareamentoCodigo: null, // uso único
        pareamentoExpiraEm: null,
        // Amarra o token ao hardware que pareou (anti-clone). Enforcement por
        // requisição fica p/ 1.3b; aqui capturamos o binding.
        fingerprint: fingerprint ? String(fingerprint).slice(0, 200) : row.fingerprint,
      })
      .where(eq(equipamento.id, row.id));

    await this.auditoria.registrar({
      tenantId: row.tenantId,
      tipo: 'config',
      acao: 'terminal_pareado',
      entidadeTipo: 'equipamento',
      entidadeId: row.id,
      origem: 'terminal',
      detalhe: { nome: row.nome },
    });
    return {
      terminalId: row.id,
      segredo, // única vez que sai em claro
      nome: row.nome,
      tipo: row.tipo,
      unidadeId: row.unidadeId,
    };
  }

  // O revisor do Google Play (revisao-da-play.ts): o equipamento da variável, só se for um celular de atendimento ativo —
  // qualquer outra coisa (outro tipo, revogado, apagado, sem o segredo do servidor, código digitado em outro aparelho)
  // responde como código desconhecido, sem dizer que o código existe. Não gasta o código nem troca o segredo de quem
  // já pareou: o segredo é sempre o mesmo.
  private async parearRevisaoDaPlay(revisao: RevisaoDaPlay, fingerprint?: string, tipo?: string) {
    const desconhecido = () => new BadRequestException('Código não encontrado. Gere um novo no Regem.');
    const [row] = await this.db.select().from(equipamento).where(eq(equipamento.id, revisao.equipamentoId));
    if (!row || row.tipo !== 'atendimento' || !row.ativo || row.revogadoEm) {
      this.logger.warn(`${VARIAVEL_DA_REVISAO}: o equipamento ${revisao.equipamentoId} não é um celular de atendimento ativo.`);
      throw desconhecido();
    }
    if (tipo && !mesmoLugarDeParear(row.tipo, tipo)) throw desconhecido();
    const segredo = segredoDaRevisao(revisao);
    if (!segredo) {
      this.logger.error(`${VARIAVEL_DA_REVISAO}: sem o JWT_SECRET do servidor não há segredo para o celular do revisor.`);
      throw desconhecido();
    }
    await this.db
      .update(equipamento)
      .set({
        segredoHash: this.hash(segredo),
        pareadoEm: new Date(),
        fingerprint: fingerprint ? String(fingerprint).slice(0, 200) : row.fingerprint,
      })
      .where(eq(equipamento.id, row.id));
    await this.auditoria.registrar({
      tenantId: row.tenantId,
      tipo: 'config',
      acao: 'terminal_pareado',
      entidadeTipo: 'equipamento',
      entidadeId: row.id,
      origem: 'terminal',
      detalhe: { nome: row.nome, revisaoDaPlay: true },
    });
    return { terminalId: row.id, segredo, nome: row.nome, tipo: row.tipo, unidadeId: row.unidadeId };
  }

  /**
   * Por que o `validarSegredo` recusou (parear sem reinstalar, 22/10/2026): só a REVOGAÇÃO faz o PC esquecer o
   * pareamento. "Desconhecido" acontece no servidor recém-reinstalado enquanto o cadastro volta da nuvem (e com o mesmo
   * segredo de antes); "segredo" quando o terminal foi pareado de novo em outro PC — nos dois o PC guarda o que tem.
   */
  async motivoDaRecusa(tenantId: string, terminalId: string): Promise<'revogado' | 'desconhecido' | 'segredo'> {
    if (!/^[0-9a-f-]{36}$/i.test(terminalId)) return 'desconhecido';
    const [row] = await this.db
      .select({ ativo: equipamento.ativo, revogadoEm: equipamento.revogadoEm })
      .from(equipamento)
      .where(and(eq(equipamento.id, terminalId), eq(equipamento.tenantId, tenantId)));
    if (!row) return 'desconhecido';
    if (!row.ativo || row.revogadoEm) return 'revogado';
    return 'segredo';
  }

  private carregandoAte = 0;
  private carregandoValor = false;
  /**
   * O servidor da loja ainda está trazendo o cadastro da nuvem (reinstalação: o instalador pede a restauração e o
   * sync-daemon marca `restaurando` enquanto carrega). Lido de `sync_state`, guardado por 10 s. Sem a tabela: não.
   */
  async servidorCarregando(agoraMs: number = Date.now()): Promise<boolean> {
    if (!ehServidorLocal()) return false;
    if (agoraMs < this.carregandoAte) return this.carregandoValor;
    let valor = false;
    try {
      const r: any = await this.db.execute(
        sql`select 1 from sync_state where chave in ('restaurar_solicitado', 'restaurando') and valor = '1' limit 1`,
      );
      valor = (r.rows ?? r).length > 0;
    } catch {
      valor = false; // sem a sync_state (o sync-daemon ainda não rodou): não há restauração em andamento
    }
    this.carregandoValor = valor;
    this.carregandoAte = agoraMs + 10_000;
    return valor;
  }

  // Confere o segredo que o PC manda no header. Devolve o equipamento ou null.
  /**
   * O CELULAR DO APP "REGEM ATENDIMENTO" (mig 353): confere o segredo do aparelho ANTES de qualquer login (ainda não há
   * empresa no pedido — ela sai do aparelho). Só o tipo `atendimento`, ativo, não revogado e COM segredo (não existe app
   * de antes do pareamento). A recusa diz o motivo em `code`, como a do caixa (V70): só `TERMINAL_REVOGADO` faz o app
   * esquecer o pareamento. Grava o último uso no máximo a cada 5 min.
   */
  async aparelhoDeAtendimento(terminalId: unknown, segredo: unknown): Promise<{ id: string; tenantId: string; unidadeId: string | null; nome: string }> {
    const id = String(terminalId ?? '');
    const s = String(segredo ?? '');
    const naoReconhecido = () =>
      new ForbiddenException({
        message: 'Este celular não foi reconhecido. Se continuar, gere um código novo em Configurações › Equipamentos e pareie de novo.',
        code: 'TERMINAL_NAO_RECONHECIDO',
      });
    if (!/^[0-9a-f-]{36}$/i.test(id) || !s) throw naoReconhecido();
    const [row] = await this.db.select().from(equipamento).where(and(eq(equipamento.id, id), eq(equipamento.tipo, 'atendimento')));
    if (!row) throw naoReconhecido();
    if (!row.ativo || row.revogadoEm)
      throw new ForbiddenException({
        message: 'Este celular foi revogado no Regem. Peça um código novo ao gestor e pareie de novo.',
        code: 'TERMINAL_REVOGADO',
      });
    if (!row.segredoHash || this.hash(s) !== row.segredoHash) throw naoReconhecido();
    const usadoEm = row.ultimoUsoEm ? new Date(row.ultimoUsoEm as any).getTime() : 0;
    if (!usadoEm || Date.now() - usadoEm >= USO_GRAVAR_A_CADA_MS)
      await this.db.update(equipamento).set({ ultimoUsoEm: new Date() }).where(eq(equipamento.id, row.id));
    return { id: row.id, tenantId: row.tenantId, unidadeId: row.unidadeId ?? null, nome: row.nome };
  }

  /**
   * O PROGRAMA DA PONTE DO CHAT (mig 366): confere o segredo do PC a cada chamada da ponte (não há login de pessoa). Só o
   * tipo `ponte_chat`, ativo, não revogado e COM segredo — e com a MESMA régua de "acesso vale" da integração (V75,
   * ERR-302): empresa viva e loja viva. A ponte recebe nome de cliente e o que ele escreveu; loja apagada não recebe nada.
   * A recusa diz o motivo em `code` (V70): só `TERMINAL_REVOGADO` faz o programa esquecer o pareamento. Último uso no
   * máximo a cada 5 min.
   */
  async aparelhoDaPonte(terminalId: unknown, segredo: unknown): Promise<{ id: string; tenantId: string; unidadeId: string | null; nome: string }> {
    const id = String(terminalId ?? '');
    const s = String(segredo ?? '');
    const naoReconhecido = () =>
      new ForbiddenException({
        message: 'Este PC não foi reconhecido. Se continuar, gere um código novo em Configurações › Equipamentos e pareie a ponte de novo.',
        code: 'TERMINAL_NAO_RECONHECIDO',
      });
    if (!/^[0-9a-f-]{36}$/i.test(id) || !s) throw naoReconhecido();
    const r: any = await this.db.execute(sql`
      select e.id, e.tenant_id, e.unidade_id, e.nome, e.ativo, e.revogado_em, e.segredo_hash, e.ultimo_uso_em,
             emp.deleted_at is not null as empresa_apagada,
             (e.unidade_id is not null and (u.id is null or u.deleted_at is not null)) as loja_apagada
        from equipamento e
        join empresa emp on emp.id = e.tenant_id
        left join unidade u on u.id = e.unidade_id
       where e.id = ${id}::uuid and e.tipo = 'ponte_chat'`);
    const row = (r.rows ?? r)[0];
    if (!row) throw naoReconhecido();
    if (!row.ativo || row.revogado_em || row.empresa_apagada || row.loja_apagada)
      throw new ForbiddenException({
        message: row.loja_apagada || row.empresa_apagada
          ? 'A loja desta ponte não existe mais no Regem. A ponte parou.'
          : 'A ponte deste PC foi revogada no Regem. Peça um código novo ao gestor e pareie de novo.',
        code: 'TERMINAL_REVOGADO',
      });
    if (!row.segredo_hash || this.hash(s) !== row.segredo_hash) throw naoReconhecido();
    const usadoEm = row.ultimo_uso_em ? new Date(row.ultimo_uso_em).getTime() : 0;
    if (!usadoEm || Date.now() - usadoEm >= USO_GRAVAR_A_CADA_MS)
      await this.db.update(equipamento).set({ ultimoUsoEm: new Date() }).where(eq(equipamento.id, row.id));
    return { id: row.id, tenantId: row.tenant_id, unidadeId: row.unidade_id ?? null, nome: row.nome };
  }

  async validarSegredo(tenantId: string, terminalId: string, segredo?: string | null) {
    // Id fora do formato (cabeçalho adulterado ou corrompido): recusa sem consultar — o banco recusaria o uuid com 500.
    if (!terminalId || !/^[0-9a-f-]{36}$/i.test(String(terminalId))) return null;
    const [row] = await this.db
      .select()
      .from(equipamento)
      .where(
        and(
          eq(equipamento.id, terminalId),
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.ativo, true),
        ),
      );
    if (!row || row.revogadoEm) return null;
    // Compatibilidade: PC pareado ANTES da mig 142 ainda não tem segredo — segue
    // valendo até parear de novo, senão o cliente fica sem PDV no dia do deploy.
    if (!row.segredoHash) return row;
    if (!segredo || this.hash(segredo) !== row.segredoHash) return null;
    const usadoEm = row.ultimoUsoEm ? new Date(row.ultimoUsoEm as any).getTime() : 0;
    if (!usadoEm || Date.now() - usadoEm >= USO_GRAVAR_A_CADA_MS) {
      await this.db
        .update(equipamento)
        .set({ ultimoUsoEm: new Date() })
        .where(eq(equipamento.id, row.id));
    }
    return row;
  }

  /**
   * Estação de impressão (mig 324): confere o segredo do PC que imprime as impressoras ligadas
   * nele. Só o tipo `estacao_impressao`, ativo, não revogado e COM segredo — não existe estação de
   * antes do pareamento, então não há a tolerância do `validarSegredo` para PC sem segredo.
   * Não grava "último uso" a cada chamada: a estação consulta a fila a cada ~25 s e cada gravação
   * renovaria o `updated_at` de uma linha que sincroniza (o mesmo vaivém do ERR-235).
   * Devolve o equipamento ou null.
   */
  async validarEstacao(estacaoId: string, segredo?: string | null) {
    if (!estacaoId || !/^[0-9a-f-]{36}$/i.test(estacaoId) || !segredo) return null;
    const [row] = await this.db
      .select()
      .from(equipamento)
      .where(
        and(
          eq(equipamento.id, estacaoId),
          eq(equipamento.tipo, 'estacao_impressao'),
          eq(equipamento.ativo, true),
        ),
      );
    if (!row || row.revogadoEm || !row.segredoHash) return null;
    const recebido = Buffer.from(this.hash(String(segredo)), 'hex');
    const guardado = Buffer.from(row.segredoHash, 'hex');
    if (recebido.length !== guardado.length || !timingSafeEqual(recebido, guardado)) return null;
    return row;
  }

  /**
   * Por que a TV de senhas foi recusada (V70, auditoria do KDS, rodada 2, KDS-R1-14): `TERMINAL_REVOGADO` só quando ESTA
   * tela existe e foi revogada/desligada — aí a TV esquece o pareamento e pede o código. O resto (id que não existe aqui,
   * segredo que não confere — o servidor da loja recém-instalado que ainda não recebeu a TV) é `TERMINAL_NAO_RECONHECIDO`:
   * a TV guarda a credencial e tenta de novo. Antes toda recusa fazia a TV apagar a credencial.
   */
  async motivoDaRecusaDaTela(telaId: string): Promise<'TERMINAL_REVOGADO' | 'TERMINAL_NAO_RECONHECIDO'> {
    if (!telaId || !/^[0-9a-f-]{36}$/i.test(telaId)) return 'TERMINAL_NAO_RECONHECIDO';
    const [row] = await this.db
      .select({ ativo: equipamento.ativo, revogadoEm: equipamento.revogadoEm })
      .from(equipamento)
      .where(and(eq(equipamento.id, telaId), eq(equipamento.tipo, 'tela_senhas')));
    return row && (!row.ativo || row.revogadoEm) ? 'TERMINAL_REVOGADO' : 'TERMINAL_NAO_RECONHECIDO';
  }

  /**
   * Tela de senhas (mig 337): a TV se identifica pelo id + o segredo que recebeu no pareamento, sem login. Só o tipo
   * `tela_senhas`, ativo, não revogado e COM segredo. Como a estação, não grava "último uso" a cada leitura: a TV lê
   * a cada aviso e a cada 30 s, e cada gravação renovaria o `updated_at` de uma linha que sincroniza (ERR-235).
   * Devolve o equipamento ou null.
   */
  async validarTela(telaId: string, segredo?: string | null) {
    if (!telaId || !/^[0-9a-f-]{36}$/i.test(telaId) || !segredo) return null;
    const [row] = await this.db
      .select()
      .from(equipamento)
      .where(and(eq(equipamento.id, telaId), eq(equipamento.tipo, 'tela_senhas'), eq(equipamento.ativo, true)));
    if (!row || row.revogadoEm || !row.segredoHash) return null;
    const recebido = Buffer.from(this.hash(String(segredo)), 'hex');
    const guardado = Buffer.from(row.segredoHash, 'hex');
    if (recebido.length !== guardado.length || !timingSafeEqual(recebido, guardado)) return null;
    return row;
  }


  // Cadastra um device. O token é exibido UMA vez (não volta em listagens).
  async criar(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    dto: CreateEquipamentoDto,
  ) {
    // A CHAVE DA TENTATIVA (EDGE-R1-130, V149 — `cadastro-com-chave.ts`): o id sai da chave (da empresa e de quem cadastra) e a
    // intenção fica gravada na trilha do cadastro. A chave e a intenção são conferidas ANTES de qualquer conferência de estado
    // (servidor da loja, impressora, estação): o reenvio de um cadastro que já entrou devolve o mesmo, mesmo que o estado mude.
    const chave = lerChaveDoCadastro((dto as any)?.chave);
    const idDaChave = chave ? uuidDeChave('equipamento', tenantId, atorId ?? '', chave) : null;
    const intencao = chave ? intencaoDoCadastro(dto as any) : null;
    if (idDaChave) {
      const ja = await this.cadastroDaChave(tenantId, idDaChave);
      if (ja) return this.repeticaoDoCadastro(ja, intencao!);
    }
    // F10 — impressora/KDS são config de impressão: com edge ativo, cria no edge. A estação de
    // impressão também: ela pareia e imprime pelo servidor da loja (mig 324).
    // A tela de senhas também (mig 337): ela mostra a cozinha do servidor da loja e pareia nele.
    // A loja do equipamento novo decide (EDGE-R1-76); sem loja, a empresa inteira.
    if (['impressora', 'kds', 'estacao_impressao', 'tela_senhas'].includes(dto.tipo)) await this.garantirConfigLocal(tenantId, dto.tipo, dto.unidadeId ?? null);
    this.recusarAppNaLoja(dto.tipo);
    if (dto.tipo === 'pdv')
      await garantirImpressoraDaLoja(this.db, tenantId, dto.impressoraPadraoId ?? null, dto.unidadeId ?? null);
    // "Ligada em" (mig 324): a mesma conferência do salvar impressora.
    if (dto.tipo === 'impressora' && dto.estacaoId) await this.conferirEstacao(tenantId, dto.estacaoId, dto.unidadeId ?? null);
    // O KDS novo já com a impressora do ticket (IMP-R6-07): a etiquetadora ZPL/EPL não imprime a via de produção.
    if (dto.tipo === 'kds' && dto.impressoraDestinoId) {
      const [imp] = await this.db
        .select({ nome: equipamento.nome, linguagemEtiqueta: equipamento.linguagemEtiqueta })
        .from(equipamento)
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, dto.impressoraDestinoId), eq(equipamento.tipo, 'impressora')));
      if (imp) this.exigirQueImprimaAFicha(imp);
      // E não a do caixa (pedido do dono, 24/12/2026): a ficha do KDS é a via de produção.
      if (imp) await this.exigirQueRecebaAProducao(tenantId, dto.impressoraDestinoId, dto.unidadeId ?? null, imp.nome);
    }
    const token = this.novoToken();
    const valores = {
        tenantId,
        estacaoId: dto.tipo === 'impressora' ? dto.estacaoId ?? null : undefined,
        unidadeId: dto.unidadeId,
        tipo: dto.tipo,
        nome: dto.nome,
        token,
        mac: dto.mac,
        escopo: dto.escopo ?? 'producao',
        papel: dto.papel,
        // Papel múltiplo (mig 167): usa os flags se vierem; senão deriva do papel
        // (compat com clientes antigos que só mandam `papel`).
        fazCupom:
          dto.tipo === 'impressora'
            ? (dto.fazCupom ?? dto.papel === 'cupom')
            : undefined,
        fazProducao:
          dto.tipo === 'impressora'
            ? (dto.fazProducao ?? (dto.papel === 'producao' || dto.papel == null))
            : undefined,
        setorId: dto.setorId,
        // Impressora: conexão rede (IP:porta) ou local (USB/Windows por nome).
        conexao: dto.tipo === 'impressora' ? (dto.conexao === 'local' ? 'local' : 'rede') : undefined,
        host: dto.tipo === 'impressora' && dto.conexao === 'local' ? null : dto.host,
        porta: dto.tipo === 'impressora' && dto.conexao === 'local' ? null : dto.porta,
        dispositivo: dto.tipo === 'impressora' && dto.conexao === 'local' ? dto.dispositivo : undefined,
        largura: dto.tipo === 'impressora' ? dto.largura ?? 80 : undefined,
        codepage: dto.tipo === 'impressora' ? dto.codepage ?? null : undefined, // acentos (mig 269)
        setoresAtendidos:
          dto.tipo === 'impressora' && Array.isArray(dto.setoresAtendidos)
            ? dto.setoresAtendidos
            : undefined,
        padrao: dto.tipo === 'impressora' ? !!dto.padrao : undefined,
        // Forma da via de produção (mig 335); o DTO já recusou o que não é 'itens' nem 'completo'.
        formaProducao: dto.tipo === 'impressora' && dto.formaProducao ? formaDaVia(dto.formaProducao) : undefined,
        impressoraPadraoId:
          dto.tipo === 'pdv' ? dto.impressoraPadraoId ?? null : undefined,
        // Sub-PDV salão (mig 133): ponto de lançamento atrelado a um PDV main.
        pdvMainId: dto.tipo === 'salao' ? dto.pdvMainId ?? null : undefined,
        // KDS — impressão guiada por etapa (mig 129).
        imprimeAoAvancar: dto.tipo === 'kds' ? !!dto.imprimeAoAvancar : undefined,
        imprimeNoStatus:
          dto.tipo === 'kds'
            ? ['recebido', 'preparo', 'pronto', 'entregue'].includes(dto.imprimeNoStatus ?? '')
              ? (dto.imprimeNoStatus as string)
              : 'pronto'
            : undefined,
        impressoraDestinoId: dto.tipo === 'kds' ? dto.impressoraDestinoId ?? null : undefined,
    };
    if (!idDaChave) {
      // Sem chave (cliente antigo): como sempre — cada envio é um cadastro.
      const [row] = await this.db.insert(equipamento).values(valores).returning();
      await this.auditoria.registrar({
        tenantId,
        atorId,
        atorPerfil,
        tipo: 'modulos',
        acao: 'cadastrou_equipamento',
        entidadeTipo: 'equipamento',
        entidadeId: row.id,
        detalhe: { tipo: row.tipo, nome: row.nome },
      });
      // token só aqui — para configurar o device.
      return { ...this.publico(row), token };
    }
    // Com chave: o equipamento e a trilha com a intenção entram JUNTOS (ou nenhum) — a repetição decide pela intenção gravada.
    // A chave pega a vez pela chave primária (`on conflict do nothing`): duas tentativas juntas com a mesma chave gravam uma.
    const row = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const [r] = await tx.insert(equipamento).values({ id: idDaChave, ...valores }).onConflictDoNothing({ target: equipamento.id }).returning();
        if (!r) return null;
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId,
          atorId,
          atorPerfil,
          tipo: 'modulos',
          acao: 'cadastrou_equipamento',
          entidadeTipo: 'equipamento',
          entidadeId: r.id,
          detalhe: { tipo: r.tipo, nome: r.nome, intencao },
        });
        return r;
      }),
    );
    if (!row) {
      // Outra tentativa com a mesma chave gravou enquanto esta conferia: a decisão é pela gravada.
      const ja = await this.cadastroDaChave(tenantId, idDaChave);
      if (!ja)
        throw new ConflictException({ statusCode: 409, code: 'EQUIPAMENTO_JA_CADASTRADO', message: 'Este cadastro já foi feito. Feche e confira na lista.' });
      return this.repeticaoDoCadastro(ja, intencao!);
    }
    // token só aqui — para configurar o device.
    return { ...this.publico(row), token };
  }

  /** O equipamento gravado com o id da chave (EDGE-R1-130) e a intenção que o cadastro gravou na trilha (a 1ª linha dele). */
  private async cadastroDaChave(tenantId: string, id: string): Promise<{ row: any; intencao: string | null } | null> {
    const [row] = await this.db
      .select()
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id)));
    if (!row) return null;
    const r: any = await this.db.execute(sql`
      select detalhe ->> 'intencao' as intencao
        from audit_log
       where tenant_id = ${tenantId} and tipo = 'modulos' and acao = 'cadastrou_equipamento'
         and entidade_tipo = 'equipamento' and entidade_id = ${id}::uuid
       order by seq asc nulls last, created_at asc
       limit 1`);
    return { row, intencao: ((r.rows ?? r)[0]?.intencao as string | null) ?? null };
  }

  /**
   * O reenvio da mesma tentativa (EDGE-R1-130, V149): o mesmo pedido → o que a 1ª fez, com o token (ele só aparece no cadastro, e
   * a resposta da 1ª se perdeu); outro pedido com a mesma chave → 409 `EQUIPAMENTO_JA_CADASTRADO` com o gravado (sem o token);
   * revogado depois do cadastro → 409 `EQUIPAMENTO_REVOGADO` (nunca o revogado como criado, nem um segundo calado).
   */
  private repeticaoDoCadastro(ja: { row: any; intencao: string | null }, intencao: string) {
    const { row } = ja;
    const gravado = this.publico(row);
    if (!ja.intencao || ja.intencao !== intencao)
      throw new ConflictException({
        statusCode: 409,
        code: 'EQUIPAMENTO_JA_CADASTRADO',
        message: `Este cadastro já foi feito com outros dados ("${row.nome}"). Feche e confira na lista; para outro equipamento, cadastre de novo.`,
        details: { equipamento: gravado },
      });
    if (!row.ativo)
      throw new ConflictException({
        statusCode: 409,
        code: 'EQUIPAMENTO_REVOGADO',
        message: `Este cadastro já foi feito ("${row.nome}") e o equipamento foi revogado depois. Reative em "Revogados" ou cadastre de novo.`,
        details: { equipamento: gravado },
      });
    return { ...gravado, token: row.token as string, repetida: true as const };
  }

  async listar(tenantId: string) {
    const rows = await this.db
      .select()
      .from(equipamento)
      .where(eq(equipamento.tenantId, tenantId))
      .orderBy(desc(equipamento.createdAt));
    let lista: any[] = rows.map((r) => this.publico(r));
    if (rows.some((r) => r.tipo === 'estacao_impressao')) {
      const sinais = await this.sinaisDasEstacoes(tenantId);
      lista = lista.map((e: any) => (e.tipo === 'estacao_impressao' ? { ...e, estacao: sinais.get(e.id) ?? null } : e));
    }
    if (!ehServidorLocal() && rows.some((r) => r.tipo === 'servidor_local')) {
      const sinais = await this.sinaisDosServidores(tenantId);
      lista = lista.map((e: any) => (e.tipo === 'servidor_local' ? { ...e, servidor: sinais.get(e.id) ?? null } : e));
    }
    // A ponte do chat do iFood e da 99 (peça 6 do protótipo de conexão): em qual PC ela roda e o papel de agora. Só na
    // nuvem — no servidor da loja as tabelas da ponte não existem e a linha vem sem `ponte` (a tela diz que é da nuvem).
    if (!ehServidorLocal() && rows.some((r) => r.tipo === 'ponte_chat')) {
      const pontes = await this.sinaisDasPontes(tenantId);
      lista = lista.map((e: any) => (e.tipo === 'ponte_chat' && pontes.has(e.id) ? { ...e, ponte: pontes.get(e.id) } : e));
    }
    // Quem está ligado AGORA (conexão PC ↔ servidor, parte 1): terminal com o app aberto e estação.
    const temPresenca = (tipo: string) => (TIPOS_PRESENTES as readonly string[]).includes(tipo);
    if (rows.some((r) => temPresenca(r.tipo))) {
      const presentes = await this.presencas(tenantId);
      lista = lista.map((e: any) => (temPresenca(e.tipo) ? { ...e, presenca: presentes.get(e.id) ?? null } : e));
    }
    return lista;
  }

  /**
   * A presença de cada terminal e estação: no servidor da loja, a da memória (eles falam com ele); na
   * nuvem de uma loja com servidor, o resumo que o servidor manda na saúde da batida (só de batidas
   * dos últimos 10 min). Vale a mais recente. Best-effort: sem nada, a lista sai sem presença.
   */
  private async presencas(tenantId: string): Promise<Map<string, PresencaPublica>> {
    const mapa = new Map<string, PresencaPublica>();
    const guardar = (id: string, p: PresencaPublica) => {
      const atual = mapa.get(id);
      if (!atual || Date.parse(p.vistoEm) > Date.parse(atual.vistoEm)) mapa.set(id, p);
    };
    const texto = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    if (ehServidorLocal()) {
      for (const p of this.presenca?.doTenant(tenantId) ?? []) {
        guardar(p.id, { vistoEm: p.vistoEm, ip: p.ip, endereco: p.endereco, maquina: p.maquina, versao: p.versao });
      }
      return mapa;
    }
    try {
      const r: any = await this.db.execute(sql`
        select saude from edge_status where tenant_id = ${tenantId} and recebido_em >= now() - interval '10 minutes'`);
      const agora = Date.now();
      for (const x of r.rows ?? r) {
        const sd = typeof x.saude === 'string' ? JSON.parse(x.saude) : x.saude;
        for (const p of Array.isArray(sd?.presenca?.pcs) ? sd.presenca.pcs : []) {
          const visto = Date.parse(String(p?.vistoEm ?? ''));
          if (!p?.id || !Number.isFinite(visto) || agora - visto > JANELA_PRESENCA_MS) continue;
          guardar(String(p.id), {
            vistoEm: new Date(visto).toISOString(),
            ip: texto(p.ip, 64),
            endereco: texto(p.endereco, 120),
            maquina: texto(p.maquina, 120),
            versao: texto(p.versao, 40),
          });
        }
      }
    } catch { /* sem edge_status */ }
    return mapa;
  }

  /**
   * A PONTE DO CHAT de cada aparelho `ponte_chat` ativo (peça 6 do protótipo de conexão): o PC onde ela roda
   * (`chat_ponte.maquina` — o nome do Windows, o mesmo que a estação e o servidor mandam: a tela junta no cartão do PC), o
   * último sinal, a versão, os logins, o papel escolhido nos ajustes e, por canal CONECTADO, o papel de AGORA pela regra
   * única (`quemResponde`, entre as pontes da mesma loja — a mesma conta da faixa do Atendimento e da fila de saída); e o
   * movimento de hoje (o dia da operação). Só na nuvem. Best-effort: sem ler, a lista sai sem `ponte` (e o motivo no log).
   */
  private async sinaisDasPontes(tenantId: string) {
    const mapa = new Map<string, any>();
    try {
      const [pontes, config, conectados, hoje] = await Promise.all([
        this.db.execute(sql`
          select e.id, e.unidade_id as "unidadeId", e.created_at as "criadaEm", coalesce(cp.papel, 'auto') as papel,
                 cp.maquina, cp.versao, cp.visto_em as "vistoEm", cp.pausada_em as "pausadaEm",
                 coalesce((cp.plataformas -> 'ifood' ->> 'logado')::boolean, false) as ifood,
                 coalesce((cp.plataformas -> '99food' ->> 'logado')::boolean, false) as n99,
                 coalesce((cp.plataformas -> '99food' ->> 'lendo')::boolean, false) as "n99Lendo",
                 coalesce(cp.plataformas -> 'ifood' ->> 'pagina' = ${PAGINA_NAO_ABRIU}, false) as "ifoodNaoAbriu",
                 coalesce(cp.plataformas -> '99food' ->> 'pagina' = ${PAGINA_NAO_ABRIU}, false) as "n99NaoAbriu"
            from equipamento e
            left join chat_ponte cp on cp.equipamento_id = e.id
           where e.tenant_id = ${tenantId}::uuid and e.tipo = 'ponte_chat' and e.ativo and e.revogado_em is null`),
        this.db.execute(sql`select chat_ponte_ligada from robo_config where tenant_id = ${tenantId}::uuid`),
        this.db.execute(sql`
          select distinct canal from integracao where tenant_id = ${tenantId}::uuid and ativo and canal in ('ifood', '99food')`),
        this.db.execute(sql`
          select ponte_id as id,
                 count(*) filter (where direcao = 'entrada')::int as recebidas,
                 count(*) filter (where direcao = 'saida' and estado = 'enviada')::int as enviadas,
                 max(criado_em) filter (where direcao = 'entrada') as "ultimaEm"
            from chat_plataforma_msg
           where tenant_id = ${tenantId}::uuid and criado_em >= ${instanteDe(hojeISO())} and ponte_id is not null
           group by ponte_id`),
      ]);
      const rows = (r: any): any[] => r.rows ?? r;
      const lista = rows(pontes);
      const ligada = rows(config)[0]?.chat_ponte_ligada === true;
      const canais = CANAIS.filter((c) => rows(conectados).some((x) => ehCanalDaPonte(x.canal) && x.canal === c));
      const doDia = new Map(rows(hoje).map((x) => [String(x.id), x]));
      const ms = (v: unknown) => (v ? new Date(v as string).getTime() : 0);
      const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
      const agora = Date.now();
      for (const p of lista) {
        // As pontes da mesma loja (a dela e as sem loja; a sem loja concorre com todas) — como `pontesDaLoja`.
        const daLoja = lista.filter((x) => !p.unidadeId || !x.unidadeId || x.unidadeId === p.unidadeId);
        // 'lendo' (4a, a 99): a ponte lê o chat do canal, mas ainda não envia por ele
        const papelAgora: Record<string, 'responde' | 'reserva' | 'lendo' | 'fora'> = {};
        for (const c of canais) {
          // pausada no PC (mig 368) não responde nem fica de reserva — como em `quemRespondePeloCanal`
          const candidatas: PonteCandidata[] = daLoja.map((x) => ({
            id: x.id,
            papel: x.papel,
            vistoEm: ms(x.vistoEm),
            logada: !x.pausadaEm && (c === 'ifood' ? x.ifood === true : x.n99 === true),
            criadaEm: ms(x.criadaEm),
          }));
          const logadaViva = !p.pausadaEm && (c === 'ifood' ? p.ifood === true : p.n99 === true) && agora - ms(p.vistoEm) <= VIVA_POR_MS;
          const lendoViva = c === '99food' && !p.pausadaEm && p.n99Lendo === true && agora - ms(p.vistoEm) <= VIVA_POR_MS;
          papelAgora[c] = quemResponde(candidatas, agora) === p.id ? 'responde' : logadaViva ? 'reserva' : lendoViva ? 'lendo' : 'fora';
        }
        const d = doDia.get(String(p.id));
        mapa.set(String(p.id), {
          maquina: p.maquina ?? null,
          versao: p.versao ?? null,
          vistoEm: iso(p.vistoEm),
          viva: !!p.vistoEm && agora - ms(p.vistoEm) <= VIVA_POR_MS,
          pausadaEm: iso(p.pausadaEm),
          logado: { ifood: p.ifood === true, '99food': p.n99 === true },
          // a página do canal não abriu naquele PC (ERR-2103): sem o chat, mas não por falta de login
          naoAbriu: CANAIS.filter((c) => (c === 'ifood' ? p.ifoodNaoAbriu : p.n99NaoAbriu) === true),
          papel: p.papel,
          ligada,
          canais: papelAgora,
          hoje: { recebidas: d?.recebidas ?? 0, enviadas: d?.enviadas ?? 0, ultimaEm: iso(d?.ultimaEm) },
        });
      }
    } catch (e: any) {
      this.logger.warn(`ponte do chat na lista de equipamentos (empresa ${tenantId}): ${e?.message ?? e}`);
    }
    return mapa;
  }

  // O sinal real de cada servidor da loja: a última saúde que ele mandou (`edge_status`, uma linha por
  // servidor). `ultimo_ping` do servidor nunca é gravado — a lista o dava como "nunca conectou",
  // mesmo o servidor em uso (ERR-236). Só na nuvem (a tabela é dela). Best-effort.
  private async sinaisDosServidores(tenantId: string) {
    const sinais = new Map<
      string,
      { vistoEm: string | null; versao: string | null; estado: string | null; rede: { ip: string | null; maquina: string | null } | null }
    >();
    try {
      const r: any = await this.db.execute(sql`
        select equipamento_id as id, recebido_em as "vistoEm", versao, estado, saude -> 'rede' as rede
          from edge_status where tenant_id = ${tenantId}`);
      for (const x of r.rows ?? r) {
        // O endereço do servidor na rede (conexão PC ↔ servidor): o grupo "Servidor da loja" em Equipamentos.
        const rede = redeDaSaude(typeof x.rede === 'string' ? JSON.parse(x.rede) : x.rede);
        sinais.set(String(x.id), {
          vistoEm: x.vistoEm ? new Date(x.vistoEm).toISOString() : null,
          versao: x.versao ?? null,
          estado: x.estado ?? null,
          rede: rede ? { ip: rede.ip, maquina: rede.maquina } : null,
        });
      }
    } catch { /* sem edge_status */ }
    return sinais;
  }

  /**
   * O IP do servidor da loja na rede, para a estação de impressão que o perdeu (conexão PC ↔ servidor,
   * parte 2): o roteador deu outro IP ao servidor e o nome regem.local não resolve naquele PC. A nuvem
   * sabe o IP pela saúde que o servidor manda a cada minuto (`edge_status.saude.rede`). Vale o servidor
   * da loja da estação (ou o sem loja — V4), ativo e não revogado; entre eles, o da própria loja e depois
   * o visto por último. A estação só usa o IP depois de conferir ali o certificado DA LOJA: esta resposta
   * sozinha não a faz confiar em ninguém. Só na nuvem (a tabela é dela). Sem sinal: `ip: null`.
   */
  async servidorParaEstacao(tenantId: string, unidadeId: string | null) {
    const vazio = { ip: null as string | null, maquina: null as string | null, vistoEm: null as string | null };
    try {
      const r: any = await this.db.execute(sql`
        select s.recebido_em as "vistoEm", s.saude -> 'rede' as rede
          from edge_status s
          join equipamento e on e.id = s.equipamento_id and e.tenant_id = s.tenant_id
         where s.tenant_id = ${tenantId}
           and e.tipo = 'servidor_local' and e.ativo and e.revogado_em is null
           and (${unidadeId}::uuid is null or e.unidade_id is null or e.unidade_id = ${unidadeId}::uuid)
         order by (e.unidade_id is not distinct from ${unidadeId}::uuid) desc, s.recebido_em desc
         limit 1`);
      const x = (r.rows ?? r)[0];
      const rede = x ? redeDaSaude(typeof x.rede === 'string' ? JSON.parse(x.rede) : x.rede) : null;
      if (!rede?.ip) return vazio;
      return { ip: rede.ip, maquina: rede.maquina, vistoEm: x.vistoEm ? new Date(x.vistoEm).toISOString() : null };
    } catch {
      return vazio; // sem edge_status
    }
  }

  // O último sinal de cada estação de impressão (mig 325): o desta base (a estação bate aqui) e, na
  // nuvem de uma loja com servidor local, o que o servidor manda na saúde (a estação bate nele). Vale
  // o mais recente. Best-effort: sem a tabela, a lista sai sem o sinal.
  private async sinaisDasEstacoes(tenantId: string) {
    type Sinal = { vistoEm: string | null; versao: string | null; maquina: string | null; impressoras: string[] };
    const sinais = new Map<string, Sinal>();
    const guardar = (id: string, s: Sinal) => {
      const atual = sinais.get(id);
      if (!atual || (s.vistoEm && (!atual.vistoEm || new Date(s.vistoEm) > new Date(atual.vistoEm)))) {
        sinais.set(id, { ...s, impressoras: s.impressoras.length ? s.impressoras : atual?.impressoras ?? [] });
      }
    };
    try {
      const r: any = await this.db.execute(sql`
        select equipamento_id as id, versao, maquina, impressoras, visto_em as "vistoEm"
          from estacao_status where tenant_id = ${tenantId}`);
      for (const x of r.rows ?? r) {
        guardar(String(x.id), {
          vistoEm: x.vistoEm ? new Date(x.vistoEm).toISOString() : null,
          versao: x.versao ?? null,
          maquina: x.maquina ?? null,
          impressoras: Array.isArray(x.impressoras) ? x.impressoras : [],
        });
      }
    } catch { /* banco sem a mig 325 */ }
    if (!ehServidorLocal()) {
      try {
        const r: any = await this.db.execute(sql`
          select saude from edge_status where tenant_id = ${tenantId} and recebido_em >= now() - interval '10 minutes'`);
        for (const x of r.rows ?? r) {
          const sd = typeof x.saude === 'string' ? JSON.parse(x.saude) : x.saude;
          for (const e of Array.isArray(sd?.estacoes) ? sd.estacoes : []) {
            if (e?.id) guardar(String(e.id), { vistoEm: e.vistoEm ?? null, versao: e.versao ?? null, maquina: e.maquina ?? null, impressoras: [] });
          }
        }
      } catch { /* sem edge_status */ }
    }
    return sinais;
  }

  // Define/limpa a impressora de cupom amarrada a um terminal de PDV.
  async setImpressoraTerminal(
    tenantId: string,
    id: string,
    impressoraId: string | null,
    ator?: AtorEquipamento,
  ) {
    const [term] = await this.db
      .select({ unidadeId: equipamento.unidadeId, antes: equipamento.impressoraPadraoId })
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id)));
    await garantirImpressoraDaLoja(this.db, tenantId, impressoraId, term?.unidadeId ?? null);
    const [row] = await this.db
      .update(equipamento)
      .set({ impressoraPadraoId: impressoraId || null })
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.id, id),
          eq(equipamento.tipo, 'pdv'),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException('Terminal não encontrado');
    const [antes, depois] = [term?.antes ?? null, row.impressoraPadraoId ?? null];
    if (antes !== depois) {
      // o nome das impressoras, para o histórico se ler sozinho
      await this.auditar(tenantId, ator, 'alterou_impressora_do_terminal', row, {
        nome: row.nome,
        impressoraAntes: await this.nomeDe(tenantId, antes),
        impressoraDepois: await this.nomeDe(tenantId, depois),
      });
    }
    return this.publico(row);
  }

  // "Configurar" de QUALQUER equipamento: o nome e, por tipo, o que dá para trocar depois do
  // cadastro — KDS: setor e escopo; sub-PDV do salão: o PDV principal. Campo ausente mantém (V16).
  // O tipo, a unidade e o token não mudam por aqui. A impressora (conexão, papel, vias…) continua em
  // `salvarImpressora`; a impressora de cupom do PDV, a impressão por etapa e o próximo KDS, nas
  // rotas próprias. Antes só a impressora tinha edição: os outros não tinham como trocar o nome.
  async atualizar(tenantId: string, id: string, dto: any, ator?: AtorEquipamento) {
    const [atual] = await this.db
      .select()
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id)));
    if (!atual) throw new NotFoundException('Equipamento não encontrado');
    if (!atual.ativo) throw new BadRequestException('Equipamento revogado não é editado.');
    // Com servidor local ativo, impressora, KDS e tela de senhas são configurados nele (mesma trava do cadastro).
    if (atual.tipo === 'impressora' || atual.tipo === 'kds' || atual.tipo === 'tela_senhas') await this.garantirConfigLocal(tenantId, atual.tipo, atual.unidadeId ?? null);
    this.recusarAppNaLoja(atual.tipo);

    const set: { nome?: string; escopo?: string; setorId?: string | null; pdvMainId?: string; proximoKdsId?: null } = {};
    const mudou: Record<string, { de: unknown; para: unknown }> = {};
    if (dto?.nome !== undefined) {
      const nome = String(dto.nome ?? '').trim();
      if (!nome) throw new BadRequestException('Informe o nome do equipamento.');
      if (nome.length > 80) throw new BadRequestException('O nome tem no máximo 80 caracteres.');
      if (nome !== atual.nome) {
        set.nome = nome;
        mudou.nome = { de: atual.nome, para: nome };
      }
    }
    if (atual.tipo === 'kds' && dto?.escopo !== undefined) {
      if (!['producao', 'entrega', 'avisos', 'despacho'].includes(dto.escopo)) throw new BadRequestException('Escopo do KDS inválido.');
      if (dto.escopo !== atual.escopo) {
        set.escopo = dto.escopo;
        mudou.escopo = { de: atual.escopo, para: dto.escopo };
        // O despacho é a última etapa (Cozinha em estações, entrega 2): não manda o pedido para outro KDS.
        if (dto.escopo === 'despacho' && atual.proximoKdsId) {
          set.proximoKdsId = null;
          mudou.proximoKds = { de: await this.nomeDe(tenantId, atual.proximoKdsId), para: null };
        }
      }
    }
    if (atual.tipo === 'kds' && dto?.setorId !== undefined) {
      const setorId: string | null = dto.setorId || null;
      // O setor é conferido contra a empresa: o id não é aceito cru do pedido.
      const nomeSetor = await this.nomeDoSetor(tenantId, setorId);
      if (setorId && !nomeSetor) throw new BadRequestException('Setor não encontrado.');
      if (setorId !== (atual.setorId ?? null)) {
        set.setorId = setorId;
        mudou.setor = { de: await this.nomeDoSetor(tenantId, atual.setorId), para: nomeSetor };
      }
    }
    if (atual.tipo === 'salao' && dto?.pdvMainId !== undefined) {
      const pdvMainId: string | null = dto.pdvMainId || null;
      if (!pdvMainId) throw new BadRequestException('Escolha o PDV principal.');
      const [main] = await this.db
        .select({ id: equipamento.id, nome: equipamento.nome, unidadeId: equipamento.unidadeId })
        .from(equipamento)
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, pdvMainId), eq(equipamento.tipo, 'pdv'), eq(equipamento.ativo, true)));
      if (!main) throw new BadRequestException('PDV principal não encontrado.');
      if (main.unidadeId && atual.unidadeId && main.unidadeId !== atual.unidadeId)
        throw new BadRequestException('O PDV principal é de outra loja.');
      if (pdvMainId !== (atual.pdvMainId ?? null)) {
        set.pdvMainId = pdvMainId;
        mudou.pdvPrincipal = { de: await this.nomeDe(tenantId, atual.pdvMainId), para: main.nome };
      }
    }
    if (!Object.keys(set).length) return this.publico(atual);

    const [row] = await this.db
      .update(equipamento)
      .set(set)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id)))
      .returning();
    await this.auditar(tenantId, ator, 'editou_equipamento', row, { nome: row.nome, tipo: row.tipo, mudou });
    return this.publico(row);
  }

  async revogar(tenantId: string, id: string, atorId: string | null, atorPerfil: string | null, via?: ViaDaAcao) {
    // No servidor da loja, o app de atendimento só aparece (a revogação dele é na nuvem, onde o celular fala).
    if (ehServidorLocal()) {
      const [t] = await this.db
        .select({ tipo: equipamento.tipo })
        .from(equipamento)
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id)));
      this.recusarAppNaLoja(t?.tipo);
    }
    const { row, cartoesMovidos, para } = await this.db.transaction(async (tx: any) => {
      const [row] = await tx
        .update(equipamento)
        // Também derruba o pareamento (mig 142): sem isso o PC revogado continuaria
        // se identificando com o segredo que já tem guardado.
        .set({ ativo: false, segredoHash: null, revogadoEm: new Date(), pareamentoCodigo: null })
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id)))
        .returning();
      if (!row) throw new NotFoundException('Equipamento não encontrado');
      // KDS desligado com cartão em andamento: os cartões vão para o PRÓXIMO KDS ligado da corrente dele (o mesmo que a
      // passagem no "Pronto" usaria); sem próximo, voltam à entrada da cozinha (sem destino) — o começo da corrente e o
      // painel de produção do PDV os mostram. Antes ficavam presos ao KDS desligado, fora de todas as filas, até alguém
      // religá-lo (auditoria do KDS, rodada 2, KDS-R1-05; decisão do dono, a recomendada: nada de recusar o desligar).
      if (row.tipo !== 'kds') return { row, cartoesMovidos: 0, para: null as string | null };
      // POR LOJA do cartão (ERR-832, achado de passagem do KDS-B na auditoria do KDS, rodada 2): o KDS da REDE serve
      // várias filiais e cada uma pode mandá-lo para um destino só dela (`vai:<loja>`, ERR-810). Antes todos os cartões
      // iam ao "vai para" geral do cadastro — o cartão da filial B parava num KDS que B nem usa. Agora cada loja segue a
      // corrente DELA (`correnteDosKds` + `proximoEfetivo` com a loja, os mesmos do avanço no "Pronto").
      const lojas: any = await tx.execute(sql`
        select distinct coalesce(unidade_id, ${row.unidadeId ?? null}::uuid)::text as loja from producao_pedido
         where tenant_id = ${tenantId}::uuid and destino_equipamento_id = ${id}::uuid
           and destino_tipo = 'kds' and status in ('recebido', 'preparo')`);
      let cartoesMovidos = 0;
      const destinos: Record<string, string> = {};
      for (const { loja } of (lojas.rows ?? lojas) as { loja: string | null }[]) {
        const corrente = await correnteDosKds(tx, tenantId, loja ?? null);
        const para = proximoEfetivo(corrente, id, loja ?? null);
        const movidos: any = await tx.execute(sql`
          update producao_pedido set destino_equipamento_id = ${para}::uuid, updated_at = now()
           where tenant_id = ${tenantId}::uuid and destino_equipamento_id = ${id}::uuid
             and destino_tipo = 'kds' and status in ('recebido', 'preparo')
             and coalesce(unidade_id, ${row.unidadeId ?? null}::uuid) is not distinct from ${loja ?? null}::uuid
          returning id`);
        const n = ((movidos.rows ?? movidos) as any[]).length;
        cartoesMovidos += n;
        if (n) destinos[loja ?? 'sem loja'] = para ?? 'entrada da cozinha';
      }
      const varios = Object.values(destinos);
      return { row, cartoesMovidos, para: varios.length === 1 ? varios[0] : varios.length ? JSON.stringify(destinos) : null };
    });
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'modulos',
      acao: 'revogou_equipamento',
      entidadeTipo: 'equipamento',
      entidadeId: row.id,
      detalhe: { nome: row.nome, ...(cartoesMovidos ? { cartoesMovidos, cartoesPara: para ?? 'entrada da cozinha' } : {}), ...via?.detalhe },
      ...(via ? { atorTipo: via.atorTipo, origem: via.origem } : {}),
    });
    return this.publico(row);
  }

  /**
   * "Reativar" (ERR-236): desfaz uma revogação RECENTE. Em 14/10/2026 o dono revogou o servidor da loja
   * e o terminal em uso com um clique cada, e só voltaram por SQL. Vale até 30 dias depois da
   * revogação; auditado. A volta precisa passar pela regra que protege a revogação no servidor da
   * loja (ERR-235: só um pareamento posterior desfaz a revogação), então:
   *  • servidor da loja: volta na hora — a chave dele é a mesma. Recusa se a loja já tem outro
   *    servidor da loja dando sinal (ficariam dois). Ele não desce para a loja; a regra não se aplica.
   *  • PDV, salão e estação de impressão: o segredo foi apagado ao revogar → volta com um código novo
   *    (15 min) para o PC parear de novo; o código é o que deixa a volta passar no servidor da loja.
   *  • impressora, KDS e os demais: voltam com `pareado_em = agora` (a volta é uma decisão posterior à
   *    revogação). Com servidor da loja ativo, impressora, KDS e estação se reativam nele (F10).
   */
  async reativar(tenantId: string, id: string, atorId: string | null, atorPerfil: string | null, via?: ViaDaAcao) {
    const [row] = await this.db
      .select()
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id)));
    if (!row) throw new NotFoundException('Equipamento não encontrado');
    if (row.ativo) throw new BadRequestException('Este equipamento já está em uso.');
    if (row.revogadoEm && Date.now() - new Date(row.revogadoEm).getTime() > DIAS_PARA_REATIVAR * 86400000)
      throw new BadRequestException(`Revogado há mais de ${DIAS_PARA_REATIVAR} dias: cadastre o equipamento de novo.`);
    if (['impressora', 'kds', 'estacao_impressao', 'tela_senhas'].includes(row.tipo)) await this.garantirConfigLocal(tenantId, row.tipo, row.unidadeId ?? null);
    this.recusarAppNaLoja(row.tipo);
    if (row.tipo === 'servidor_local' && !row.integrador) {
      let outro: { nome: string } | undefined;
      try {
        const r: any = await this.db.execute(sql`
          select e.nome from equipamento e join edge_status s on s.equipamento_id = e.id
           where e.tenant_id = ${tenantId} and e.tipo = 'servidor_local' and e.ativo and e.integrador is null
             and e.id <> ${id}
             and (${row.unidadeId}::uuid is null or e.unidade_id is null or e.unidade_id = ${row.unidadeId}::uuid)
             and s.recebido_em >= now() - interval '10 minutes'
           limit 1`);
        outro = (r.rows ?? r)[0];
      } catch { /* sem edge_status: não há como saber de outro servidor vivo */ }
      if (outro) throw new ConflictException(`A loja já tem outro servidor da loja em uso ("${outro.nome}"). Reativar este deixaria dois.`);
    }

    // O celular do app de atendimento (mig 353) e a ponte do chat (mig 366) também voltam com código: o segredo foi
    // apagado ao revogar.
    const comCodigo = ['pdv', 'salao', 'estacao_impressao', 'tela_senhas', 'atendimento', 'ponte_chat'].includes(row.tipo);
    let codigo: string | null = null;
    if (comCodigo) {
      for (let i = 0; i < 5 && !codigo; i++) {
        const c = String(100000 + Math.floor(randomInt(900000)));
        if (!(await this.codigoEmUso(c))) codigo = c;
      }
      if (!codigo) throw new BadRequestException('Não consegui gerar um código agora. Tente de novo.');
    }
    const expiraEm = codigo ? new Date(Date.now() + CODIGO_VALE_MS) : null;
    const [volta] = await this.db
      .update(equipamento)
      .set({
        ativo: true,
        revogadoEm: null,
        ...(codigo ? { pareamentoCodigo: codigo, pareamentoExpiraEm: expiraEm } : row.tipo !== 'servidor_local' ? { pareadoEm: new Date() } : {}),
      })
      // Só o que continua revogado: dois cliques ao mesmo tempo reativam uma vez.
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id), eq(equipamento.ativo, false)))
      .returning();
    if (!volta) throw new ConflictException('Este equipamento acabou de ser reativado. Atualize a tela.');
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'modulos',
      acao: 'reativou_equipamento',
      entidadeTipo: 'equipamento',
      entidadeId: volta.id,
      detalhe: { nome: volta.nome, tipo: volta.tipo, revogadoEm: row.revogadoEm ?? null, comCodigo, ...via?.detalhe },
      ...(via ? { atorTipo: via.atorTipo, origem: via.origem } : {}),
    });
    // `validoPorSeg` (EDGE-R1-113): o código inicial da reativação também se conta pela duração, no relógio que não pula.
    return { ...this.publico(volta), codigo, expiraEm, validoPorSeg: codigo ? CODIGO_VALE_MS / 1000 : null, onde: codigo ? ondeDigitar(volta.tipo) : null };
  }

  /**
   * Servidor da loja SUBSTITUÍDO sai sozinho (decisão do dono, 25/09/2026): a loja troca de máquina,
   * ou reinstala com um `.exe` novo, e o `servidor_local` antigo ficava com o token ativo para sempre
   * (o piloto chegou a 6). Todo dia, revoga o que está há 10 dias sem sinal de vida E tem substituto
   * vivo na mesma loja (ou na rede) — nunca a credencial do GoGeM, nunca o único servidor de uma loja
   * parada. As regras estão em `revogarServidoresSubstituidos`.
   *
   * Onde roda (ERR-075): só na NUVEM — é lá que moram as credenciais `servidor_local` e o relatório
   * de status de cada servidor (`edge_status`); no servidor da loja o `servidor_local` nem existe.
   * Nunca lança: o job não pode derrubar nada.
   */
  @Cron('0 4 * * *') // 04:00 todos os dias
  async revogarServidoresSubstituidos(dias = DIAS_SEM_SINAL_PARA_REVOGAR, soEmpresas?: string[]) {
    if (ehServidorLocal()) return { revogados: 0 };
    let revogados: Awaited<ReturnType<typeof revogarServidoresSubstituidos>> = [];
    try {
      revogados = await revogarServidoresSubstituidos(this.db, dias, soEmpresas);
    } catch (e: any) {
      this.logger.error(`revogação de servidores substituídos não rodou: ${e?.message ?? e}`);
      return { revogados: 0 };
    }
    for (const r of revogados) {
      this.logger.warn(
        `servidor da loja "${r.nome}" (${r.id}, empresa ${r.tenant_id}) revogado: ${dias}+ dias sem sinal de vida, ` +
          `substituído por ${r.substituto}`,
      );
      await this.auditoria
        .registrar({
          tenantId: r.tenant_id,
          unidadeId: r.unidade_id,
          atorId: null,
          atorPerfil: 'servico',
          tipo: 'modulos',
          acao: 'revogou_equipamento',
          origem: 'automatico',
          entidadeTipo: 'equipamento',
          entidadeId: r.id,
          detalhe: {
            nome: r.nome,
            motivo: `servidor da loja substituído: ${dias} dias sem sinal de vida`,
            ultimoSinal: r.ultimo_sinal,
            substituto: r.substituto,
          },
        })
        .catch((e: any) => this.logger.warn(`auditoria da revogação de ${r.id} falhou: ${e?.message ?? e}`));
    }
    if (revogados.length) this.logger.log(`servidores substituídos revogados: ${revogados.length}`);
    return { revogados: revogados.length };
  }

  // Handshake do WebSocket: valida o token do device (só se ativo).
  async validarToken(token: string) {
    if (!token) return null;
    const [row] = await this.db
      .select()
      .from(equipamento)
      .where(and(eq(equipamento.token, token), eq(equipamento.ativo, true), isNull(equipamento.revogadoEm)));
    return row ?? null;
  }

  /**
   * O integrador se identificou (`X-Integrador`, GoGeM #137) chamando com o token DESTE
   * equipamento: ele é a credencial da integração (mig 290, ERR-108). O GoGeM aceita UM token por
   * empresa — o dele —, e é por esta marca que o aviso de cancelamento e o "Publicar no GoGeM"
   * escolhem o token, em vez de "um servidor_local qualquer" (5 de 6 davam 401).
   *
   * Só grava quando a marca muda, ou para renovar o "visto" de hora em hora: o GoGeM chama a cada
   * poucos minutos, e a decisão sai da linha que a autenticação já carregou. Servidor de LOJA (já
   * sincronizou) nunca vira credencial de integração pelo cabeçalho. Quem chama é o guard, na
   * nuvem: este método NUNCA lança — uma falha aqui não pode derrubar a chamada do GoGeM (V3).
   */
  async notarIntegrador(dev: any, cabecalho: unknown): Promise<void> {
    try {
      const integrador = String(cabecalho ?? '').trim().toLowerCase();
      if (!INTEGRADORES.has(integrador) || dev?.tipo !== 'servidor_local') return;
      if (dev.lastPushSeq != null || dev.lastPushTs != null) {
        const ultimo = this.recusaDeIntegradorLogada.get(dev.id) ?? 0;
        if (Date.now() - ultimo > INTEGRADOR_VISTO_MINUTOS * 60_000) {
          this.recusaDeIntegradorLogada.set(dev.id, Date.now());
          this.logger.warn(
            `X-Integrador: ${integrador} ignorado — o equipamento ${dev.id} (empresa ${dev.tenantId}) já ` +
              'sincronizou como servidor de loja; credencial de loja não vira credencial de integração.',
          );
        }
        return;
      }
      const vistoEm = dev.integradorVistoEm ? new Date(dev.integradorVistoEm).getTime() : 0;
      if (dev.integrador === integrador) {
        if (Date.now() - vistoEm < INTEGRADOR_VISTO_MINUTOS * 60_000) return;
        await this.db.execute(sql`update equipamento set integrador_visto_em = now() where id = ${dev.id}::uuid`);
        return;
      }
      // Marca. Com chamadas simultâneas, só a que de fato virou a marca audita e solta a fila.
      const r: any = await this.db.execute(sql`
        update equipamento set integrador = ${integrador}, integrador_visto_em = now()
         where id = ${dev.id}::uuid and integrador is distinct from ${integrador}
        returning id`);
      if (!(r.rows ?? r).length) return;
      const soltos = await soltarAvisosParados(this.db, dev.tenantId, integrador);
      this.logger.log(
        `equipamento ${dev.id} (empresa ${dev.tenantId}) marcado como credencial de ${integrador}` +
          (soltos ? ` — ${soltos} aviso(s) parado(s) de volta à fila` : ''),
      );
      await this.auditoria
        .registrar({
          tenantId: dev.tenantId,
          atorId: null,
          atorPerfil: 'servico',
          tipo: 'integracao',
          acao: 'marcou_credencial_integracao',
          entidadeTipo: 'equipamento',
          entidadeId: dev.id,
          detalhe: { integrador, nome: dev.nome, antes: dev.integrador ?? null, avisosSoltos: soltos },
        })
        .catch((e: any) => this.logger.warn(`auditoria da marca de ${integrador} falhou: ${e?.message ?? e}`));
    } catch (e: any) {
      this.logger.warn(`marca de integrador não gravada (equipamento ${dev?.id}): ${e?.message ?? e}`);
    }
  }

  async registrarPing(id: string) {
    await this.db
      .update(equipamento)
      .set({ ultimoPing: new Date() })
      .where(eq(equipamento.id, id));
  }

  // Pareamento de um terminal de PDV: valida o token (device tipo 'pdv', ativo, do
  // tenant) e devolve a identidade que o PC guarda localmente (id + nome + unidade).
  async parear(tenantId: string, token: string, ator?: AtorEquipamento) {
    const t = (token ?? '').trim();
    if (!t) throw new NotFoundException('Informe o token do terminal.');
    const [row] = await this.db
      .select()
      .from(equipamento)
      .where(
        and(
          eq(equipamento.token, t),
          eq(equipamento.tenantId, tenantId),
          // PDV de balcão OU ponto de salão (sub-PDV, mig 133).
          inArray(equipamento.tipo, ['pdv', 'salao']),
          eq(equipamento.ativo, true),
        ),
      );
    if (!row)
      throw new NotFoundException(
        'Terminal não encontrado ou inativo. Confira o token com o gestor.',
      );
    await this.registrarPing(row.id);
    await this.auditar(tenantId, ator, 'terminal_pareado', row, { nome: row.nome, tipo: row.tipo, por: 'token' });
    return { id: row.id, nome: row.nome, unidadeId: row.unidadeId, tipo: row.tipo, pdvMainId: row.pdvMainId ?? null };
  }

  // Resolve o terminal de PDV (ativo, do tenant) e devolve sua unidade — usado pelo
  // caixa/venda para amarrar a sessão ao terminal. null quando o id é inválido.
  async terminalUnidade(
    tenantId: string,
    terminalId?: string | null,
  ): Promise<string | null> {
    if (!terminalId) return null;
    const [row] = await this.db
      .select({ unidadeId: equipamento.unidadeId })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.id, terminalId),
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'pdv'),
          eq(equipamento.ativo, true),
        ),
      );
    return row?.unidadeId ?? null;
  }

  // REP-Software lógico: garante um equipamento padrão por (tenant, unidade)
  // para marcações web/gestor que não vêm de um terminal físico.
  async resolverPadrao(tenantId: string, unidadeId?: string) {
    const cond = and(
      eq(equipamento.tenantId, tenantId),
      eq(equipamento.tipo, 'terminal_ponto'),
      eq(equipamento.padrao, true),
      unidadeId
        ? eq(equipamento.unidadeId, unidadeId)
        : isNull(equipamento.unidadeId),
    );
    const [existe] = await this.db.select().from(equipamento).where(cond);
    if (existe) return existe;
    const [row] = await this.db
      .insert(equipamento)
      .values({
        tenantId,
        unidadeId: unidadeId ?? null,
        tipo: 'terminal_ponto',
        nome: 'REP-Software',
        token: this.novoToken(),
        padrao: true,
      })
      .returning();
    return row;
  }

  // KDS — impressão guiada por etapa (mig 129): liga/desliga, escolhe a etapa que
  // dispara e a impressora que recebe o ticket. Só vale para equipamento tipo 'kds'.
  async setImpressaoEtapa(
    tenantId: string,
    id: string,
    dto: { imprimeAoAvancar?: boolean; imprimeNoStatus?: string; impressoraDestinoId?: string | null },
    ator?: AtorEquipamento,
  ) {
    await this.garantirConfigLocalDoEquipamento(tenantId, id); // a loja DESTE KDS decide (EDGE-R1-76)
    const status = ['recebido', 'preparo', 'pronto', 'entregue'].includes(dto?.imprimeNoStatus ?? '')
      ? (dto.imprimeNoStatus as string)
      : 'pronto';
    // A impressora do ticket tem de ser uma impressora LIGADA desta empresa, da loja do KDS (ou da rede). Antes gravava
    // qualquer id: o ticket ia para uma impressora desligada ou de outra loja, sem aviso (auditoria do KDS, 11/11/2026).
    const impressoraId = dto?.impressoraDestinoId || null;
    if (impressoraId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(impressoraId)))
        throw new BadRequestException('Escolha uma impressora da lista.');
      const [kds] = await this.db
        .select({ unidadeId: equipamento.unidadeId })
        .from(equipamento)
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id), eq(equipamento.tipo, 'kds')));
      if (!kds) throw new NotFoundException('KDS não encontrado.');
      const [imp] = await this.db
        .select({ ativo: equipamento.ativo, nome: equipamento.nome, linguagemEtiqueta: equipamento.linguagemEtiqueta })
        .from(equipamento)
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, impressoraId), eq(equipamento.tipo, 'impressora')));
      if (!imp) throw new BadRequestException('Impressora não encontrada.');
      if (!imp.ativo) throw new BadRequestException('Esta impressora está desligada — escolha uma impressora ligada.');
      await garantirImpressoraDaLoja(this.db, tenantId, impressoraId, kds.unidadeId ?? null);
      this.exigirQueImprimaAFicha(imp);
      await this.exigirQueRecebaAProducao(tenantId, impressoraId, kds.unidadeId ?? null, imp.nome);
    }
    const [row] = await this.db
      .update(equipamento)
      .set({
        imprimeAoAvancar: !!dto?.imprimeAoAvancar,
        imprimeNoStatus: status,
        impressoraDestinoId: impressoraId,
      })
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.id, id),
          eq(equipamento.tipo, 'kds'),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException('KDS não encontrado.');
    await this.auditar(tenantId, ator, 'alterou_impressao_por_etapa', row, {
      nome: row.nome,
      imprimeAoAvancar: row.imprimeAoAvancar,
      imprimeNoStatus: row.imprimeNoStatus,
      impressoraDestino: await this.nomeDe(tenantId, row.impressoraDestinoId),
    });
    return this.publico(row);
  }

  /**
   * IMP-R6-07 (auditoria da Impressão, rodada 6, 01/12/2026): a impressora do ticket do KDS imprime a VIA DE PRODUÇÃO — texto em
   * ESC/POS. O cadastro aceitava a etiquetadora ZPL ou EPL: o despacho confirmava a etapa, gravava a ficha nela e o PC mandava
   * ESC/POS à Zebra/Argox (nada saía). Agora a MESMA matriz documento × linguagem da reimpressão (`documento-da-impressora.ts`):
   * a que não serve é recusada aqui, com o motivo e o que escolher.
   */
  private exigirQueImprimaAFicha(imp: { nome: string | null; linguagemEtiqueta: string | null }) {
    if (impressoraServeAoDocumento('producao', imp.linguagemEtiqueta)) return;
    throw new BadRequestException({
      statusCode: 400,
      code: 'IMPRESSORA_NAO_SERVE',
      message: motivoDaImpressoraQueNaoServe('producao', imp.nome, imp.linguagemEtiqueta),
    });
  }

  /**
   * A VIA DE PRODUÇÃO SÓ EM IMPRESSORA DE PRODUÇÃO (pedido do dono, 24/12/2026 — "impressora que imprime via de caixa nao recebe
   * via de produção"). A ficha do KDS é a via de produção: a impressora sem "Faz produção" (a do caixa, a do PDV) é recusada como
   * destino dela, com a MESMA régua da criação da ficha e da reimpressão (`impressoraRecebeProducao`) — as impressoras ligadas
   * com "Faz produção" da loja do KDS ou da rede. A loja sem nenhuma de produção escolhe qualquer uma, como antes.
   */
  private async exigirQueRecebaAProducao(tenantId: string, impressoraId: string, unidadeId: string | null, nome: string | null) {
    const deProducao: { id: string }[] = await this.db
      .select({ id: equipamento.id })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'impressora'),
          eq(equipamento.ativo, true),
          eq(equipamento.fazProducao, true),
          unidadeId ? or(eq(equipamento.unidadeId, unidadeId), isNull(equipamento.unidadeId)) : undefined,
        ),
      );
    const ids = new Set(deProducao.map((e) => e.id));
    if (impressoraRecebeProducao(ids.has(impressoraId), ids.size > 0)) return;
    throw new BadRequestException({ statusCode: 400, code: 'IMPRESSORA_NAO_SERVE', message: motivoDaImpressoraSemProducao(nome) });
  }

  // Fase E — próximo KDS da cadeia: quando o cartão fica PRONTO, passa para ele (Cozinha em estações, entrega 2). null =
  // termina aqui. As mesmas regras da gaveta "Configurar este KDS" (`common/fluxo-kds`): KDS ligado da mesma loja, sem
  // círculo, e o despacho não manda para outro KDS. Antes só se recusava o "aponta para si mesmo".
  async setProximoKds(tenantId: string, id: string, proximoKdsId: string | null, ator?: AtorEquipamento) {
    await this.garantirConfigLocalDoEquipamento(tenantId, id); // a loja DESTE KDS decide (EDGE-R1-76)
    if (proximoKdsId === id) throw new BadRequestException('Um KDS não pode apontar para si mesmo.');
    if (proximoKdsId) {
      const [kds] = await this.db
        .select({ id: equipamento.id, unidadeId: equipamento.unidadeId, escopo: equipamento.escopo })
        .from(equipamento)
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id), eq(equipamento.tipo, 'kds')));
      if (!kds) throw new NotFoundException('KDS não encontrado.');
      if (kds.escopo === 'despacho') throw new BadRequestException('O KDS de despacho é a última etapa: ele não manda o pedido para outro KDS.');
      await conferirProximoKds(this.db, tenantId, { id: kds.id, unidadeId: kds.unidadeId ?? null }, proximoKdsId);
    }
    // O KDS da rede numa empresa que voltou a ter UMA loja (auditoria do KDS, rodada 3, KDS-R2-02): o `vai:<loja>` de quando
    // havia várias passava por cima do cadastro — salvava aqui e a loja seguia o destino antigo. Sai junto, na mesma transação.
    const row = await this.db.transaction(async (tx: any) => {
      const [r] = await tx
        .update(equipamento)
        .set({ proximoKdsId: proximoKdsId || null })
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id), eq(equipamento.tipo, 'kds')))
        .returning();
      if (!r) throw new NotFoundException('KDS não encontrado.');
      if (!r.unidadeId && (await empresaDeUmaLoja(tx, tenantId)) && (await temVaiDoKdsDaRede(tx, tenantId, r.id)))
        await tirarVaiDoKdsDaRede(tx, tenantId, r.id);
      return r;
    });
    await this.auditar(tenantId, ator, 'alterou_proximo_kds', row, {
      nome: row.nome,
      proximoKds: await this.nomeDe(tenantId, row.proximoKdsId),
    });
    return this.publico(row);
  }

  // Papel múltiplo da impressora (mig 167): só liga/desliga cupom/produção.
  async setPapeisImpressora(
    tenantId: string,
    id: string,
    dto: { fazCupom?: boolean; fazProducao?: boolean },
    ator?: AtorEquipamento,
  ) {
    await this.garantirConfigLocalDoEquipamento(tenantId, id); // a loja DESTA impressora decide (EDGE-R1-76)
    const set: { fazCupom?: boolean; fazProducao?: boolean } = {};
    if (dto.fazCupom != null) set.fazCupom = !!dto.fazCupom;
    if (dto.fazProducao != null) set.fazProducao = !!dto.fazProducao;
    if (!Object.keys(set).length) throw new BadRequestException('Nada para alterar.');
    const [row] = await this.db
      .update(equipamento)
      .set(set)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.id, id),
          eq(equipamento.tipo, 'impressora'),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException('Impressora não encontrada.');
    await this.auditar(tenantId, ator, 'alterou_papeis_impressora', row, { nome: row.nome, ...set });
    return this.publico(row);
  }

  private publico(r: any) {
    return {
      id: r.id,
      tenantId: r.tenantId,
      unidadeId: r.unidadeId,
      tipo: r.tipo,
      nome: r.nome,
      mac: r.mac,
      escopo: r.escopo,
      papel: r.papel,
      fazCupom: !!r.fazCupom, // papel múltiplo (mig 167)
      fazProducao: !!r.fazProducao,
      fazEtiqueta: !!r.fazEtiqueta, // impressora de etiqueta de validade (mig 179)
      linguagemEtiqueta: r.linguagemEtiqueta ?? 'escpos', // escpos | zpl | epl (mig 180)
      conexao: r.conexao ?? 'rede',
      host: r.host,
      porta: r.porta,
      dispositivo: r.dispositivo ?? null,
      agenteMaquina: r.agenteMaquina ?? null, // máquina do agente dona da USB (mig 267)
      estacaoId: r.estacaoId ?? null, // estação de impressão que imprime esta impressora (mig 324)
      // Estação e tela de senhas: já trocaram o código pelo segredo? Separa "nunca pareou" de "pareou e está fora".
      // O celular do app de atendimento (mig 353) também: "esperando o celular" × "pareado"; e a ponte do chat (mig 366).
      ...(r.tipo === 'estacao_impressao' || r.tipo === 'tela_senhas' || r.tipo === 'atendimento' || r.tipo === 'ponte_chat' ? { pareado: !!r.segredoHash } : {}),
      // Estação (parear sem reinstalar, 22/10/2026): QUANDO pareou e QUAL PC (o nome do Windows que ela mandou ao parear).
      // "Novo PC com impressora" mostra as estações que já existem pelo PC e espera o pareamento NOVO (a data muda) — o
      // nome da máquina da batida (`estacao_status`) não volta da nuvem numa reinstalação do servidor; este volta.
      ...(r.tipo === 'estacao_impressao' ? { pareadoEm: r.pareadoEm ?? null, maquinaPareada: r.fingerprint ? String(r.fingerprint).slice(0, 120) : null } : {}),
      // Tela de senhas (mig 337): o tamanho das letras desta TV, com o padrão no que falta.
      ...(r.tipo === 'tela_senhas' ? { telaTamanhos: tamanhosDaTela(r.telaTamanhos) } : {}),
      codepage: r.codepage ?? null, // acentos: cp860 | cp850 | null (mig 269)
      setorId: r.setorId,
      largura: r.largura,
      setoresAtendidos: r.setoresAtendidos ?? [],
      vias: r.vias,
      viasCliente: r.viasCliente ?? null, // vias por tipo (mig 168)
      viasProducao: r.viasProducao ?? null,
      formaProducao: r.formaProducao ?? 'itens', // 'itens' | 'completo' (mig 335)
      padrao: r.padrao,
      impressoraPadraoId: r.impressoraPadraoId ?? null,
      // KDS — impressão guiada por etapa (mig 129).
      imprimeAoAvancar: !!r.imprimeAoAvancar,
      imprimeNoStatus: r.imprimeNoStatus ?? 'pronto',
      impressoraDestinoId: r.impressoraDestinoId ?? null,
      proximoKdsId: r.proximoKdsId ?? null, // KDS — próximo na cadeia (mig 159)
      pdvMainId: r.pdvMainId ?? null, // sub-PDV salão (mig 133)
      // Credencial de integração (mig 290): a tela mostra "Integração GoGeM". O token dele não é
      // de servidor de loja — apagar o equipamento, ou usar o token numa instalação, para a integração.
      integrador: r.integrador ?? null,
      integradorVistoEm: r.integradorVistoEm ?? null,
      ativo: r.ativo,
      ultimoPing: r.ultimoPing,
      // Último uso real do terminal (cada pedido com a credencial do PC; mig 142). A lista não o
      // mostrava e o PDV em uso aparecia "nunca conectou" — ERR-236.
      ultimoUsoEm: r.ultimoUsoEm ?? null,
      revogadoEm: r.revogadoEm ?? null, // "Reativar" vale por 30 dias depois da revogação
      createdAt: r.createdAt,
    };
  }

  // ===== Impressoras (cadastro manual: direcionamento + vias) =====
  async listarImpressoras(tenantId: string) {
    const rows = await this.db
      .select()
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.tipo, 'impressora')))
      .orderBy(desc(equipamento.createdAt));
    return rows.map((r) => this.publico(r));
  }

  // Cria ou edita uma impressora. papel: 'cupom' (caixa) | 'producao' (cozinha).
  //
  // Na EDIÇÃO, campo AUSENTE mantém o que está gravado (V16). Duas telas editam a mesma impressora
  // com campos diferentes: "Equipamentos" (acentos, papel, setores atendidos, padrão, o que
  // imprime) e "Impressoras e cupons" (direcionamento, conexão, vias). Antes cada salvar regravava
  // TODOS os campos — o de uma tela zerava, com os valores padrão, o que a outra tinha configurado.
  async salvarImpressora(tenantId: string, dto: any, ator?: AtorEquipamento) {
    // A loja DESTA impressora decide (EDGE-R1-76): a gravada na edição; a do pedido no cadastro (sem loja, a empresa inteira).
    if (dto?.id) await this.garantirConfigLocalDoEquipamento(tenantId, dto.id);
    else await this.garantirConfigLocal(tenantId, undefined, typeof dto?.unidadeId === 'string' && dto.unidadeId ? dto.unidadeId : null);
    let atual: any = null;
    if (dto.id) {
      [atual] = await this.db
        .select()
        .from(equipamento)
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, dto.id), eq(equipamento.tipo, 'impressora')));
      if (!atual) throw new NotFoundException('Impressora não encontrada');
    }
    const veio = (k: string) => dto[k] !== undefined;
    /** O valor do pedido quando o campo veio; senão o gravado (edição) ou o padrão (cadastro). */
    const ou = <T>(k: string, doPedido: () => T, padrao: T): T => (veio(k) ? doPedido() : atual ? (atual[k] as T) : padrao);

    const conexao: 'local' | 'rede' = ou('conexao', () => (dto.conexao === 'local' ? 'local' : 'rede'), 'rede');
    const local = conexao === 'local';
    // Papel múltiplo (mig 167/179): usa os flags; se não vierem, deriva do papel legado; sem nenhum
    // dos dois, fica como está. 'etiqueta' (mig 179) é exclusivo — não faz cupom nem produção.
    const temPapel = veio('papel');
    const isEtiq = dto.fazEtiqueta != null ? !!dto.fazEtiqueta : temPapel ? dto.papel === 'etiqueta' : !!atual?.fazEtiqueta;
    const fazEtiqueta = isEtiq;
    const fazCupom = isEtiq
      ? false
      : dto.fazCupom != null
        ? !!dto.fazCupom
        : temPapel || !atual
          ? dto.papel !== 'producao'
          : !!atual.fazCupom;
    const fazProducao = isEtiq
      ? false
      : dto.fazProducao != null
        ? !!dto.fazProducao
        : temPapel || !atual
          ? dto.papel === 'producao'
          : !!atual.fazProducao;
    const vals = {
      nome: ou('nome', () => String(dto.nome ?? '').trim(), '') || atual?.nome || 'Impressora',
      // `papel` só por compat/exibição; o roteamento lê os flags faz*.
      papel: fazEtiqueta ? 'etiqueta' : fazProducao && !fazCupom ? 'producao' : 'cupom',
      fazCupom,
      fazProducao,
      fazEtiqueta,
      // Modelo/linguagem da etiquetadora (mig 180). Só relevante quando fazEtiqueta.
      linguagemEtiqueta: ou('linguagemEtiqueta', () => (['zpl', 'epl', 'escpos'].includes(dto.linguagemEtiqueta) ? dto.linguagemEtiqueta : 'escpos'), 'escpos'),
      // Acentos (mig 269): página de código da impressora; vazio = sem acento (seguro).
      codepage: ou<string | null>('codepage', () => (['cp860', 'cp850'].includes(dto.codepage) ? dto.codepage : null), null),
      setorId: ou<string | null>('setorId', () => dto.setorId || null, null),
      conexao,
      // Rede → host:porta; Local → nome da impressora no Windows (limpa o outro par).
      host: local ? null : ou<string | null>('host', () => dto.host?.trim() || null, null),
      porta: local ? null : ou<number | null>('porta', () => (dto.porta != null ? Number(dto.porta) || null : null), null),
      dispositivo: local ? ou<string | null>('dispositivo', () => dto.dispositivo?.trim() || null, null) : null,
      largura: ou('largura', () => (Number(dto.largura) === 58 ? 58 : 80), 80),
      setoresAtendidos: ou<string[]>('setoresAtendidos', () => (Array.isArray(dto.setoresAtendidos) ? dto.setoresAtendidos : []), []),
      padrao: ou('padrao', () => !!dto.padrao, false),
      vias: ou('vias', () => Math.max(1, Number(dto.vias) || 1), 1),
      // Vias por tipo (mig 168): null = herda `vias`. Só grava se veio número > 0.
      viasCliente: ou<number | null>('viasCliente', () => (dto.viasCliente != null && Number(dto.viasCliente) > 0 ? Number(dto.viasCliente) : null), null),
      viasProducao: ou<number | null>('viasProducao', () => (dto.viasProducao != null && Number(dto.viasProducao) > 0 ? Number(dto.viasProducao) : null), null),
      // Forma da via de produção (mig 335): 'itens' (só os desta impressora) ou 'completo' (o pedido inteiro, os desta em
      // destaque). Ausente mantém (V16); valor desconhecido é recusado — nunca vira o padrão em silêncio.
      formaProducao: ou<string>('formaProducao', () => formaDaVia(dto.formaProducao), 'itens'),
      ativo: ou('ativo', () => (dto.ativo != null ? !!dto.ativo : true), true),
      // "Ligada em" (mig 324): a estação de impressão que imprime esta impressora; null = o
      // servidor da loja. Ausente na edição mantém o gravado (V16).
      estacaoId: ou<string | null>('estacaoId', () => (dto.estacaoId ? String(dto.estacaoId) : null), null),
    };
    if (veio('estacaoId') && vals.estacaoId) {
      await this.conferirEstacao(tenantId, vals.estacaoId, dto.id ? atual?.unidadeId : dto.unidadeId ?? null);
    }
    if (dto.id) {
      const [row] = await this.db
        .update(equipamento)
        .set({
          ...vals,
          // Trocou o nome no Windows (ou virou rede) → a máquina aprendida não vale mais (mig 267).
          agenteMaquina: sql`case when ${equipamento.dispositivo} is distinct from ${vals.dispositivo}
                                  then null else ${equipamento.agenteMaquina} end`,
        })
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, dto.id), eq(equipamento.tipo, 'impressora')))
        .returning();
      if (!row) throw new NotFoundException('Impressora não encontrada');
      await this.auditar(tenantId, ator, 'editou_impressora', row, this.resumoImpressora(row));
      return this.publico(row);
    }
    const [row] = await this.db
      .insert(equipamento)
      .values({ tenantId, unidadeId: dto.unidadeId ?? null, tipo: 'impressora', token: this.novoToken(), escopo: 'producao', ...vals })
      .returning();
    await this.auditar(tenantId, ator, 'cadastrou_impressora', row, this.resumoImpressora(row));
    return this.publico(row);
  }

  // A estação escolhida em "Ligada em" tem de existir nesta empresa, estar ativa e ser da mesma
  // loja da impressora (ou de nenhuma): a impressão sairia num PC que a fila dessa loja não alcança.
  private async conferirEstacao(tenantId: string, estacaoId: string, unidadeDaImpressora: string | null) {
    if (!/^[0-9a-f-]{36}$/i.test(estacaoId)) throw new BadRequestException('Estação de impressão inválida.');
    const [est] = await this.db
      .select({ id: equipamento.id, unidadeId: equipamento.unidadeId, ativo: equipamento.ativo, revogadoEm: equipamento.revogadoEm })
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, estacaoId), eq(equipamento.tipo, 'estacao_impressao')));
    if (!est) throw new BadRequestException('Estação de impressão não encontrada.');
    if (!est.ativo || est.revogadoEm) throw new BadRequestException('Esta estação de impressão foi desativada ou revogada.');
    if (est.unidadeId && unidadeDaImpressora && est.unidadeId !== unidadeDaImpressora) {
      throw new BadRequestException('A estação de impressão é de outra loja.');
    }
  }

  /** O que a auditoria guarda de uma impressora: como ela ficou depois da mudança. */
  private resumoImpressora(r: any) {
    return {
      nome: r.nome,
      papel: r.papel,
      conexao: r.conexao ?? 'rede',
      destino: this.destinoImpressora(r),
      estacaoId: r.estacaoId ?? null,
      largura: r.largura,
      vias: r.vias,
      padrao: !!r.padrao,
      ativo: !!r.ativo,
      formaProducao: r.formaProducao ?? 'itens',
    };
  }

  async removerImpressora(tenantId: string, id: string, ator?: AtorEquipamento) {
    await this.garantirConfigLocalDoEquipamento(tenantId, id); // a loja DESTA impressora decide (EDGE-R1-76)
    const [row] = await this.db
      .delete(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, id), eq(equipamento.tipo, 'impressora')))
      .returning();
    if (!row) throw new NotFoundException('Impressora não encontrada');
    await this.auditar(tenantId, ator, 'excluiu_impressora', row, this.resumoImpressora(row));
    return { ok: true };
  }
}

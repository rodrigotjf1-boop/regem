import { ehServidorLocal } from '../../common/modo';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Bonjour } from 'bonjour-service';
import { hostname } from 'os';
import { AnuncioMdns } from './anuncio-mdns';
import { sql } from 'drizzle-orm';
import { comandosDoServidor } from '../../common/edge-comando';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createHash, randomUUID } from 'crypto';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { foraDaEmpresa } from '../../db/pool-com-empresa';
import { MIN_CLIENT_VERSION, MIN_SERVER_VERSION } from './versao';
import { TelemetriaBridge } from '../../common/telemetria-bridge';
import { fetchExterno } from '../../common/fetch-externo';
import { exigirBooleano } from '../../common/exigir';
import { ehRelogioSemFuso, fusoValido, instanteDoRelogio } from '../../common/relogio-no-fuso';
import { FUSO_OPERACAO } from '../../common/data';
import { checarBanco } from '../../common/saude-banco';
import { rotinasDesligadas } from '../../common/rotinas';
import {
  ReleaseLinha,
  aceitaPacote,
  compararVersao,
  escolherRelease,
  releaseComAssinaturaVencida,
  versaoRecolhida,
} from './release-selecao';
import { situacaoDaNuvem } from './conexao-nuvem';
import {
  COMANDO_DAS_TAREFAS,
  ProgressoAtualizacao,
  carimboNoFuturo,
  progressoEmCurso,
  progressoParaTela,
  tarefasEmExecucao,
} from './progresso-atualizacao';
import { CHAVE_DA_RESERVA, ReservaAtualizacao, novaReserva, reservaDe, reservaVale } from './reserva-atualizacao';
import { RespostaDaNuvem, Transporte, chamarANuvem, transportePadrao } from './chamada-a-nuvem';
import { JanelaDaTelemetria, enviarTelemetria } from './envio-da-telemetria';
import { ArquivoDeLog, LIMITE_DO_DIAGNOSTICO, montarDiagnostico } from './diagnostico-logs';
import { trocarCnpjComLetrasNoTexto } from '../../common/cnpj';
import { paginaParaLog } from '../../common/url-para-log';

const pExecFile = promisify(execFile);

/** O prazo TOTAL da verificação manual de atualização (todas as tentativas — V106; EDGE-R1-70). */
const PRAZO_DA_VERIFICACAO_MS = 20_000;
/** O prazo TOTAL do envio do diagnóstico ao suporte (EDGE-R1-67). */
const PRAZO_DO_ENVIO_DE_LOGS_MS = 30_000;
/** Quanto do fim de cada log é lido do disco (o diagnóstico inteiro cabe em 8.000 caracteres; 32 KB cobrem até 4 bytes por letra). */
const BYTES_LIDOS_DO_FIM = 32 * 1024;

/** As chaves do `sync_state` que dizem como está a restauração (gravadas pelo sync-daemon). */
const CHAVES_DA_RESTAURACAO = ['restaurar_solicitado', 'restaurando', 'restaurado_em', 'restore_progresso', 'restore_erro'];

/** EDGE-R2-27: a revisão (ms) da oferta guardada — gravada JUNTO com ela, pela API e pelo daemon (a mesma chave nos dois). */
export const CHAVE_DA_REVISAO_DA_OFERTA = 'update_oferta_revisao';

/**
 * EDGE-R2-27: a revisão da oferta = o `ts` que a nuvem põe na resposta da verificação (`EdgeService.atualizacao`, desde a Fase E-D)
 * — desde o reteste da R3 (PDF 6062b7b7), o instante do BANCO da distribuição na leitura da publicação (não o da resposta). Sem `ts`
 * legível, o instante em que esta verificação começou (`inicioMs`). A mesma regra no daemon (`sync-daemon.mjs › revisaoDaOferta`).
 */
export function revisaoDaOferta(info: any, inicioMs: number): number {
  const ms = typeof info?.ts === 'string' ? Date.parse(info.ts) : NaN;
  return Number.isFinite(ms) && ms > 0 ? Math.trunc(ms) : Math.trunc(inicioMs);
}

/**
 * EDGE-R2-27 (reteste, PDF 6062b7b7): as linhas da leitura da `edge_release` e o instante do BANCO em que ela foi feita (`lido_em`,
 * a mesma instrução — a linha sem `versao` é a da tabela vazia). Sem o instante (banco de mentira dos testes antigos), o instante
 * de ANTES de pedir (`reservaMs`): a leitura nunca é anterior a ele, então a revisão nunca sai mais nova do que o lido.
 */
function linhasDaLeitura(r: any, reservaMs: number): { rels: ReleaseLinha[]; lidoEmMs: number } {
  const linhas = ((r?.rows ?? r) ?? []) as any[];
  const lido = linhas.length && linhas[0]?.lido_em != null ? new Date(linhas[0].lido_em).getTime() : NaN;
  const rels = linhas
    .filter((l) => l?.versao != null)
    .map(({ lido_em: _lidoEm, ...rel }) => rel as ReleaseLinha);
  return { rels, lidoEmMs: Number.isFinite(lido) ? lido : reservaMs };
}

/** O fim de um arquivo (até `bytes`), sem ler o arquivo inteiro para a memória. */
function lerFimDoArquivo(caminho: string, bytes: number): { texto: string; maiorQueOLido: boolean; modificadoEm: number } {
  const fd = openSync(caminho, 'r');
  try {
    const st = fstatSync(fd);
    const tamanho = Number(st.size);
    const quanto = Math.min(tamanho, bytes);
    const buf = Buffer.alloc(quanto);
    let lidos = 0;
    while (lidos < quanto) {
      const n = readSync(fd, buf, lidos, quanto - lidos, tamanho - quanto + lidos);
      if (n <= 0) break;
      lidos += n;
    }
    // Começou no meio de uma letra de vários bytes: o pedaço inválido do começo sai.
    const texto = buf.subarray(0, lidos).toString('utf8').replace(/^�+/, '');
    return { texto, maiorQueOLido: tamanho > quanto, modificadoEm: st.mtimeMs };
  } finally {
    closeSync(fd);
  }
}

// LGPD: redige dados pessoais (e-mail/CPF/CNPJ/telefone) de textos de telemetria.
function redigirPII(s: string | null): string | null {
  if (!s) return s;
  // O CNPJ com letras (alfanumérico) primeiro — as expressões de dígitos abaixo não o enxergam inteiro.
  return trocarCnpjComLetrasNoTexto(s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>'), () => '<cnpj>')
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '<cnpj>')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '<cpf>')
    .replace(/\b(?:\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}-?\d{4}\b/g, '<tel>');
}

/* eslint-disable @typescript-eslint/no-explicit-any */
// Descoberta do servidor local na LAN. SÓ roda no edge (EDGE_MODE=true) — a
// nuvem não anuncia mDNS. Publica `_regem._tcp` + hostname `regem.local` para
// os clientes (KDS/PDV/Ponto) acharem o servidor sem configurar IP.
@Injectable()
export class EdgeService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Edge');
  private bonjour?: InstanceType<typeof Bonjour>;
  private anuncioMdns?: AnuncioMdns;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // EDGE-R2-27 (reteste da auditoria do Edge R3, PDF 6062b7b7): `lidoEmMs` = o instante do BANCO na leitura que trouxe `rels` — a
  // revisão da oferta que a loja compara. Viaja com o cache: a resposta montada dele não "rejuvenesce".
  private static cacheReleases: { em: number; rels: ReleaseLinha[]; lidoEmMs: number } | null = null;

  static get ehEdge(): boolean {
    return ehServidorLocal();
  }

  // ===== Atualização do servidor local (só no edge) =====
  // A VERIFICAÇÃO automática é feita pelo sync-daemon nas janelas de abertura da
  // loja e grava o estado em `sync_state`. Aqui o app (gestor) lê esse estado,
  // pode forçar uma verificação ao vivo e DISPARAR a instalação — que roda pela
  // tarefa SYSTEM `RegemEdgeUpdate` (atualizar.ps1, com backup + rollback).
  private garanteEdge() {
    if (!EdgeService.ehEdge)
      throw new ForbiddenException('Disponível apenas no servidor local (edge).');
  }

  private async getState(chave: string): Promise<string | null> {
    try {
      const r: any = await this.db.execute(
        sql`select valor from sync_state where chave = ${chave} limit 1`,
      );
      return (r.rows ?? r)[0]?.valor ?? null;
    } catch {
      return null;
    }
  }
  private async setState(chave: string, valor: string) {
    await this.db.execute(
      sql`insert into sync_state (chave, valor) values (${chave}, ${valor})
          on conflict (chave) do update set valor = ${valor}`,
    );
  }

  /**
   * F1.4 — o servidor da loja sem falar com a nuvem: pela anotação que o sync-daemon faz a cada batida
   * (`sync_state.nuvem_contato`) e pela MESMA regra do ícone da bandeja (`situacaoDaNuvem`, V74). Na nuvem, null (a faixa
   * é só do servidor da loja). Nunca lança: sem a tabela, "não sei".
   */
  async conexaoComANuvem(): Promise<{ semConexaoDesde: string | null } | null> {
    if (!EdgeService.ehEdge) return null;
    return { semConexaoDesde: situacaoDaNuvem(await this.getState('nuvem_contato')).semConexaoDesde };
  }

  // Progresso da instalação em curso: o atualizar.ps1 grava logs/update-status.json
  // a cada estágio (a tela mostra a barra e reconecta no reinício dos serviços).
  private lerProgresso(): ProgressoAtualizacao | null {
    try {
      const f = join(process.cwd(), 'logs', 'update-status.json');
      if (!existsSync(f)) return null;
      // O PowerShell 5.1 grava UTF-8 COM BOM: sem tirar, o JSON.parse falhava e a barra de
      // progresso nunca aparecia (ERR-055).
      const j = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
      const estagio = String(j.estagio ?? '');
      // `fase` deriva do estágio (compat com pacotes antigos que não a gravam):
      // baixando → download; ok/erro → terminal; o resto → instalação.
      const fase =
        j.fase ??
        (estagio === 'baixando'
          ? 'baixando'
          : estagio === 'ok' || estagio === 'erro'
            ? estagio
            : 'instalando');
      return {
        fase: String(fase),
        estagio,
        pct: Number(j.pct ?? 0),
        versao: j.versao ?? null,
        baixadoMb: j.baixadoMb != null ? Number(j.baixadoMb) : null,
        totalMb: j.totalMb != null ? Number(j.totalMb) : null,
        erro: j.erro ?? null,
        acaoFinal: j.acaoFinal ?? null,
        ts: j.ts ?? null,
        // A tentativa que gravou este progresso (EDGE-R2-10, rodada 3): o id do pedido, lido pelo script no começo.
        tentativa: typeof j.tentativa === 'string' && j.tentativa ? j.tentativa : null,
      };
    } catch {
      return null;
    }
  }

  // EDGE-R5-07 (auditoria do edge, rodada 5): o relógio da loja voltou (um dia) depois de o script gravar "baixando" e parar: o
  // carimbo ficou no FUTURO e a régua dos 20 min o tratava como recente — "baixando" e a reversão recusada por um dia. Com o
  // carimbo no futuro, quem decide é o SINAL DE VIDA: a tarefa do atualizador (RegemEdgeUpdate/RegemEdgeRollback) está rodando?
  // Consultado só nesse caso, no começo de cada pedido que decide (status, instalar, reverter, mudar a agenda), e guardado por
  // 10 s pelo relógio MONOTÔNICO (a tela consulta o status a cada 2,5 s). Sem resposta = null = em curso (nunca disputar com uma
  // execução de verdade); a tela recebe `relogioAdiantado` e `tarefaAtiva` para mostrar o que se sabe.
  private sinalDeVida: { chave: string; ativa: boolean | null; em: number } | null = null;

  private chaveDoProgresso(p: ProgressoAtualizacao): string {
    return `${p.ts}|${p.fase}|${p.estagio}|${p.tentativa ?? ''}`;
  }

  /** O progresso como as decisões o usam: com o sinal de vida anotado quando o carimbo está no futuro. */
  private progressoAgora(): ProgressoAtualizacao | null {
    const p = this.lerProgresso();
    if (!p || !carimboNoFuturo(p)) return p;
    const s = this.sinalDeVida;
    return { ...p, relogioAdiantado: true, tarefaAtiva: s && s.chave === this.chaveDoProgresso(p) ? s.ativa : null };
  }

  /** Consulta o Agendador do Windows (só com o carimbo no futuro) antes das decisões deste pedido. Nunca lança. */
  private async conferirSinalDeVida(): Promise<void> {
    const p = this.lerProgresso();
    if (!p || !carimboNoFuturo(p)) return;
    const chave = this.chaveDoProgresso(p);
    if (this.sinalDeVida?.chave === chave && performance.now() - this.sinalDeVida.em < 10_000) return;
    let ativa: boolean | null = null;
    try {
      const r: any = await pExecFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', COMANDO_DAS_TAREFAS], {
        timeout: 20_000,
        windowsHide: true,
      });
      ativa = tarefasEmExecucao(typeof r === 'string' ? r : r?.stdout);
    } catch (e: any) {
      this.logger.warn(`sinal de vida do atualizador: ${e?.message ?? e} — sem a resposta, trato a execução como em curso`);
    }
    this.sinalDeVida = { chave, ativa, em: performance.now() };
  }

  // EDGE-R2-10 (auditoria do edge, rodada 3): o pedido de instalar/reverter ganha um ID de TENTATIVA, gravado em
  // logs/update-pedido.json logo antes de disparar a tarefa; o atualizar.ps1/reverter.ps1 o lê no começo (e apaga) e o põe
  // em cada progresso — a tela aceita só o progresso DESTA tentativa (a hora do pedido com 2 s de folga ainda deixava passar o
  // resultado da anterior gravado 1,5 s antes). false = não conseguiu anotar: a tela usa a regra sem o id.
  // EDGE-R6-02 (auditoria do edge, rodada 6): o pedido de instalar leva a VERSÃO autorizada (`versao`) — o atualizar.ps1 só
  // instala essa (o canal promovido no meio não troca a versão depois do disparo).
  private gravarPedidoDaTentativa(tentativa: string, pedidoEm: string, tipo: 'instalar' | 'reverter', versao?: string): boolean {
    try {
      const pasta = join(process.cwd(), 'logs');
      mkdirSync(pasta, { recursive: true });
      writeFileSync(join(pasta, 'update-pedido.json'), JSON.stringify({ tentativa, em: pedidoEm, tipo, ...(versao ? { versao } : {}) }));
      return true;
    } catch (e: any) {
      this.logger.warn(`não anotei o pedido da ${tipo === 'instalar' ? 'instalação' : 'reversão'}: ${e?.message ?? e}`);
      return false;
    }
  }

  // EDGE-R4-03 (auditoria do edge, rodada 4): RESERVA a vez antes de pedir a tarefa ao Agendador do Windows — gravação
  // condicional no `sync_state` (a mesma linha que o sync-daemon usa no agendamento e no comando remoto de reversão). Lê a
  // reserva atual; se ela ainda vale (`reservaVale`), devolve-a sem gravar; senão grava a nova SÓ se a linha ainda for a lida
  // (outro pedido no meio = lê de novo). Sem conseguir ler/gravar, lança: sem a reserva, nada é disparado.
  private async reservarVez(
    tipo: ReservaAtualizacao['tipo'],
    origem: ReservaAtualizacao['origem'],
  ): Promise<{ ok: true; reserva: ReservaAtualizacao } | { ok: false; reserva: ReservaAtualizacao | null }> {
    const nova = novaReserva(randomUUID(), tipo, origem);
    const texto = JSON.stringify(nova);
    let atual: ReservaAtualizacao | null = null;
    for (let volta = 0; volta < 3; volta++) {
      const r: any = await this.db.execute(sql`select valor from sync_state where chave = ${CHAVE_DA_RESERVA}`);
      const linha = (r.rows ?? r)[0];
      const visto: string | null = linha ? (linha.valor ?? null) : null;
      atual = reservaDe(visto);
      if (reservaVale(atual, this.progressoAgora())) return { ok: false, reserva: atual };
      const g: any = await this.db.execute(sql`
        insert into sync_state (chave, valor) values (${CHAVE_DA_RESERVA}, ${texto})
        on conflict (chave) do update set valor = excluded.valor
          where sync_state.valor is not distinct from ${visto}::text
        returning valor`);
      if ((g.rows ?? g).length) return { ok: true, reserva: nova };
    }
    // A linha mudou nas três leituras: alguém está reservando agora mesmo.
    return { ok: false, reserva: atual };
  }

  // Devolve a vez (o disparo falhou ou foi recusado): só se a reserva ainda for a desta tentativa. Nunca lança.
  private async liberarVez(tentativa: string): Promise<void> {
    try {
      await this.db.execute(sql`
        update sync_state set valor = ''
         where chave = ${CHAVE_DA_RESERVA}
           and (case when left(valor, 1) = '{' then valor::jsonb ->> 'tentativa' end) = ${tentativa}`);
    } catch (e: any) {
      this.logger.warn(`não devolvi a vez da tentativa ${tentativa.slice(0, 8)}: ${e?.message ?? e} — ela vence sozinha em 15 min`);
    }
  }

  // EDGE-R5-04 (auditoria do edge, rodada 5): a agenda muda SÓ sob a trava da linha da vez (`sync_state.update_reserva`, `for
  // update`), numa transação — a MESMA trava que o sync-daemon segura para adquirir a tentativa agendada e para limpar a agenda
  // (`reserva-atualizacao.mjs › travaDaAgenda`). Antes, o gestor cancelava/remarcava enquanto o daemon consultava o movimento ou
  // disparava: a API confirmava e a instalação partia no horário antigo — e a confirmação da partida apagava o horário novo.
  // Agora: a tentativa agendada já adquirida (a vez dela ainda vale) → 409, nada muda (a tela acompanha essa tentativa); senão a
  // agenda inteira é gravada de uma vez, com uma REVISÃO nova — o daemon só parte/limpa se a revisão ainda for a que ele leu.
  private async mudarAgenda(valores: Record<string, string>): Promise<void> {
    await this.conferirSinalDeVida();
    const progresso = this.progressoAgora();
    await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`insert into sync_state (chave, valor) values (${CHAVE_DA_RESERVA}, '') on conflict (chave) do nothing`);
      const r: any = await tx.execute(sql`select valor from sync_state where chave = ${CHAVE_DA_RESERVA} for update`);
      const reserva = reservaDe((r.rows ?? r)[0]?.valor ?? null);
      if (reserva?.origem === 'agendada' && reservaVale(reserva, progresso))
        throw new ConflictException({
          message: 'A instalação agendada já está começando: não dá mais para mudar nem cancelar este horário. Acompanhe o progresso.',
          details: { emCurso: true, tentativa: reserva.tentativa, pedidoEm: reserva.em, tipo: reserva.tipo },
        });
      const tudo = { ...valores, update_agendado_revisao: randomUUID() };
      for (const [chave, valor] of Object.entries(tudo))
        await tx.execute(sql`insert into sync_state (chave, valor) values (${chave}, ${valor})
                             on conflict (chave) do update set valor = excluded.valor`);
    });
  }

  // O agendamento inteiro sai (o horário, a versão, a confirmação e o registro do disparo), sob a trava da agenda.
  private async limparAgendamento(): Promise<void> {
    await this.mudarAgenda({
      update_agendado_para: '',
      update_agendado_versao: '',
      update_agendado_confirmada: '',
      update_agendado_tentativa: '',
      update_agendado_falha: '',
    });
  }

  // A vez para disparar, ou 409 com a tentativa que já a tem (a tela passa a acompanhar ESSA tentativa).
  private async pegarVez(tipo: ReservaAtualizacao['tipo']): Promise<ReservaAtualizacao> {
    let r: Awaited<ReturnType<EdgeService['reservarVez']>>;
    try {
      r = await this.reservarVez(tipo, 'tela');
    } catch (e: any) {
      throw new InternalServerErrorException(
        `Não consegui reservar a ${tipo === 'instalar' ? 'instalação' : 'reversão'} no banco do servidor: ${e?.message ?? e}`,
      );
    }
    if (r.ok) return r.reserva;
    const outra = r.reserva;
    const oQue =
      outra?.origem === 'agendada'
        ? 'A instalação agendada'
        : outra?.tipo === 'reverter'
          ? 'Uma reversão'
          : 'Uma atualização';
    throw new ConflictException({
      message: `${oQue} acabou de ser pedida e está começando. Acompanhe o progresso.`,
      details: { emCurso: true, tentativa: outra?.tentativa ?? null, pedidoEm: outra?.em ?? null, tipo: outra?.tipo ?? null },
    });
  }

  // EDGE-R3-07 (auditoria do edge, rodada 3): o fuso CADASTRADO da loja deste servidor (`unidade.timezone`) — o agendamento é
  // lido e mostrado nele, não no do navegador. Sem a loja definida: a única loja da empresa; mais de uma, ou fuso inválido: o
  // fuso da operação. Nunca lança.
  async fusoDaLoja(): Promise<string> {
    const loja = (process.env.EDGE_UNIDADE_ID || '').trim() || null;
    try {
      const r: any = loja
        ? await this.db.execute(sql`select timezone from unidade where id = ${loja}::uuid`)
        : await this.db.execute(sql`select timezone from unidade where deleted_at is null`);
      const linhas = (r.rows ?? r) as any[];
      const fuso = linhas.length === 1 ? String(linhas[0]?.timezone ?? '').trim() : '';
      return fusoValido(fuso) ? fuso : FUSO_OPERACAO;
    } catch (e: any) {
      this.logger.warn(`fusoDaLoja: ${e?.message ?? e}`);
      return FUSO_OPERACAO;
    }
  }

  /** As chaves do `sync_state` que formam o status da atualização — lidas JUNTAS, numa consulta (EDGE-R1-105 e 126). */
  private static readonly CHAVES_DO_STATUS = [
    'update_disponivel',
    'update_notas',
    'update_atual_recolhida',
    'update_verificado_em',
    'update_agendado_para',
    'update_agendado_versao',
  ];

  // EDGE-R1-105 (auditoria do Edge, PDF 345cb252): o status lia chave a chave pelo `getState`, que engole a falha e devolve null —
  // com o `sync_state` recusando a leitura, a tela recebia "sem versão nova, sem agendamento, versão não recolhida" e escondia o
  // agendamento das 08:00 e o aviso de recolhimento (a restauração, na mesma falha, já respondia 503). Agora as chaves vêm JUNTAS
  // (uma consulta = o mesmo instante, e a oferta lida como um conjunto — EDGE-R1-126) e a falha SOBE: 503, como a restauração
  // (V37/V153); a tela conserva a última leitura com o aviso.
  private async estadoDaAtualizacao(): Promise<Map<string, string>> {
    try {
      return await this.lerEstados(EdgeService.CHAVES_DO_STATUS);
    } catch (e: any) {
      this.logger.error(`atualização: não li o estado no banco do servidor (${e?.message ?? e}) — sem a leitura, nada é dado como "sem agendamento"`);
      const semTabela = (e?.code ?? e?.cause?.code) === '42P01';
      throw new ServiceUnavailableException(
        semTabela
          ? 'O sincronizador do servidor da loja ainda não preparou o banco: confira se o serviço do sync está rodando e tente de novo.'
          : 'Não consegui ler o estado da atualização no banco do servidor da loja. Tente de novo em instantes.',
      );
    }
  }

  // Estado conhecido (última verificação do daemon) + progresso da instalação + o que a tela
  // precisa para decidir (agendada? versão revertida/recolhida? loja em operação?).
  async statusAtualizacao() {
    this.garanteEdge();
    await this.conferirSinalDeVida(); // EDGE-R5-07
    const e = await this.estadoDaAtualizacao(); // EDGE-R1-105: a falha da leitura é 503, nunca "nada agendado"
    const atual = process.env.APP_VERSION ?? '1';
    const guardada = e.get('update_disponivel') || '';
    // EDGE-R1-128: a oferta guardada antes da instalação (a versão que agora já roda, ou uma mais velha) não é mais oferta — a
    // mesma régua da nuvem (`atualizacao`: só a mais nova que a instalada, V74). Sem isso, terminada a instalação, a tela voltava a
    // recomendar "Instalar agora" a versão instalada até a próxima verificação.
    const disp = guardada && compararVersao(guardada, atual) > 0 ? guardada : '';
    const revertida = this.versaoRevertida();
    return {
      atual,
      disponivel: !!disp,
      ultima: disp || null,
      notas: e.get('update_notas') || null,
      agendadaPara: e.get('update_agendado_para') || null,
      // A versão que o gestor agendou (EDGE-R4-07): outra versão não é instalada pelo horário antigo. null = agendamento antigo.
      agendadaVersao: e.get('update_agendado_versao') || null,
      // O fuso da loja (EDGE-R3-07): a tela escolhe e mostra o horário do agendamento nele.
      fuso: await this.fusoDaLoja(),
      // O gestor reverteu ESTA versão antes — instalar de novo exige confirmação.
      revertida: !!disp && revertida === disp,
      // A distribuição RECOLHEU a versão que este servidor roda (a tela avisa).
      versaoAtualRecolhida: e.get('update_atual_recolhida') === '1',
      // EDGE-R1-126: quando a oferta acima foi obtida (gravada JUNTO com ela pela verificação da tela); null = gravada sem a data.
      verificadoEm: e.get('update_verificado_em') || null,
      emOperacao: await this.operacaoEmAndamento(),
      // Parado há mais de 20 min sem terminar → `interrompida` (a tela libera os botões — ERR-322).
      progresso: progressoParaTela(this.progressoAgora()),
    };
  }

  // A loja está operando? (caixa aberto nas últimas 16 h ou pedido em produção nas últimas
  // 3 h, desta loja ou "da rede"). Instalar reinicia os serviços por 1–2 min — como as travas
  // de atualização do balena (updates.lock), a instalação espera a operação terminar; o gestor
  // pode forçar ou agendar. Caixa esquecido aberto há dias NÃO trava para sempre (janela de 16 h).
  // EDGE-R5-02 (auditoria do edge, rodada 5): TRÊS situações. A falha da consulta devolvia 0 e 0 — "loja livre" — e o "Instalar
  // agora" sem confirmação disparava com o caixa aberto. Agora a falha é `indeterminada` (contagens null): não medido ≠ livre
  // (V37/V153).
  async operacaoEmAndamento(): Promise<{
    caixasAbertos: number | null;
    pedidosEmProducao: number | null;
    situacao: 'ocupada' | 'livre' | 'indeterminada';
  }> {
    const loja = process.env.EDGE_UNIDADE_ID || null;
    try {
      const r: any = await this.db.execute(sql`
        select
          (select count(*)::int from caixa_sessao
            where status = 'aberta' and aberta_em > now() - interval '16 hours'
              and (${loja}::uuid is null or unidade_id = ${loja}::uuid or unidade_id is null)) as caixas,
          (select count(*)::int from producao_pedido
            where status in ('recebido', 'preparo') and created_at > now() - interval '3 hours'
              and (${loja}::uuid is null or unidade_id = ${loja}::uuid or unidade_id is null)) as pedidos`);
      const row = (r.rows ?? r)[0];
      const caixas = Number(row?.caixas);
      const pedidos = Number(row?.pedidos);
      // Sem a linha ou com contagem ilegível: não medido (nunca 0).
      if (!row || !Number.isFinite(caixas) || !Number.isFinite(pedidos))
        return { caixasAbertos: null, pedidosEmProducao: null, situacao: 'indeterminada' };
      return { caixasAbertos: caixas, pedidosEmProducao: pedidos, situacao: caixas || pedidos ? 'ocupada' : 'livre' };
    } catch (e: any) {
      this.logger.warn(`operacaoEmAndamento: ${e?.message ?? e} — sem a medida, a loja NÃO é tratada como parada`);
      return { caixasAbertos: null, pedidosEmProducao: null, situacao: 'indeterminada' };
    }
  }

  // Versão que o gestor REVERTEU por último (o reverter.ps1 grava logs/update-revertida.txt;
  // o atualizar.ps1 apaga ao instalar outra com sucesso).
  private versaoRevertida(): string | null {
    try {
      const f = join(process.cwd(), 'logs', 'update-revertida.txt');
      return existsSync(f) ? readFileSync(f, 'utf8').replace(/^\uFEFF/, '').trim() || null : null;
    } catch {
      return null;
    }
  }

  // Uma instalação/reversão está rodando AGORA? (status gravado pelo atualizar.ps1 nos
  // últimos 20 min e ainda não terminou). Evita o clique duplo matar a execução em curso.
  private atualizacaoEmCurso(): boolean {
    return progressoEmCurso(this.progressoAgora());
  }

  // Disponibilidade do instalador (.exe). Roda na NUVEM: faz um HEAD no
  // EDGE_INSTALLER_URL server-side (evita CORS no navegador). A tela sempre mostra
  // o botão; ao clicar, decide baixar ou avisar "sem arquivo, contate a distribuição".
  async instalador(): Promise<{ disponivel: boolean; url: string | null }> {
    const url = (process.env.EDGE_INSTALLER_URL ?? '').trim();
    if (!url) return { disponivel: false, url: null };
    try {
      const res = await fetch(url, { method: 'HEAD' });
      return { disponivel: res.ok, url };
    } catch {
      return { disponivel: false, url };
    }
  }

  // Telemetria de FALHA de atualização, postada pelo edge (atualizar.ps1) para a
  // NUVEM. Não é do edge (sem garanteEdge). Registra o erro + fim do log e, se
  // DIST_ALERT_WEBHOOK estiver configurado, encaminha p/ a distribuição (n8n/etc.).
  async telemetriaErro(dto: any): Promise<{ ok: true }> {
    // Falha de instalação/atualização do edge (postada por instalar-tudo.ps1 /
    // atualizar.ps1). PERSISTE no store da telemetria (aparece no console da
    // distribuição) e dispara o alerta — reusa registrarTelemetria, que também redige
    // PII. tenantId só entra se for um UUID válido; senão NULL (erro global da nuvem).
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const tenantId =
      typeof dto?.tenantId === 'string' && uuidRe.test(dto.tenantId) ? dto.tenantId : null;
    await this.registrarTelemetria(tenantId, {
      origem: 'update',
      nivel: dto?.tipo === 'install_falha' ? 'fatal' : 'error',
      tipo: dto?.tipo ?? 'erro',
      mensagem: dto?.erro ?? 'erro',
      stack: dto?.logTail ?? null,
      versao: dto?.versaoNova ?? dto?.versaoAtual ?? null,
      contexto: { fingerprint: dto?.fingerprint ?? null, modo: dto?.modo ?? null },
    }).catch((e: any) =>
      this.logger.warn(`telemetriaErro: falha ao persistir: ${e?.message ?? e}`),
    );
    return { ok: true };
  }

  /** Quem leva as chamadas do painel à nuvem e os prazos (o spec troca pelo transporte falso e prazos curtos). */
  private transporteDaNuvem: Transporte = transportePadrao;
  private prazoDaVerificacaoMs = PRAZO_DA_VERIFICACAO_MS;
  private prazoDoEnvioDeLogsMs = PRAZO_DO_ENVIO_DE_LOGS_MS;

  /**
   * A oferta numa instrução só — várias linhas no mesmo `insert … on conflict`: tudo ou nada (EDGE-R1-126) — e SÓ se for a mais
   * nova (EDGE-R2-27, auditoria do Edge R2, PDF cdf7a7e3): duas verificações (o botão e a batida do daemon, ou dois cliques), a mais
   * nova gravava a 1.32.3 com o recolhimento da versão atual e a resposta ATRASADA da mais velha chegava depois e gravava a 1.32.2
   * sem o recolhimento — o aviso sumia. Agora a oferta leva a REVISÃO que a distribuição emitiu (`ts` da resposta da nuvem, em ms —
   * o relógio da nuvem, não o do Windows da loja, que volta; sem `ts`, o instante em que esta verificação começou) e a gravação é
   * condicional: a linha da revisão guardada é travada (`for update`) na mesma instrução e nada é gravado se ela for mais nova. A
   * MESMA regra no daemon (`sync-daemon.mjs › gravarOfertaDaAtualizacao`). Devolve false = uma oferta mais nova já estava guardada.
   */
  private async gravarOferta(valores: Record<string, string>, revisaoMs: number): Promise<boolean> {
    // A linha da revisão existe antes (a trava precisa de uma linha: sem ela, duas primeiras verificações juntas não se esperariam).
    await this.db.execute(
      sql`insert into sync_state (chave, valor) values (${CHAVE_DA_REVISAO_DA_OFERTA}, '') on conflict (chave) do nothing`,
    );
    const todas = { ...valores, [CHAVE_DA_REVISAO_DA_OFERTA]: String(revisaoMs) };
    const linhas = Object.entries(todas).map(([chave, valor]) => sql`(${chave}, ${valor})`);
    const r: any = await this.db.execute(sql`
      with guardada as materialized (
        select valor from sync_state where chave = ${CHAVE_DA_REVISAO_DA_OFERTA} for update
      )
      insert into sync_state (chave, valor)
      select v.chave, v.valor from (values ${sql.join(linhas, sql`, `)}) as v (chave, valor)
       where not exists (
         select 1 from guardada g
          where (case when g.valor ~ '^[0-9]{1,15}$' then g.valor::bigint end) > ${revisaoMs}::bigint)
      on conflict (chave) do update set valor = excluded.valor
      returning chave`);
    return ((r.rows ?? r) as any[]).length > 0;
  }

  // Verifica AO VIVO na nuvem agora (botão "Verificar atualização"). Manda o token do
  // servidor: a nuvem decide se ESTA loja já está na fatia do release (distribuição escalonada).
  // EDGE-R1-70: com a política de rede do servidor da loja (`chamada-a-nuvem.ts` = `rede-regras.mjs` do daemon) — antes, UM
  // fetch sem prazo: a primeira falha passageira de resolução do nome virava "falha, sem atualização".
  async verificarAtualizacao() {
    this.garanteEdge();
    const cloud = (process.env.CLOUD_API ?? '').replace(/\/$/, '');
    if (!cloud)
      throw new InternalServerErrorException('CLOUD_API não configurada no servidor local.');
    const atual = process.env.APP_VERSION ?? '1';
    const token = process.env.SYNC_TOKEN ?? '';
    const inicioMs = Date.now(); // EDGE-R2-27: a revisão de reserva, se a resposta vier sem o `ts` da nuvem
    let info: any;
    let res: RespostaDaNuvem;
    try {
      ({ resposta: res } = await chamarANuvem(`${cloud}/edge/update-check?versao=${encodeURIComponent(atual)}`, {
        headers: token ? { 'x-sync-token': token } : {},
        prazoTotalMs: this.prazoDaVerificacaoMs,
        transporte: this.transporteDaNuvem,
      }));
    } catch (e: any) {
      this.logger.warn(`verificar atualização: sem resposta da nuvem — ${e?.message ?? e}`);
      return { ok: false, atual, disponivel: false, erro: `Sem resposta da nuvem: ${e?.message ?? e}` };
    }
    // A nuvem RESPONDEU, com erro: não é "sem resposta" (e nada muda no estado da atualização).
    if (!res.ok) {
      this.logger.warn(`verificar atualização: a nuvem respondeu HTTP ${res.status}`);
      return { ok: false, atual, disponivel: false, erro: `A nuvem respondeu HTTP ${res.status}. Tente de novo em instantes.` };
    }
    try {
      info = (await res.json()) ?? {};
    } catch (e: any) {
      this.logger.warn(`verificar atualização: resposta da nuvem ilegível — ${e?.message ?? e}`);
      return { ok: false, atual, disponivel: false, erro: 'A resposta da nuvem veio ilegível. Tente de novo em instantes.' };
    }
    // EDGE-R1-126 (auditoria do Edge, PDF 345cb252): eram quatro gravações soltas — a falha só na das notas deixava a 1.32.3 com as
    // notas da 1.32.2 e o recolhimento de antes (falso), e a tela lia a mistura. Agora a oferta inteira (versão, endereço, notas,
    // recolhimento) e QUANDO foi obtida vão numa instrução só (várias linhas no mesmo `insert … on conflict` = tudo ou nada): na
    // falha, nada muda e continua valendo a última verificação completa, com a data dela.
    const oferta: Record<string, string> = {
      update_disponivel: info.atualizar ? String(info.ultima ?? '') : '',
      update_url: info.atualizar ? String(info.url ?? '') : '',
      update_notas: info.atualizar ? String(info.notas ?? '') : '',
      update_atual_recolhida: info.versaoAtualRecolhida ? '1' : '',
      update_verificado_em: new Date().toISOString(),
    };
    let gravou: boolean;
    try {
      gravou = await this.gravarOferta(oferta, revisaoDaOferta(info, inicioMs));
    } catch (e: any) {
      this.logger.error(`verificar atualização: não gravei a oferta (${e?.message ?? e}) — continua valendo a última verificação completa`);
      return {
        ok: false,
        atual,
        disponivel: false,
        erro: 'Não consegui guardar o resultado da verificação no banco do servidor da loja. Continua valendo a última verificação completa.',
      };
    }
    // EDGE-R2-27: esta resposta chegou depois de uma mais nova (já guardada) — não vale. A resposta à tela é a oferta guardada (a
    // tela diria "você já está com a versão mais recente" pela resposta velha, com a 1.32.3 guardada).
    if (!gravou) return this.ofertaGuardadaParaATela(atual);
    return {
      ok: true,
      atual,
      disponivel: !!info.atualizar,
      ultima: info.ultima ?? null,
      notas: info.notas ?? null,
      versaoAtualRecolhida: !!info.versaoAtualRecolhida,
    };
  }

  /** EDGE-R2-27: a oferta que está guardada (a de uma verificação mais nova), no formato da resposta da verificação. */
  private async ofertaGuardadaParaATela(atual: string) {
    this.logger.warn('verificar atualização: a resposta chegou depois de uma verificação mais nova — vale a oferta já guardada');
    let e: Map<string, string>;
    try {
      e = await this.lerEstados(['update_disponivel', 'update_notas', 'update_atual_recolhida']);
    } catch (x: any) {
      this.logger.warn(`verificar atualização: não reli a oferta guardada (${x?.message ?? x})`);
      return {
        ok: false,
        atual,
        disponivel: false,
        erro: 'Uma verificação mais nova já estava guardada e não consegui relê-la agora. Tente de novo em instantes.',
      };
    }
    const guardada = e.get('update_disponivel') || '';
    const disp = guardada && compararVersao(guardada, atual) > 0 ? guardada : '';
    return {
      ok: true,
      atual,
      disponivel: !!disp,
      ultima: disp || null,
      notas: disp ? e.get('update_notas') || null : null,
      versaoAtualRecolhida: e.get('update_atual_recolhida') === '1',
    };
  }

  // ===== Restauração (voltar ao modo local após operar na nuvem) =====
  // Grava a flag; o sync-daemon executa os 2 tempos (empurra pendente → puxa a
  // nuvem) no próximo ciclo. Aditivo (upsert por id) — não apaga dado local.
  // EDGE-R1-61 (auditoria do Edge, rodada 1 do prompt único): o estado da restauração era lido chave a chave pelo `getState`,
  // que devolve null na falha — com o banco recusando as leituras, a tela recebia "nem pedida nem rodando, progresso 0, sem
  // erro" e liberava "Restaurar agora" sem saber se havia uma restauração em curso. Agora as chaves vêm JUNTAS (uma consulta
  // = o mesmo instante do banco) e a falha da leitura SOBE: a rota responde 503 e a tela mostra "não li" (V37, V153).
  private async lerEstados(chaves: string[]): Promise<Map<string, string>> {
    const r: any = await this.db.execute(
      sql`select chave, valor from sync_state where chave in (${sql.join(chaves.map((c) => sql`${c}`), sql`, `)})`,
    );
    return new Map(((r.rows ?? r) as any[]).map((l) => [String(l.chave), l.valor == null ? '' : String(l.valor)]));
  }

  private async estadoDaRestauracao(): Promise<Map<string, string>> {
    try {
      return await this.lerEstados(CHAVES_DA_RESTAURACAO);
    } catch (e: any) {
      this.logger.error(`restauração: não li o estado no banco do servidor (${e?.message ?? e}) — sem a leitura, ela NÃO é dada como parada`);
      // A tabela é do sincronizador (o sync-daemon a cria ao subir): sem ela, também não há como pedir a restauração.
      const semTabela = (e?.code ?? e?.cause?.code) === '42P01';
      throw new ServiceUnavailableException(
        semTabela
          ? 'O sincronizador do servidor da loja ainda não preparou o banco: confira se o serviço do sync está rodando e tente de novo.'
          : 'Não consegui ler o estado da restauração no banco do servidor da loja. Tente de novo em instantes.',
      );
    }
  }

  // EDGE-R1-96 (auditoria do Edge, PDF 345cb252): o pedido repetido com o 1º ainda na fila gravava um pedido NOVO — entre a
  // leitura e a gravação daqui, o daemon pegava o 1º e consumia o pedido, e a gravação o recolocava: ao fim da 1ª, a mesma carga
  // rodava de novo. Agora (V151): pedido já na fila → `jaNaFila`, sem gravar; e a gravação só acontece na VEZ do pedido — a mesma
  // trava (`restaurar_solicitado`, `for update`) que o daemon pega para começar (`edge/restauracao-estado.mjs › pegarOPedido`),
  // com o estado relido depois dela. Quem chega no meio do começo da outra espera a vez e recebe o estado de agora.
  async solicitarRestauracao() {
    this.garanteEdge();
    // Sem saber se uma restauração está rodando, nada é pedido (EDGE-R1-61).
    const antes = await this.estadoDaRestauracao();
    if (antes.get('restaurando') === '1') return { ok: true, jaEmAndamento: true };
    if (antes.get('restaurar_solicitado') === '1') return { ok: true, jaNaFila: true };
    try {
      return await this.db.transaction(async (tx) => {
        // As duas linhas existem antes da trava (`for update` numa linha que não existe não trava nada) — só a que falta.
        await tx.execute(
          sql`insert into sync_state (chave, valor)
              select v.chave, '0' from (values ('restaurar_solicitado'), ('restaurando')) v(chave)
               where not exists (select 1 from sync_state s where s.chave = v.chave)
              on conflict (chave) do nothing`,
        );
        await tx.execute(sql`select valor from sync_state where chave = 'restaurar_solicitado' for update`);
        const r: any = await tx.execute(
          sql`select chave, valor from sync_state where chave in ('restaurar_solicitado', 'restaurando')`,
        );
        const agora = new Map(((r.rows ?? r) as any[]).map((l) => [String(l.chave), l.valor == null ? '' : String(l.valor)]));
        if (agora.get('restaurando') === '1') return { ok: true, jaEmAndamento: true };
        if (agora.get('restaurar_solicitado') === '1') return { ok: true, jaNaFila: true };
        await tx.execute(sql`update sync_state set valor = '1' where chave = 'restaurar_solicitado'`);
        return { ok: true };
      });
    } catch (e: any) {
      this.logger.error(`restauração: não gravei o pedido no banco do servidor (${e?.message ?? e})`);
      throw new ServiceUnavailableException('Não consegui gravar o pedido de restauração no banco do servidor da loja. Tente de novo em instantes.');
    }
  }

  async statusRestauracao() {
    this.garanteEdge();
    const e = await this.estadoDaRestauracao();
    const solicitado = e.get('restaurar_solicitado') === '1';
    const restaurando = e.get('restaurando') === '1';
    return {
      solicitado,
      restaurando,
      // A decisão é uma só, aqui (V80): só com a leitura feita e nada pedido nem rodando a tela libera "Restaurar agora".
      livre: !solicitado && !restaurando,
      restauradoEm: e.get('restaurado_em') || null,
      // Progresso (linhas aplicadas até agora) + último erro — p/ a UI mostrar barra e
      // feedback em vez de ficar caixa-preta (o daemon grava restore_progresso/restore_erro).
      progresso: Number(e.get('restore_progresso') || 0),
      erro: e.get('restore_erro') || null,
    };
  }

  // Dispara a instalação (a tarefa SYSTEM faz o trabalho pesado com rollback) ou AGENDA.
  //   { forcar?: boolean, agendarPara?: ISO | null }
  //   • instalação/reversão já em curso → 409 (antes o clique duplo fazia /end e matava a que
  //     estava rodando — ERR-052);
  //   • versão que o gestor já reverteu → 409 com revertida:true (confirmar com forcar);
  //   • loja operando (caixa aberto / pedido em produção) → 409 com emOperacao (forcar ou agendar);
  //   • agendarPara → grava, com a VERSÃO; o sync-daemon dispara na hora, se a loja estiver parada e a versão for a mesma;
  //   • agendarPara null/'' → cancela, haja ou não versão disponível (EDGE-R4-07);
  //   • instalar agora: RESERVA a vez antes de disparar (EDGE-R4-03) — o segundo pedido no meio recebe 409.
  async aplicarAtualizacao(dto: any = {}) {
    this.garanteEdge();
    await this.conferirSinalDeVida(); // EDGE-R5-07: carimbo no futuro → o sinal de vida decide "em curso"
    // EDGE-R4-07 (auditoria do edge, rodada 4): o cancelamento vem ANTES de exigir versão disponível. A distribuição retirou a
    // versão agendada e o "Cancelar agendamento" respondia "não há atualização disponível" — o horário ficava, e a versão
    // seguinte era instalada por ele.
    if (dto?.agendarPara === null || dto?.agendarPara === '') {
      await this.limparAgendamento();
      return { agendadaPara: null };
    }
    const disp = await this.getState('update_disponivel');
    if (!disp)
      throw new BadRequestException('Não há atualização disponível. Verifique primeiro.');
    if (this.atualizacaoEmCurso())
      throw new ConflictException({ message: 'Uma atualização já está em andamento. Acompanhe o progresso.', details: { emCurso: true } });

    const forcar = dto?.forcar === undefined ? false : exigirBooleano(dto.forcar, 'forcar');
    // EDGE-R5-06 (rodada 5): a confirmação da versão REVERTIDA diz a VERSÃO a que se aplica (`versaoConfirmada`). Confirmar outra
    // versão (o canal mudou entre o aviso e o clique) não vale.
    const versaoConfirmada =
      dto?.versaoConfirmada === undefined || dto?.versaoConfirmada === null ? null : String(dto.versaoConfirmada).trim() || null;
    const revertida = this.versaoRevertida();
    const ehRevertida = !!revertida && revertida === disp;
    const conflitoRevertida = (acao: 'instalar' | 'agendar') =>
      new ConflictException({
        message: `Você reverteu a versão ${disp} antes. Confirme para ${acao === 'agendar' ? 'agendar' : 'instalar'} de novo.`,
        details: { revertida: true, versao: disp },
      });
    if (versaoConfirmada && versaoConfirmada !== disp)
      throw new ConflictException({
        message: `A versão disponível mudou (agora ${disp}; você confirmou a ${versaoConfirmada}). Confira e confirme de novo.`,
        details: { versaoMudou: true, versao: disp, ...(ehRevertida ? { revertida: true } : {}) },
      });
    if (dto?.agendarPara !== undefined) {
      // EDGE-R3-07: o horário de parede (sem fuso, o do campo da tela) é lido no fuso da LOJA; o instante com fuso (tela
      // antiga) vale como veio.
      const fuso = await this.fusoDaLoja();
      const t = ehRelogioSemFuso(dto.agendarPara)
        ? (instanteDoRelogio(dto.agendarPara, fuso)?.getTime() ?? NaN)
        : Date.parse(String(dto.agendarPara));
      const agora = Date.now();
      if (!Number.isFinite(t) || t < agora - 60_000 || t > agora + 7 * 86400_000)
        throw new BadRequestException('Escolha um horário entre agora e os próximos 7 dias.');
      const iso = new Date(t).toISOString();
      // EDGE-R5-06: a MESMA regra do "Instalar agora" — a versão que o gestor reverteu só se agenda com a confirmação DELA; a
      // confirmação fica gravada com a agenda e o sync-daemon a confere na partida.
      if (ehRevertida && versaoConfirmada !== disp) throw conflitoRevertida('agendar');
      // A agenda inteira de uma vez, sob a trava (EDGE-R5-04): a versão (EDGE-R4-07), a confirmação (EDGE-R5-06), o horário; o
      // registro de um disparo de outro agendamento (EDGE-R4-08) e a falha dele não servem ao novo.
      await this.mudarAgenda({
        update_agendado_tentativa: '',
        update_agendado_falha: '',
        update_agendado_versao: disp,
        update_agendado_confirmada: ehRevertida ? disp : '',
        update_agendado_para: iso,
      });
      return { agendadaPara: iso, versao: disp, fuso };
    }

    if (!forcar) {
      // A revertida com a confirmação DELA passa por aqui, mas a operação da loja ainda é conferida.
      if (ehRevertida && versaoConfirmada !== disp) throw conflitoRevertida('instalar');
      const op = await this.operacaoEmAndamento();
      // EDGE-R5-02: a consulta falhou — não se sabe se há caixa aberto. Nada dispara; a tela oferece consultar de novo, agendar
      // ou confirmar (forcar). Tratamento antigo de "ocupada" (as contagens) mantido para a tela antiga.
      if (op.situacao !== 'livre' && op.situacao !== 'ocupada')
        throw new ConflictException({
          message: 'Não consegui conferir se a loja está em operação (caixa aberto ou pedido em produção). Consulte de novo, agende para depois do fechamento ou confirme para instalar agora.',
          details: { operacaoNaoMedida: true },
        });
      if (op.situacao === 'ocupada')
        throw new ConflictException({
          message: 'A loja está em operação: a instalação reinicia os serviços por 1–2 minutos. Agende para depois do fechamento ou confirme para instalar agora.',
          details: { emOperacao: { caixasAbertos: op.caixasAbertos, pedidosEmProducao: op.pedidosEmProducao } },
        });
    }
    // A vez ANTES de tocar no Agendador (EDGE-R4-03): dois pedidos no meio — instalar e reverter, ou dois instalar — antes do
    // primeiro sinal do script passavam os dois pela consulta do progresso e disparavam as duas tarefas.
    const reserva = await this.pegarVez('instalar');
    const { tentativa, em: pedidoEm } = reserva;
    let anotou = false;
    try {
      // Uma execução que não reserva (o atualizar.ps1 rodado à mão) gravou progresso no meio: não dispara outra.
      if (this.atualizacaoEmCurso())
        throw new ConflictException({ message: 'Uma atualização já está em andamento. Acompanhe o progresso.', details: { emCurso: true } });
      // Só uma execução PRESA (status parado há mais de 20 min, ou sem status) é encerrada antes
      // do novo disparo; uma em curso nunca chega aqui (409 acima).
      try {
        await pExecFile('schtasks', ['/end', '/tn', 'RegemEdgeUpdate']);
      } catch {
        /* sem execução presa — segue */
      }
      // A hora DESTE pedido (o relógio do servidor, o mesmo que o atualizar.ps1 grava no progresso) e o id da tentativa: a tela
      // só aceita o progresso dela — antes, o `ok` da instalação ANTERIOR encerrava o acompanhamento da nova (EDGE-R2-10).
      // EDGE-R6-02 (rodada 6): e a VERSÃO autorizada — sem o pedido gravado, o script instalaria a que o canal oferecer na hora;
      // então, sem ele, nada é disparado (a mesma regra do agendamento no sync-daemon).
      anotou = this.gravarPedidoDaTentativa(tentativa, pedidoEm, 'instalar', disp);
      if (!anotou) throw new Error(`não consegui anotar o pedido com a versão ${disp} (logs/update-pedido.json) — nada foi disparado`);
      await pExecFile('schtasks', ['/run', '/tn', 'RegemEdgeUpdate']);
    } catch (e: any) {
      await this.liberarVez(tentativa);
      if (e instanceof ConflictException) throw e;
      throw new InternalServerErrorException(`Não consegui iniciar a atualização: ${e.message}`);
    }
    // Instalar agora substitui o agendamento — só DEPOIS de a tarefa ter partido (antes, o horário saía primeiro e uma falha do
    // Agendador o perdia). Falhar aqui não desfaz a instalação que já começou.
    try {
      await this.limparAgendamento();
    } catch (e: any) {
      this.logger.warn(`instalação iniciada, mas não limpei o agendamento: ${e?.message ?? e}`);
    }
    return { iniciada: true, versao: disp, pedidoEm, tentativa: anotou ? tentativa : null };
  }

  // Dispara o ROLLBACK manual (tarefa SYSTEM RegemEdgeRollback → reverter.ps1 devolve o
  // conjunto inteiro da versão anterior). Nunca junto com uma instalação em curso — nem com uma que acabou de ser pedida
  // (a reserva da vez, EDGE-R4-03).
  async reverterAtualizacao() {
    this.garanteEdge();
    await this.conferirSinalDeVida(); // EDGE-R5-07
    if (this.atualizacaoEmCurso())
      throw new ConflictException({ message: 'Uma atualização está em andamento. Aguarde terminar para reverter.', details: { emCurso: true } });
    const reserva = await this.pegarVez('reverter');
    const { tentativa, em: pedidoEm } = reserva; // a tela acompanha só o progresso desta reversão (EDGE-R2-10)
    let anotou = false;
    try {
      if (this.atualizacaoEmCurso())
        throw new ConflictException({ message: 'Uma atualização está em andamento. Aguarde terminar para reverter.', details: { emCurso: true } });
      anotou = this.gravarPedidoDaTentativa(tentativa, pedidoEm, 'reverter');
      await pExecFile('schtasks', ['/run', '/tn', 'RegemEdgeRollback']);
    } catch (e: any) {
      await this.liberarVez(tentativa);
      if (e instanceof ConflictException) throw e;
      throw new InternalServerErrorException(`Não consegui iniciar o rollback: ${e.message}`);
    }
    return { iniciada: true, pedidoEm, tentativa: anotou ? tentativa : null };
  }

  // Telemetria de erro do edge (Frente A). Roda na NUVEM: persiste com DEDUP por
  // hash (mesmo erro só soma ocorrências), alerta a distribuição (DIST_ALERT_WEBHOOK)
  // na 1ª ocorrência ou em `fatal`. tenantId vem do sync token (rota autenticada).
  async registrarTelemetria(tenantId: string | null, dto: any): Promise<{ ok: true }> {
    const origem = String(dto?.origem ?? 'outro').slice(0, 20);
    const tipo = dto?.tipo ? String(dto.tipo).slice(0, 60) : null;
    const nivel = ['warn', 'error', 'fatal'].includes(dto?.nivel) ? dto.nivel : 'error';
    // LGPD: redige PII (e-mail/CPF/CNPJ/telefone) antes de persistir — o técnico
    // vê o erro técnico, não dado pessoal do cliente da loja.
    const mensagem = redigirPII(String(dto?.mensagem ?? dto?.erro ?? 'erro').slice(0, 2000)) ?? 'erro';
    const stack = dto?.stack
      ? redigirPII(String(dto.stack).slice(0, 8000))
      : dto?.logTail
        ? redigirPII(String(dto.logTail).slice(0, 8000))
        : null;
    const versao = dto?.versao ?? dto?.versaoNova ?? null;
    const fingerprint = dto?.fingerprint ?? null;
    const unidadeId = dto?.unidadeId ?? null;
    const contexto = dto?.contexto && typeof dto.contexto === 'object' ? dto.contexto : {};
    // Dedup: normaliza a mensagem (tira ids/números que variam) e faz o hash.
    const norm = mensagem
      .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '<id>')
      .replace(/\d+/g, '#');
    const hash = createHash('sha256').update(`${origem}|${tipo}|${norm}`).digest('hex').slice(0, 32);

    let primeira = false;
    try {
      // A telemetria é da DISTRIBUIÇÃO, e o erro da API entra sem empresa: no caminho com a separação no banco (A18) o banco recusaria a
      // linha, e o erro do pedido sumiria calado.
      const r: any = await foraDaEmpresa(this.db, this.db, (db) => db.execute(sql`
        insert into telemetria_evento (tenant_id, unidade_id, origem, nivel, tipo, mensagem, hash, stack, contexto, versao, fingerprint)
        values (${tenantId ?? null}, ${unidadeId}, ${origem}, ${nivel}, ${tipo}, ${mensagem}, ${hash}, ${stack}, ${JSON.stringify(contexto)}::jsonb, ${versao}, ${fingerprint})
        on conflict (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), hash) do update
          set ocorrencias = telemetria_evento.ocorrencias + 1, ultimo_em = now(), resolvido = false,
              versao = coalesce(excluded.versao, telemetria_evento.versao),
              stack = coalesce(excluded.stack, telemetria_evento.stack)
        returning (xmax = 0) as inserido`));
      primeira = (r.rows ?? r)[0]?.inserido === true;
    } catch (e: any) {
      this.logger.warn(`telemetria: falha ao persistir: ${e?.message ?? e}`);
    }
    this.logger.error(`[telemetria] ${nivel}/${origem} tenant=${tenantId} v=${versao}: ${mensagem}`);
    const hook = (process.env.DIST_ALERT_WEBHOOK ?? '').trim();
    if (hook && (primeira || nivel === 'fatal')) {
      // Z-L2 (auditoria do Edge, PDF 345cb252, achado lateral da integração): o alerta ia por um `fetch` solto, sem prazo (um
      // endereço pendurado segurava a conexão sem limite) e com `.catch(() => {})` — a falha de rede E a resposta fora do 2xx (o
      // n8n fora do ar devolvendo 500) sumiam caladas, e a distribuição não sabia que o alerta não chegou. Agora vai pelo
      // `fetchExterno` (prazo de 10 s) e a falha ou o HTTP fora do 2xx ficam no log. O evento já está gravado; o alerta não volta a
      // tentar (o próximo erro novo avisa). O endereço é da distribuição (variável do serviço), nunca da loja — não vai ao log.
      void fetchExterno(hook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ origem: 'regem-edge', tenantId, unidadeId, nivel, origemErro: origem, tipo, mensagem, versao, primeira, recebidoEm: new Date().toISOString() }),
      })
        .then(async (res) => {
          if (!res.ok) this.logger.warn(`telemetria: o alerta da distribuição respondeu HTTP ${res.status} (não entregue)`);
          await res.body?.cancel().catch(() => undefined);
        })
        .catch((e: any) => this.logger.warn(`telemetria: o alerta da distribuição não foi entregue: ${e?.message ?? e}`));
    }
    return { ok: true };
  }

  // Erro do FRONTEND (navegador). No edge, encaminha pra nuvem com o sync token
  // (tenant derivado lá); na nuvem, registra direto se vier tenantId. Dedup 5 min.
  // EDGE-R1-101 (auditoria do Edge, PDF 345cb252, 07/12/2026): a janela era marcada ANTES do envio, por um `fetch` solto que engolia
  // a falha — o 1º envio com EAI_AGAIN silenciava o mesmo erro da tela pelos 5 min seguintes. Agora o aviso vai pelo cliente
  // compartilhado do servidor da loja e a janela começa só na confirmação da nuvem (`envio-da-telemetria.ts`); na nuvem, só depois
  // de registrar.
  private static readonly janelaDoFront = new JanelaDaTelemetria();
  async encaminharErroCliente(dto: any): Promise<{ ok: true }> {
    const msg = String(dto?.mensagem ?? dto?.message ?? 'erro no navegador').slice(0, 800);
    const hash = createHash('sha256').update(msg.replace(/\d+/g, '#')).digest('hex').slice(0, 16);
    const evento = {
      origem: 'frontend',
      nivel: 'error',
      tipo: 'front',
      mensagem: msg,
      stack: dto?.stack ? String(dto.stack).slice(0, 4000) : null,
      versao: dto?.versao ?? process.env.APP_VERSION ?? null,
      // O endereço sem o código das páginas abertas por link (a admissão, o Mister, o pedido): `paginaParaLog`.
      contexto: { url: paginaParaLog(dto?.url == null ? null : String(dto.url)), userAgent: dto?.userAgent ?? null },
    };
    const cloud = (process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (EdgeService.ehEdge && cloud && token) {
      // A tela não espera a nuvem; o envio nunca rejeita (V3).
      void enviarTelemetria(EdgeService.janelaDoFront, hash, { cloud, token, transporte: this.transporteDaNuvem }, evento);
      return { ok: true };
    }
    if (EdgeService.janelaDoFront.reservar(hash) !== true) return { ok: true };
    let registrou = false;
    try {
      if (dto?.tenantId) await this.registrarTelemetria(String(dto.tenantId), evento);
      else this.logger.warn(`[front] ${msg}`);
      registrou = true;
    } catch {
      // como antes: o erro da tela não vira erro desta rota (e o próximo igual tenta de novo)
    } finally {
      EdgeService.janelaDoFront.concluir(hash, registrou);
    }
    return { ok: true };
  }

  // Envia o log RECENTE do servidor local (arquivos ./logs/*.log, cauda) pra
  // distribuição, sob demanda do gestor. A PII é redigida na nuvem (registrarTelemetria).
  // EDGE-R1-67: o texto cabe no que a nuvem guarda (8.000 caracteres), dividido entre os arquivos, cada um com o seu FIM (o mais
  // recente); a resposta diz o tamanho QUE SAIU, os arquivos que entraram, os cortados e os que ficaram de fora
  // (`diagnostico-logs.ts`). Antes: 10.000 do fim de cada um, juntados e cortados no COMEÇO — o fim de tudo ficava de fora e a
  // tela dizia o tamanho de antes do corte.
  async enviarLogs(): Promise<{
    ok: boolean;
    tamanho: number;
    arquivos: string[];
    cortados: string[];
    omitidos: string[];
    erro?: string;
  }> {
    this.garanteEdge();
    const cloud = (process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (!cloud || !token)
      throw new BadRequestException('Nuvem não configurada no servidor local (CLOUD_API/SYNC_TOKEN).');
    const dir = join(process.cwd(), 'logs');
    const nomes = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.log')) : [];
    const lidos: ArquivoDeLog[] = [];
    const ilegiveis: string[] = [];
    for (const nome of nomes) {
      try {
        const f = lerFimDoArquivo(join(dir, nome), BYTES_LIDOS_DO_FIM);
        lidos.push({ nome, fim: f.texto, maiorQueOLido: f.maiorQueOLido, modificadoEm: f.modificadoEm });
      } catch {
        ilegiveis.push(nome);
      }
    }
    const d = montarDiagnostico(lidos, ilegiveis, LIMITE_DO_DIAGNOSTICO);
    if (!d.incluidos.length) throw new BadRequestException('Nenhum log encontrado em ./logs.');
    const base = { tamanho: d.texto.length, arquivos: d.incluidos, cortados: d.cortados, omitidos: d.omitidos };
    try {
      const { resposta } = await chamarANuvem(`${cloud}/edge/telemetria`, {
        metodo: 'POST',
        headers: { 'content-type': 'application/json', 'x-sync-token': token },
        corpo: JSON.stringify({
          origem: 'logdump',
          nivel: 'warn',
          tipo: 'log_recente',
          mensagem: 'Log recente enviado sob demanda pelo gestor',
          stack: d.texto,
          versao: process.env.APP_VERSION ?? null,
          contexto: { arquivos: d.incluidos, cortados: d.cortados, omitidos: d.omitidos, tamanho: d.texto.length },
        }),
        prazoTotalMs: this.prazoDoEnvioDeLogsMs,
        transporte: this.transporteDaNuvem,
      });
      if (!resposta.ok) {
        this.logger.warn(`enviar logs: a nuvem recusou (HTTP ${resposta.status})`);
        return { ok: false, ...base, erro: `a nuvem respondeu HTTP ${resposta.status}` };
      }
      return { ok: true, ...base };
    } catch (e: any) {
      this.logger.warn(`enviar logs: sem resposta da nuvem — ${e?.message ?? e}`);
      return { ok: false, ...base, erro: `sem resposta da nuvem: ${e?.message ?? e}` };
    }
  }

  // ===== Comandos remotos (Fase 4) — o edge busca e confirma =====
  // O daemon do edge chama isto (x-sync-token) e executa o comando localmente.
  // Só os comandos DESTE servidor (mig 269) + os antigos sem destino.
  // `impressorasEsperando`: as impressoras que ainda não desceram para o servidor — os comandos "imprimir" delas ficam de fora
  // para não ocupar a vez dos outros (IMP-R1-06).
  // `depois` (IMP-R2-13): a página seguinte, quando a anterior inteira ficou esperando no servidor.
  async comandosPendentes(tenantId: string, equipamentoId?: string | null, impressorasEsperando?: unknown, depois?: unknown) {
    return comandosDoServidor(this.db, tenantId, equipamentoId, impressorasEsperando, depois);
  }
  async ackComando(tenantId: string, id: string, ok: boolean, resultado?: string) {
    await this.db.execute(sql`
      update edge_comando set status = ${ok ? 'executado' : 'erro'},
        resultado = ${resultado ?? null}, executado_em = now()
      where id = ${id} and tenant_id = ${tenantId}`);
    return { ok: true };
  }

  // Lista os eventos de telemetria do tenant (para o C&O ver os erros do seu edge).
  async listarTelemetria(tenantId: string) {
    const r: any = await this.db.execute(sql`
      select id, origem, nivel, tipo, mensagem, ocorrencias, versao,
             primeiro_em as "primeiroEm", ultimo_em as "ultimoEm", resolvido
      from telemetria_evento where tenant_id = ${tenantId}
      order by resolvido asc, ultimo_em desc limit 100`);
    return r.rows ?? r;
  }

  // Identificação do servidor + SAÚDE REAL. Antes devolvia só variáveis de ambiente: com o
  // Postgres da loja parado o /ping respondia 200 e o app mostrava "servidor online" para
  // sempre, sem nunca oferecer o modo nuvem (e o saude-local.mjs aprovava a atualização).
  // Agora confere o banco (`select 1`, prazo de 2 s, resultado em cache por ~3 s — o ping é
  // chamado por TODOS os terminais a cada 12 s). `banco:false` → o controller responde 503.
  async info() {
    const banco = await checarBanco(this.db);
    return {
      regem: true,
      edge: EdgeService.ehEdge,
      versao: process.env.APP_VERSION ?? '1',
      unidadeId: process.env.EDGE_UNIDADE_ID ?? null,
      banco: banco.ok,
      // A troca da VPS (`common/rotinas.ts`): diz se ESTE processo roda as rotinas automáticas — na troca, uma VPS só.
      rotinas: !rotinasDesligadas(),
      ts: new Date().toISOString(),
    };
  }

  // Handshake de compatibilidade (Fase 1.3): versão do servidor + faixas aceitas.
  handshake() {
    return {
      server: process.env.APP_VERSION ?? '0.0.0',
      minClient: MIN_CLIENT_VERSION, // cliente mais antigo aceito por este servidor
      minServer: MIN_SERVER_VERSION, // servidor mais antigo que o cliente deve aceitar
      api: 'v1',
    };
  }

  // Releases publicados, com cache de 30 s (o heartbeat de TODAS as lojas passa por aqui a
  // cada minuto). Sem a migration 270 (42703) lê as colunas antigas — tudo em 100%. No servidor
  // local a tabela não existe (42P01) → lista vazia → env.
  //
  // EDGE-R2-27 (reteste da auditoria do Edge R3, PDF 6062b7b7): a revisão da oferta (`ts` da resposta, que a loja compara antes de
  // gravar — `revisaoDaOferta`) era o `new Date()` da RESPOSTA. Uma consulta à `edge_release` retida logo depois de LER a publicação
  // antiga (1.32.2, sem recolhimento) respondia depois da que já via a 1.32.3 com a 1.32.1 recolhida — com revisão MAIOR: a loja
  // voltava à oferta velha e perdia o aviso. E a retida ainda punha a lista velha no cache, que servia mais 30 s de oferta velha.
  // Agora a revisão nasce da LEITURA: o `clock_timestamp()` do banco na MESMA instrução que lê a tabela (avaliado antes de varrê-la,
  // depois de a instrução tirar o retrato que ela lê), e viaja com o cache; o cache só troca por uma leitura mais nova (V64). A
  // leitura que FALHA (fora a tabela ausente do servidor da loja) não vira "nada publicado" com revisão nova: vale a última lida, com
  // a revisão DELA (a loja que já tem uma mais nova a recusa), por mais 30 s antes de tentar de novo; sem nenhuma lida neste
  // processo, o erro sobe — a batida segue sem a oferta e a verificação responde erro (V37).
  private async carregarReleases(): Promise<{ rels: ReleaseLinha[]; lidoEmMs: number }> {
    const agora = Date.now();
    const c = EdgeService.cacheReleases;
    if (c && agora - c.em < 30_000) return { rels: c.rels, lidoEmMs: c.lidoEmMs };
    const codigo = (e: any) => e?.code ?? e?.cause?.code;
    let lida: { rels: ReleaseLinha[]; lidoEmMs: number };
    try {
      try {
        lida = linhasDaLeitura(
          await this.db.execute(sql`
            select l.lido_em, r.versao, r.url, r.sha256, r.assinatura, r.assinatura_v2, r.expira_em, r.notas, r.percentual,
                   r.lojas_piloto, r.pausado, r.recolhido, r.publicado_em
              from (select clock_timestamp() as lido_em) l
              left join (select versao, url, sha256, assinatura, assinatura_v2, expira_em, notas, percentual,
                                lojas_piloto, pausado, recolhido, publicado_em
                           from edge_release order by publicado_em desc limit 50) r on true
             order by r.publicado_em desc nulls last`),
          agora,
        );
      } catch (e: any) {
        if (codigo(e) !== '42703') throw e;
        lida = linhasDaLeitura(
          await this.db.execute(sql`
            select l.lido_em, r.versao, r.url, r.sha256, r.assinatura, r.notas, r.publicado_em
              from (select clock_timestamp() as lido_em) l
              left join (select versao, url, sha256, assinatura, notas, publicado_em
                           from edge_release order by publicado_em desc limit 50) r on true
             order by r.publicado_em desc nulls last`),
          agora,
        );
      }
    } catch (e: any) {
      if (codigo(e) === '42P01') {
        // O servidor da loja não tem a tabela (só da nuvem): vale o env, que não muda com o processo no ar.
        lida = { rels: [], lidoEmMs: agora };
      } else {
        const ultima = EdgeService.cacheReleases;
        this.logger.warn(
          `publicações do servidor da loja não lidas agora (${e?.message ?? e}) — ${ultima ? 'vale a última leitura, com a revisão dela' : 'sem nenhuma leitura: a resposta é erro'}`,
        );
        if (!ultima) throw e;
        EdgeService.cacheReleases = { ...ultima, em: agora };
        return { rels: ultima.rels, lidoEmMs: ultima.lidoEmMs };
      }
    }
    // V64: uma leitura que terminou depois de outra MAIS NOVA não volta o cache para trás — vale a mais nova.
    const guardada = EdgeService.cacheReleases;
    if (guardada && guardada.lidoEmMs > lida.lidoEmMs) return { rels: guardada.rels, lidoEmMs: guardada.lidoEmMs };
    EdgeService.cacheReleases = { em: agora, rels: lida.rels, lidoEmMs: lida.lidoEmMs };
    return lida;
  }

  // O edge pergunta "tem versão nova?". Sem segredo → público. Responde com o release que
  // ESTA loja deve receber (distribuição escalonada — release-selecao.ts): quem manda o token do
  // servidor (x-sync-token) entra no piloto/percentual; sem token só vê release em 100%; e
  // servidor abaixo da VERSAO_MINIMA_PACOTE (1.29.x) não recebe pacote nenhum — o script dele
  // não consegue aplicar (ERR-110). A aplicação em si (baixar/trocar/reiniciar) é do
  // atualizar.ps1 no PC.
  async atualizacao(versaoCliente?: string, tenantId: string | null = null) {
    // Prioridade: os releases publicados pelo console (tabela edge_release); sem nenhum,
    // cai no env (EDGE_LATEST_VERSION/URL/SHA/NOTAS) — compat.
    const { rels, lidoEmMs } = await this.carregarReleases();
    const atual = versaoCliente || '0';
    // Loja numa versão que não consegue aplicar pacote (VERSAO_MINIMA_PACOTE): nenhuma oferta,
    // nem pela tabela nem pelo env — só o instalador a atualiza. Sem url, até o atualizar.ps1
    // rodado à mão com -Forcar para na preparação, sem tocar em nada.
    const soInstalador = !aceitaPacote(atual);
    // EDGE-R1-106: a assinatura v2 vencida tira a publicação da escolha (o instalador a recusaria) — vale a mais nova AINDA válida.
    const agoraMs = Date.now();
    const rel = rels.length && !soInstalador ? escolherRelease(rels, tenantId, agoraMs) : null;
    const vencida = rels.length && !soInstalador ? releaseComAssinaturaVencida(rels, tenantId, atual, rel, agoraMs) : null;
    const expira = rel?.expira_em ? new Date(rel.expira_em as any).toISOString() : null;
    const doEnv = !rels.length && !soInstalador;
    const ultima =
      rel?.versao ??
      (doEnv ? (process.env.EDGE_LATEST_VERSION ?? process.env.APP_VERSION ?? '1') : atual);
    const atualizar = compararVersao(ultima, atual) > 0;
    return {
      atual,
      ultima,
      atualizar,
      // A versão mais nova publicada para esta loja que ficou de fora porque a assinatura venceu (null = nenhuma) e, quando nada
      // válido mais novo sobrou, a mensagem que a loja vê no lugar de "sem atualização".
      assinaturaVencida: vencida
        ? {
            versao: vencida.versao,
            expiraEm: Number.isFinite(new Date(vencida.expira_em as any).getTime())
              ? new Date(vencida.expira_em as any).toISOString()
              : String(vencida.expira_em),
          }
        : null,
      aviso:
        vencida && !atualizar
          ? `A versão ${vencida.versao} está publicada, mas a assinatura dela venceu — a distribuição precisa assinar de novo. ` +
            'Nenhuma outra versão mais nova está liberada com assinatura válida.'
          : null,
      soInstalador,
      url: rel?.url ?? (doEnv ? process.env.EDGE_UPDATE_URL ?? null : null),
      sha256: rel?.sha256 ?? (doEnv ? process.env.EDGE_UPDATE_SHA256 ?? null : null),
      // v1 = Ed25519 de "versao|sha256|url" (servidores na versão anterior conferem esta);
      // v2 = de "regem-edge-v2|versao|sha256|url|expiraEm" (com validade). Ver verify-update.mjs.
      assinatura: rel?.assinatura ?? (doEnv ? process.env.EDGE_UPDATE_SIG ?? null : null),
      assinaturaV2: rel?.assinatura_v2 ?? null,
      expiraEm: rel?.assinatura_v2 ? expira : null,
      notas: rel?.notas ?? (doEnv ? process.env.EDGE_UPDATE_NOTAS ?? null : null),
      // A versão que a loja roda foi RECOLHIDA pela distribuição (a tela avisa o gestor).
      versaoAtualRecolhida: versaoRecolhida(rels, versaoCliente),
      // A REVISÃO da oferta (a loja grava só a mais nova — `revisaoDaOferta`): o instante em que a distribuição LEU a publicação
      // (EDGE-R2-27, reteste) — nunca o da resposta, que fazia a leitura retida da publicação velha passar por mais nova.
      ts: new Date(lidoEmMs).toISOString(),
    };
  }

  onApplicationBootstrap() {
    if (!EdgeService.ehEdge) {
      // Nuvem: arma o sink da telemetria — o logger e o filtro global de exceção
      // (criados antes do DI) passam a gravar os erros DIRETO no store, sem HTTP.
      // Assim a distribuição vê também as falhas da NUVEM (não só as do edge).
      TelemetriaBridge.registrar((tenantId, dto) => {
        void this.registrarTelemetria(tenantId, dto).catch(() => {});
      });
      return; // nuvem não anuncia mDNS
    }
    try {
      const porta = Number(process.env.PORT) || 3001;
      // Nome da INSTÂNCIA único por máquina: com o nome fixo 'Regem Edge', dois servidores na
      // mesma rede (ex.: Matriz e Filial no mesmo prédio, ou um reserva) colidem e o segundo
      // DESISTE de anunciar — a biblioteca só escreve no console. Os apps procuram pelo TIPO
      // (_regem._tcp), que não muda.
      const nome = `Regem Edge ${hostname()}`.slice(0, 63);
      // EDGE-R1-90: o anúncio acompanha a rede (IP trocado pelo roteador, placa religada) — `anuncio-mdns.ts`. O erro de rede
      // do mDNS continua virando aviso (ERR-112), e o "publicado" só sai no 'up', com o que o nome responde.
      this.anuncioMdns = new AnuncioMdns(
        {
          name: nome,
          type: 'regem',
          port: porta,
          host: 'regem.local',
          txt: { versao: process.env.APP_VERSION ?? '1', unidade: process.env.EDGE_UNIDADE_ID ?? '' },
        },
        this.logger,
      );
      this.anuncioMdns.iniciar();
      this.bonjour = this.anuncioMdns.bonjour;
    } catch (e: any) {
      this.logger.warn(`mDNS não pôde publicar: ${e?.message ?? e}`);
    }
  }

  onModuleDestroy() {
    this.anuncioMdns?.parar();
  }
}

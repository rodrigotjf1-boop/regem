import { randomUUID } from 'crypto';
import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { hojeISO, horaNoFuso } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados, semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import type { ChaveDaAcao } from '../prazos-pessoas/gaveta-do-prazo';
import { linhas } from '../prazos-pessoas/prazos-pessoas.comum';
import { deFora, primeiroNome } from '../prazos-pessoas/textos';
import { mimeDoPapel, nomeDoArquivoDoPapel, sha256 } from '../vencimentos/arquivo-do-papel';
import { enderecoDoApp } from './link-de-conferencia';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import {
  acaoDoBotao, DEFINICOES_DOS_PRAZOS, motivoDaRecusaDosPrazos, ONDE_FICA_O_PIN, ONDE_FICAM_OS_PRAZOS, pedidoComOComprovante, perguntaDosPrazos,
  TEXTOS_DOS_PRAZOS_NO_MISTER as T, type AcaoDosPrazos,
} from './mister-acoes-prazos';
import { fraseDaVolta } from './mister-avisos-fiscal';
import {
  ehAvisoDosPrazos, lerBotaoDosPrazos, PREFIXO_DOS_PRAZOS, prazosPodeIrA, quandoVoltarNosPrazos, rotaDosPrazos, SAIU_DOS_PRAZOS, type AcaoDoBotaoDosPrazos,
} from './mister-avisos-prazos';
import { CABE_COM_BOTOES } from './mister-contas';
import { MisterEntradaService, type QuemMandou, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import type { RespostaDoLeitor } from './mister-leitor.service';
import { MAX_BYTES_DA_MIDIA, type OQueViu } from './mister-midia.regras';
import { MisterNumeroService } from './mister-numero.service';
import { botoesDoPedidoDosPrazos, mensagemDasPartes, mensagemDosDias, notaDoComprovante, pareceComprovante } from './mister-prazos-conversa';
import { abreOsPrazos, gravarPedidoDosPrazos, lojaDeQuemPede, pessoaDosPrazos, servicosDosPrazos, type ServicosDosPrazos } from './mister-prazos.comum';
import { MisterPrazosService, type NaoDeu, type PreparadaDosPrazos } from './mister-prazos.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import type { Resposta } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DOS AVISOS DOS PRAZOS E O COMPROVANTE QUE CHEGA NA CONVERSA (fase D5; os avisos em `mister-avisos-prazos.ts`, as perguntas em
// `mister-acoes-prazos.ts`). Vale também em Mister › Para você.
//
//  • A pessoa é conferida AGORA: o acesso, o perfil e se o aviso ainda fala da mesma situação.
//  • O que a tela só pede para confirmar, o toque já grava. O que leva um dia vira a pergunta com ele, e o que decide sobre alguém ou leva um
//    nome para fora vira o link do PIN.
//  • Do comprovante, nada fica guardado antes do "Guardar": a proposta leva o número do arquivo no WhatsApp e o resumo dele.

export const TEXTOS_DO_TOQUE_DOS_PRAZOS = {
  naoESeu: 'Esse botão não vale para você: quem cuida disso é o presidente.',
  ver: `Está em ${ONDE_FICAM_OS_PRAZOS}.`,
  semPin: `Para isto, falta o seu PIN de aprovação. Crie em ${ONDE_FICA_O_PIN} e toque de novo.`,
  desfazer: `Se foi engano, desfaça em ${ONDE_FICAM_OS_PRAZOS}.`,
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
  arquivoRuim: 'Este tipo de arquivo não dá para guardar, ou ele é grande demais. Mande o comprovante em foto ou em PDF.',
  arquivoFalhou: 'Não consegui receber o comprovante agora. Mande de novo em instantes.',
} as const;
const D = TEXTOS_DO_TOQUE_DOS_PRAZOS;
const emQueDia = (quem: string): string => `Em que dia a renovação de ${quem} foi assinada? Me diga a data, e eu mostro para você confirmar.`;

/** Não mostram nem mudam nada: não esperam o PIN da sessão. */
const NAO_ESPERAM_O_PIN: readonly AcaoDoBotaoDosPrazos[] = ['ver', 'depois'];
type Botao = { id: string; titulo: string };
/** Sem o arquivo: a leitura de fotos não está ligada nesta empresa, e só se baixa o que se espera. */
export interface ArquivoQueChegou {
  id: string;
  buffer?: Buffer | null;
  legenda?: string | null;
  encaminhada?: boolean;
}

@Injectable()
export class MisterPrazosToquesService implements OnModuleInit {
  private readonly logger = new Logger('MisterPrazos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    private readonly prazos: MisterPrazosService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DOS_PRAZOS, (id, quem) => this.tocou(id, quem));
  }

  // ─── Os botões ─────────────────────────────────────────────────────────────

  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDosPrazos(botaoId);
    if (!b || !quem.vinculos.length) return false;
    const s = servicosDosPrazos(this.moduleRef);
    if (!s) return this.falarE(quem.telefone, T.indisponivel);
    return b.linha ? this.depoisDoFeito(s, b.acao as ChaveDaAcao, b.linha, quem) : this.noAviso(s, b.acao, b.aviso!, quem);
  }

  private async noAviso(s: ServicosDosPrazos, acao: AcaoDoBotaoDosPrazos, aviso: string, quem: QuemTocou): Promise<boolean> {
    const a = await this.oAviso(aviso, quem.vinculos.map((v) => v.tenantId));
    if (!a || !ehAvisoDosPrazos(a.tipo)) return false;
    const v = quem.vinculos.find((x) => x.tenantId === a.tenantId)!;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || !abreOsPrazos(e) || !prazosPodeIrA(a, { nivel: e.nivel, unidadeId: e.presa })) return this.falarE(quem.telefone, D.naoESeu);
    return this.tratar(acao, e, quem, async () => {
      const d = a.dados ?? {};
      if (acao === 'ver') return this.falarE(quem.telefone, D.ver, { titulo: 'Abrir no Regem', url: `${enderecoDoApp()}${rotaDosPrazos(d)}` });
      if (acao === 'depois') return a.situacao === 'aberto' ? this.amanha(a, e, quem) : this.falarE(quem.telefone, SAIU_DOS_PRAZOS);
      if (d.assunto === 'gorjeta') return this.daGorjeta(s, acao, a, e, quem.telefone);
      return this.doPrazo(s, acao as ChaveDaAcao, String(d.linha), a.chave, e, quem);
    });
  }

  /** "Avisar o contador", junto do "Feito": é da linha da lista, e não de um aviso. */
  private async depoisDoFeito(s: ServicosDosPrazos, chave: ChaveDaAcao, linha: string, quem: QuemTocou): Promise<true> {
    for (const v of quem.vinculos) {
      const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
      if (!e || e.nivel !== 'presidente' || (await s.prazos.chaveDeAgora(pessoaDosPrazos(e), null, linha)) === null) continue;
      return this.tratar(chave, e, quem, () => this.doPrazo(s, chave, linha, null, e, quem));
    }
    return this.falarE(quem.telefone, SAIU_DOS_PRAZOS);
  }

  private async tratar(acao: AcaoDoBotaoDosPrazos, e: EscopoDoMister, quem: QuemTocou, fazer: () => Promise<true>): Promise<true> {
    try {
      // No WhatsApp, o que mostra ou muda algo espera o PIN da sessão, quando a empresa o usa. A tela já é a pessoa dentro do Regem.
      if (quem.wamid && !NAO_ESPERAM_O_PIN.includes(acao) && (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone))) return true;
      return await fazer();
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) {
        const r = err.getResponse() as any;
        return this.falarE(quem.telefone, `Não deu: ${motivoDaRecusaDosPrazos(typeof r === 'string' ? { message: r } : r)}.`);
      }
      this.logger.error(`o botão ${acao} dos prazos da equipe não foi tratado — ${codigoDoErro(err)}`, pilhaSemOsDados(err));
      return this.falarE(quem.telefone, D.falhou);
    }
  }

  /** `situacao`: a que o aviso contou. A mesma linha pode já falar de outra (outro período, outro afastamento), e o botão antigo não vale nela. */
  private async doPrazo(s: ServicosDosPrazos, chave: ChaveDaAcao, linha: string, situacao: string | null, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    const { telefone } = quem;
    const u = pessoaDosPrazos(e);
    const loja = lojaDeQuemPede(e);
    if (situacao !== null && (await s.prazos.chaveDeAgora(u, loja, linha)) !== situacao) return this.falarE(telefone, SAIU_DOS_PRAZOS);
    const [g] = await this.prazos.comOBotao(s, e, [linha], { chave, tipos: null });
    if (!g) return this.falarE(telefone, SAIU_DOS_PRAZOS);
    const dona = await this.prazos.aDona(s, e, linha);
    if (chave === 'escolher_data') return this.falarE(telefone, mensagemDosDias(await s.ferias.ver(u, loja, dona.id, {})));

    const acao = acaoDoBotao(chave);
    const campo = g.acoes.find((a) => a.chave === chave)!.dialogo?.dia;
    if (campo && !campo.valor) return this.falarE(telefone, emQueDia(deFora(primeiroNome(dona.nome))));
    const pronta = await this.prazos.doBotao(s, e, acao, g, chave, null, dona);
    // Nada a escolher nem a mandar: o toque já é a confirmação que a tela pediria.
    if (acao === 'prazo_anotar' && !campo && !('erro' in pronta)) {
      const pedido = uuidDeChave('mister:toque', quem.wamid ?? randomUUID(), linha, chave);
      const r = await this.prazos.fazer(s, e, acao, pronta.parametros, pedido);
      return this.falarE(telefone, r.desfaz ? `${r.texto} ${D.desfazer}` : r.texto);
    }
    return this.pedir(e, acao, pronta, telefone);
  }

  /** "Ver as partes" e "Fechar com o PIN". A conta é a de agora: se algo mudou, a mensagem já mostra. */
  private async daGorjeta(s: ServicosDosPrazos, acao: AcaoDoBotaoDosPrazos, a: any, e: EscopoDoMister, telefone: string): Promise<true> {
    const { loja, mes } = a.dados;
    if (acao === 'fechar') return this.pedir(e, 'gorjeta_fechar', await this.prazos.aGorjeta(s, e, loja, mes), telefone);
    if (acao !== 'partes') return this.falarE(telefone, SAIU_DOS_PRAZOS);
    const v = await s.gorjeta.ver(pessoaDosPrazos(e), loja, { mes });
    const fechar: Botao[] = v.loja?.fechar ? [{ id: `${PREFIXO_DOS_PRAZOS}fechar:${a.id}`, titulo: 'Fechar com o PIN' }] : [];
    return this.falarE(telefone, mensagemDasPartes(v, CABE_COM_BOTOES), undefined, fechar);
  }

  /** A pergunta com os botões, ou o link do PIN. Nada fica gravado antes da resposta. */
  private async pedir(e: EscopoDoMister, acao: AcaoDosPrazos, pronta: PreparadaDosPrazos | NaoDeu, telefone: string): Promise<true> {
    if ('erro' in pronta) return this.falarE(telefone, pronta.erro);
    if (await this.prazos.faltaOPin(e, acao)) return this.falarE(telefone, D.semPin);
    const p = await gravarPedidoDosPrazos(this.propostas, e, acao, pronta);
    if (!p) return this.falarE(telefone, T.emAndamento);
    const { nivel, prazoMin } = DEFINICOES_DOS_PRAZOS[acao];
    if (nivel === 'pin') {
      await this.propostas.enviarLink(p.id, e.colaboradorId, telefone, TEXTOS_DAS_ACOES.linkDaAcao(pronta.resumo, horaNoFuso(new Date(p.venceEm))));
      return true;
    }
    return this.falarE(telefone, perguntaDosPrazos(pronta.resumo, prazoMin), undefined, botoesDoPedidoDosPrazos({ id: p.id, parametros: pronta.parametros }));
  }

  /** "Me lembra amanhã": este aviso fica calado para esta pessoa até lá; se continuar em aberto, ele volta. */
  private async amanha(a: any, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    if (!this.preferencia) return this.falarE(quem.telefone, D.falhou);
    const hoje = hojeISO();
    const v = quandoVoltarNosPrazos(hoje);
    const [l] = linhas(await this.db.execute(sql`select to_char(${instanteDe(`${v.dia}T${v.hhmm}:00`)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em`));
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: new Date(l.em) });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: quem.wamid ? 'whatsapp' : 'tela', assunto: a.tipo, ref: a.id });
    return this.falarE(quem.telefone, fraseDaVolta(v, hoje));
  }

  // ─── O comprovante da rescisão ─────────────────────────────────────────────

  /**
   * O arquivo que chega enquanto a conversa espera o comprovante de uma rescisão vira a pergunta "é este?". Outro que chegue antes do "Guardar"
   * toma o lugar dele. `visto`: o que a leitura da foto achou; nulo: ninguém leu. Devolve nulo quando não é com ele. Nunca lança.
   */
  async oComprovante(quem: QuemMandou, arquivo: ArquivoQueChegou, visto: OQueViu | null): Promise<RespostaDoLeitor> {
    const s = servicosDosPrazos(this.moduleRef);
    if (!s || quem.nivel !== 'presidente' || (visto && !pareceComprovante(visto))) return null;
    try {
      const e = await this.ferramentas.escopo(quem.tenantId, quem.colaboradorId, quem.telefone);
      if (!e || e.nivel !== 'presidente') return null;
      const [espera] = await this.prazos.abertas(e, sql`procedimento = 'rescisao_paga'`);
      if (!espera) return null;
      const { linha, dia, quem: nome } = espera.parametros;
      // O pagamento já foi anotado pela tela: o arquivo segue como qualquer outro.
      const [g] = await this.prazos.comOBotao(s, e, [linha], { chave: 'paguei', tipos: null });
      if (!g) return null;
      const bytes = arquivo.buffer ?? (await this.numero.baixarMidia(arquivo.id).catch(() => null))?.buffer;
      if (!bytes?.length) return await this.respondi(quem.telefone, D.arquivoFalhou);
      const mime = bytes.length <= MAX_BYTES_DA_MIDIA ? mimeDoPapel(bytes) : null;
      if (!mime) return await this.respondi(quem.telefone, D.arquivoRuim);
      const dona = await this.prazos.aDona(s, e, linha);
      const pedido = pedidoComOComprovante({
        linha, quem: nome, dia, hoje: dona.hoje, versao: g.versao, midia: arquivo.id, hash: sha256(bytes), nome: nomeDoArquivoDoPapel('comprovante', mime),
      });
      await this.pedir(e, 'rescisao_paga', { ...pedido, unidadeId: dona.loja }, quem.telefone);
      // O que a própria pessoa escreveu junto ("foi ontem") ainda vai à IA.
      return arquivo.legenda?.trim() && !arquivo.encaminhada ? notaDoComprovante(nome) : 'tratada';
    } catch (err) {
      this.logger.error(`o comprovante que chegou na conversa não andou — ${codigoDoErro(err)}`, pilhaSemOsDados(err));
      return this.respondi(quem.telefone, D.arquivoFalhou);
    }
  }

  private async respondi(telefone: string, texto: string): Promise<'tratada'> {
    await this.falarE(telefone, texto);
    return 'tratada';
  }

  // ─── Miúdos ────────────────────────────────────────────────────────────────

  /** O servidor ainda sem a tabela do Mister: o botão é tratado como de outro. */
  private async oAviso(id: string, empresas: readonly string[]): Promise<any> {
    try {
      const [a] = linhas(await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", tipo, chave, situacao, dados from mister_aviso
         where id = ${id}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`));
      return a ?? null;
    } catch (err) {
      if (semTabela(err)) return null;
      throw err;
    }
  }

  private async falarE(telefone: string, texto: string, link?: { titulo: string; url: string }, botoes?: Botao[]): Promise<true> {
    const m: Resposta = { texto, ...(link ? { link } : {}), ...(botoes?.length ? { botoes } : {}) };
    try {
      await this.numero.enviar(telefone, m);
    } catch (err) {
      this.logger.warn(`a resposta do botão dos prazos da equipe não saiu — ${semOsDados(err)}`);
    }
    return true;
  }
}

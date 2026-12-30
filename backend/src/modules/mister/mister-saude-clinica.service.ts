import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import type { ExameNaConversa, SaudePeloMisterService } from '../saude-trabalho/saude-pelo-mister.service';
import { semAcessoASaude, TEXTOS_DA_SAUDE_NO_MISTER, veASaude } from './mister-acoes-saude';
import { lerEnviar } from './mister-compras';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { codigoDe, linhas, mensagemDe, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';
import {
  exameMostrado, fuiEuQuePedi, mensagemDoExame, oExameDito, PRAZO_DA_FRASE_MIN, PROCEDIMENTO_DO_EXAME, prontaParaIr, propostaDoExame, TEXTOS_DO_EXAME as T, type PropostaDoExame,
} from './mister-saude-clinica';
import { lojaDaConversa, servicoDaSaude } from './mister-saude.service';
import type { Resposta } from './mister.regras';

// O EXAME NA CLÍNICA PELO MISTER (fase SS4; as regras e as frases em `mister-saude-clinica.ts`). A IA prepara, o Regem mostra a mensagem inteira e a pessoa
// digita "enviar 12". A frase é lida pelo código, antes da IA, e vale para a mensagem que ela viu: mudou alguma coisa, ela vê de novo.

type Vinculo = QuemTocou['vinculos'][number];
type Guardada = { id: string; situacao: string; vale: boolean; parametros: PropostaDoExame };
export type Mostrada = { texto: string; memoria: string; chave: string };

const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });

@Injectable()
export class MisterSaudeClinicaService implements OnModuleInit {
  private readonly logger = new Logger('MisterSaudeClinica');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly auditoria?: AuditoriaService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly entrada?: MisterEntradaService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarEnviar('saude', (texto, quem) => this.enviar(texto, quem));
    this.ferramentas.registrarExameNaClinica((e, en, loja) => this.pedir(e, en, loja));
  }

  // ─── O que a IA chama ──────────────────────────────────────────────────────

  /** `pedir_exame_a_clinica`: a mensagem, para a pessoa conferir. Nada sai daqui. */
  async pedir(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }, agora = new Date()): Promise<ResultadoDaFerramenta> {
    const area = servicoDaSaude(this.moduleRef);
    if (!area) return recusa(TEXTOS_DA_SAUDE_NO_MISTER.indisponivel);
    if (e.pinPendente) return recusa(SESSAO_PEDE_PIN);
    if (!veASaude(e)) return semAcessoASaude();
    try {
      const unidade = lojaDaConversa(e, loja);
      const x = await area.pedirExame(aPessoa(e), unidade, ...oExameDito(en), agora);
      if ('erro' in x) return recusa(x.erro);
      const mensagem = await this.mostrar(e, unidade, x, null);
      return mensagem ? { ok: true, dados: exameMostrado(x), mensagens: [mensagem] } : recusa(T.emAndamento);
    } catch (err) {
      this.logger.error(`o pedido de exame não foi preparado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(TEXTOS_DA_SAUDE_NO_MISTER.naoPreparei);
    }
  }

  /** Guarda o que a pessoa vai ver e devolve a mensagem. `antes`: por que ela está vendo de novo. Uma por pessoa: a nova troca a que esperava. */
  async mostrar(e: Pick<EscopoDoMister, 'tenantId' | 'colaboradorId' | 'nivel'>, unidade: string | null, x: ExameNaConversa, antes: string | null): Promise<Mostrada | null> {
    const loja = unidade && unidade !== NIL_UUID ? unidade : null;
    const chave = uuidDeChave('mister:exame:', e.tenantId, ':', e.colaboradorId);
    const guardada = await this.propostas.gravarDaConversa(e.tenantId, loja, chave, PROCEDIMENTO_DO_EXAME, 'botao', { ...propostaDoExame(e, loja, x) }, PRAZO_DA_FRASE_MIN);
    return guardada && mensagemDoExame(x, x.pedido.pessoas.length, antes);
  }

  /** "Pedir o horário", no botão de um aviso: a mensagem à clínica chega para conferir. A recusa do serviço sobe. Nulo: ela já saiu. */
  async pedirPeloAviso(e: EscopoDoMister, loja: string, pessoas: readonly string[], quem: QuemTocou, agora = new Date()): Promise<Resposta | null> {
    const area = servicoDaSaude(this.moduleRef);
    if (!area) return { texto: T.desligado };
    return this.mostrarDeNovo(area, e, loja, pessoas, '', null, quem.vinculos.find((v) => v.tenantId === e.tenantId)!, quem, agora);
  }

  // ─── "Enviar 12", digitado ─────────────────────────────────────────────────

  /** A frase digitada, antes da IA e das compras. Falso: ela não responde à mensagem da clínica, e segue o caminho de sempre. */
  async enviar(textoDela: string, quem: QuemTocou, agora = new Date()): Promise<boolean> {
    const numeros = lerEnviar(textoDela);
    const [v] = quem.vinculos;
    if (numeros?.length !== 1 || !v || !fuiEuQuePedi(await this.oQuePediParaDigitar(v), numeros[0])) return false;
    let resposta: Resposta | null;
    try {
      resposta = await this.aoEnviar(numeros[0], v, quem, agora);
    } catch (err) {
      if (!(err instanceof HttpException)) this.logger.error(`o "enviar" do exame falhou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      resposta = { texto: err instanceof HttpException ? mensagemDe(err) : T.falhou };
    }
    if (resposta) await this.dizer(quem.telefone, resposta);
    return true;
  }

  /** Nulo: a resposta já saiu (o link do PIN, a mensagem mostrada de novo). */
  private async aoEnviar(numero: number, v: Vinculo, quem: QuemTocou, agora: Date): Promise<Resposta | null> {
    const area = servicoDaSaude(this.moduleRef);
    if (!area) return { texto: T.desligado };
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || !veASaude(e)) return { texto: T.semAcesso };
    const p = await this.aQueMostrei(v, numero);
    if (!p) return { texto: T.naoAchei };
    // No WhatsApp, espera o PIN da sessão. A tela já é a pessoa dentro do Regem.
    if (quem.wamid && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return null;

    const { pedido, frase } = p.parametros;
    const unidade = p.parametros.loja ?? lojaDaConversa(e, { atual: null, nome: '' });
    // A que já foi abre de novo com o mesmo texto: quem fechou o WhatsApp sem apertar enviar não perde a mensagem.
    if (p.situacao !== 'feita' && !p.vale) return this.mostrarDeNovo(area, e, unidade, pedido.pessoas, pedido.dia, T.confira, v, quem, agora);
    try {
      const mandado = await area.mandarExame(aPessoa(e), unidade, pedido, frase, p.id, agora);
      if (p.situacao !== 'feita') await this.fechar(p.id, e, mandado.feito, quem);
      return prontaParaIr(mandado, numero);
    } catch (err) {
      if (codigoDe(err) !== 'PEDIDO_MUDOU') throw err;
      return this.mostrarDeNovo(area, e, unidade, pedido.pessoas, pedido.dia, T.mudou, v, quem, agora);
    }
  }

  private async mostrarDeNovo(
    area: SaudePeloMisterService, e: EscopoDoMister, unidade: string | null, pessoas: readonly string[], dia: string, antes: string | null, v: Vinculo, quem: QuemTocou, agora: Date,
  ): Promise<Resposta | null> {
    const x = await area.pedirExameDe(aPessoa(e), unidade, pessoas, dia, agora);
    if ('erro' in x) return { texto: x.erro };
    const m = await this.mostrar(e, unidade, x, antes);
    if (!m) return { texto: T.naoAchei };
    await this.numero.enviar(quem.telefone, { texto: m.texto }, { tenantId: v.tenantId, unidadeId: v.unidadeId, colaboradorId: v.colaboradorId, tipo: 'resposta', texto: m.memoria });
    return null;
  }

  /** A mensagem mais nova com este número que esta pessoa viu, no dia. */
  private async aQueMostrei(v: Vinculo, numero: number): Promise<Guardada | null> {
    const [p] = linhas(
      await this.db.execute(sql`
        select id::text as id, situacao, (situacao = 'proposta' and vence_em > now()) as vale, parametros
          from mister_proposta
         where tenant_id = ${v.tenantId}::uuid and procedimento = ${PROCEDIMENTO_DO_EXAME} and parametros ->> 'colaboradorId' = ${v.colaboradorId}
           and parametros ->> 'numero' = ${String(numero)} and criada_em > now() - interval '24 hours'
         order by criada_em desc, id limit 1`),
    ) as Guardada[];
    return p?.parametros?.pedido ? p : null;
  }

  /** A frase é a confirmação de quem viu a mensagem. O pedido em si, e quem o fez, a saúde e segurança já anotou. */
  private async fechar(id: string, e: EscopoDoMister, resultado: string, { telefone, wamid }: QuemTocou): Promise<void> {
    const final = telefone.slice(-4);
    try {
      await this.db.execute(sql`
        update mister_proposta
           set situacao = 'feita', respondida_em = now(), autorizada_por = ${e.colaboradorId}::uuid, telefone_final = ${final}, concluida_em = now(), resultado = ${resultado}
         where id = ${id}::uuid and tenant_id = ${e.tenantId}::uuid and procedimento = ${PROCEDIMENTO_DO_EXAME} and situacao = 'proposta'`);
      await this.auditoria?.registrar({
        tenantId: e.tenantId, atorId: e.colaboradorId, atorPerfil: e.nivel, tipo: 'mister', acao: 'mister_proposta_feita', entidadeTipo: 'mister_proposta', entidadeId: id,
        detalhe: { procedimento: PROCEDIMENTO_DO_EXAME, final, pela: 'frase' }, origem: wamid ? 'whatsapp' : 'tela',
      });
    } catch (err) {
      // O pedido está anotado: a pessoa recebe a mensagem para mandar, e a mesma frase de novo devolve a mesma.
      this.logger.warn(`a proposta ${id} não foi fechada (${codigoDoErro(err)})`);
    }
  }

  /** O que o Mister disse a esta pessoa com a palavra "enviar", no WhatsApp e na tela, da mais nova para a mais antiga. */
  private async oQuePediParaDigitar(v: Vinculo): Promise<string[]> {
    return linhas(
      await this.db.execute(sql`
        select texto from (
          select texto, enviada_em as em from mister_enviada
           where tenant_id = ${v.tenantId}::uuid and colaborador_id = ${v.colaboradorId}::uuid and enviada_em > now() - interval '24 hours' and texto ~* '\\menviar\\M'
          union all
          select texto, em from mister_tela
           where tenant_id = ${v.tenantId}::uuid and colaborador_id = ${v.colaboradorId}::uuid and de = 'mister' and em > now() - interval '24 hours' and texto ~* '\\menviar\\M') x
         order by em desc limit 20`),
    ).map((l) => String(l.texto ?? ''));
  }

  private async dizer(telefone: string, resposta: Resposta): Promise<void> {
    try {
      await this.numero.enviar(telefone, resposta);
    } catch (err) {
      this.logger.warn(`a resposta do pedido de exame não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
  }
}

import { HttpException, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { campanhasComTeto } from '../../common/campanhas-com-teto';
import { uuidDeChave } from '../../common/id-deterministico';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import { CampanhasPeloMisterService } from '../campanhas-com-teto/campanhas-pelo-mister.service';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { minuscula } from '../cozinha/cozinha-contas';
import { codigoDoErro } from '../governo/governo.comum';
import { aFraseDaRecusa } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { AvisoDaEscolhaService } from '../vagas-em-ordem/aviso-da-escolha.service';
import { lerPerguntaDasVagas, osConvitesQueSairam, textoGuardado } from '../vagas-em-ordem/vagas-na-conversa';
import { VagasPeloMisterService } from '../vagas-em-ordem/vagas-pelo-mister.service';
import {
  type AcaoDeCampanhaOuVaga, cabeNaMensagem, campanhaPreparada, conviteDaVaga, type PropostaDeCampanhaOuVaga, recusaDaLei, textoDaVagaPreparado, TEXTOS_DE_CAMPANHA_E_VAGA as T, veAsVagas, viroUmaProposta,
} from './mister-acoes-campanhas-vagas';
import { respostaDaManutencao as aResposta } from './mister-acoes-manutencao';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { comMotivo, MOTIVO_DO_PIN, type MotivoDaFerramenta, motivoDoPerfil } from './mister-motivo';
import { lojaDaConversa } from './mister-saude.service';

type Loja = { atual: string | null; nome: string };
type Feita = { feita: boolean; texto: string };
type NaoDeu = { erro: string; motivo?: MotivoDaFerramenta };
type Dados = Record<string, unknown>;

const nao = (texto: string): Feita => ({ feita: false, texto });
const objeto = (v: unknown): Dados => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Dados) : {});
const dito = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * AS VAGAS EM ORDEM PELO MISTER, E O QUE SE FAZ COM UM TOQUE NELAS E NAS CAMPANHAS (CV5; as frases em `mister-acoes-campanhas-vagas.ts` e, do lado das áreas,
 * em `vagas-em-ordem/vagas-na-conversa.ts` e `campanhas-com-teto/campanhas-na-conversa.ts`). `vagas_em_ordem` responde com o que a tela mostra a esta pessoa.
 * Escrever uma campanha, convidar e trocar o texto de uma vaga passam pelos serviços das telas, depois do botão. Mandar uma campanha é do
 * `MisterCampanhasService`, com a frase digitada e o PIN.
 */
@Injectable()
export class MisterVagasService implements OnModuleInit {
  private readonly logger = new Logger('MisterVagas');

  constructor(
    private readonly ferramentas: MisterFerramentasService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarVagas((e, en, loja) => this.consultar(e, en, loja));
  }

  /** Achadas na hora: os módulos das áreas são só da nuvem (ERR-321). Nulo: desligada aqui, ou sem o módulo. */
  private achar<S>(classe: new (...args: never[]) => S): S | null {
    try {
      return this.moduleRef?.get<S>(classe as never, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }
  private vagas = (): VagasPeloMisterService | null => (vagasEmOrdem() ? this.achar(VagasPeloMisterService) : null);
  private campanhas = (): CampanhasPeloMisterService | null => (campanhasComTeto() ? this.achar(CampanhasPeloMisterService) : null);

  /** `vagas_em_ordem`: as vagas abertas e as fichas na ordem da tela. Só lê. */
  async consultar(e: EscopoDoMister, en: Dados, loja: Loja): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const area = this.vagas();
    if (!area) return recusa(T.vagasIndisponiveis);
    if (!veAsVagas(e)) return comMotivo(T.vagasSemAcesso, motivoDoPerfil('o presidente, ou um gerente com essa permissão no perfil'));
    if (e.pinPendente) return recusa(SESSAO_PEDE_PIN);
    try {
      return aResposta(await area.consultar(aPessoa(e), lojaDaConversa(e, loja), lerPerguntaDasVagas(en)));
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return recusa(aFraseDaRecusa(err));
      this.logger.error(`as vagas em ordem não responderam (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(T.naoLi);
    }
  }

  /** O que a pessoa pediu, conferido com a tela de agora, sem gravar nada. */
  async preparar(e: EscopoDoMister, acao: AcaoDeCampanhaOuVaga, en: Dados, loja: Loja): Promise<PropostaDeCampanhaOuVaga | NaoDeu> {
    if (e.pinPendente) return { erro: T.pedeOPin, motivo: MOTIVO_DO_PIN };
    try {
      const r = await this.oQueVaiFazer(e, acao, en, loja);
      return 'erro' in r || cabeNaMensagem(acao, r.resumo) ? r : { erro: T.comprido };
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return { erro: aFraseDaRecusa(err) };
      this.logger.error(`${acao} não foi preparada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return { erro: T.naoPreparei(acao) };
    }
  }

  private async oQueVaiFazer(e: EscopoDoMister, acao: AcaoDeCampanhaOuVaga, en: Dados, loja: Loja): Promise<PropostaDeCampanhaOuVaga | NaoDeu> {
    const [u, unidade] = [aPessoa(e), lojaDaConversa(e, loja)];
    if (acao === 'escrever_campanha') {
      const area = this.campanhas();
      if (!area) return { erro: T.indisponivel(acao) };
      const r = await area.prepararEscrita(u, unidade, dito(en.textoDaCampanha));
      return r.que === 'erro' ? { erro: recusaDaLei(r.dados) } : campanhaPreparada(r.campanha);
    }
    const area = this.vagas();
    if (!area) return { erro: T.indisponivel(acao) };
    const d = objeto(en.daVaga);
    const vaga = dito(d.qualVaga);
    if (acao === 'usar_texto_da_vaga') {
      const r = await area.prepararTexto(u, unidade, { vaga, texto: dito(d.textoDaVaga) });
      return r.que === 'erro' ? { erro: recusaDaLei(r.dados) } : textoDaVagaPreparado(r.texto);
    }
    const quem = Array.isArray(d.quemConvidar) ? d.quemConvidar.map(dito).filter(Boolean) : [];
    const r = await area.prepararConvite(u, unidade, { vaga, quem, mensagem: dito(d.mensagemDoConvite) || undefined });
    return r.que === 'erro' ? { erro: recusaDaLei(r.dados) } : conviteDaVaga(r.convite);
  }

  /** O que a mensagem mostrou, pelo serviço da tela, que confere tudo de novo. A recusa volta com o motivo dele (V131). */
  async executar(p: { id: string; procedimento: string; parametros: unknown; unidadeId?: string | null; respondidaEm?: unknown }, e: EscopoDoMister): Promise<Feita> {
    const acao = p.procedimento as AcaoDeCampanhaOuVaga;
    const { fazer } = (p.parametros ?? {}) as { fazer?: Dados };
    if (!fazer) return nao(T.venceu);
    const u = aPessoa(e);
    const loja = p.unidadeId ?? null;
    // Cada toque é um pedido: a mesma proposta, de outra hora, é a mesma linha.
    const pedido = uuidDeChave('mister:campanha-vaga:', p.id, ':', p.respondidaEm ? new Date(p.respondidaEm as string).toISOString() : '');
    try {
      if (acao === 'escrever_campanha') {
        const area = this.campanhas();
        if (!area) return nao(T.desligado);
        const { numero } = await area.escrever(u, loja, { pedido, texto: dito(fazer.texto) });
        return { feita: true, texto: viroUmaProposta(numero, e.nivel === 'presidente') };
      }
      const area = this.vagas();
      if (!area) return nao(T.desligado);
      const vagaId = dito(fazer.vagaId);
      if (acao === 'usar_texto_da_vaga') {
        await area.guardarTexto(u, loja, vagaId, { versao: Number(fazer.versao), texto: dito(fazer.texto) });
        return { feita: true, texto: textoGuardado(dito(fazer.vaga)) };
      }
      const r = await area.convidar(u, loja, vagaId, { pedido, candidatoIds: (fazer.candidatoIds as string[]) ?? [], mensagem: dito(fazer.mensagem) });
      const texto = osConvitesQueSairam(r, (await this.achar(AvisoDaEscolhaService)?.chegaA(u, vagaId)) ?? false);
      return r.convites.length ? { feita: true, texto } : nao(minuscula(texto));
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return nao(minuscula(aFraseDaRecusa(err)));
      this.logger.error(`a proposta ${p.id} (${acao}) não se confirmou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(T.falhou(acao));
    }
  }
}

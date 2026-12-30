import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { RECURSO_DA_LEITURA_DA_GUIA } from '../../common/agenda-obrigacoes';
import { hojeISO } from '../../common/data';
import { leiturasDeMidiaHoje } from '../../common/leituras-de-midia';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { tipoPelosBytes } from '../admissao/arquivo-da-admissao';
import { AGENTE_DAS_FOTOS } from '../agentes/agentes.regras';
import { AgentesService } from '../agentes/agentes.service';
import { exigirPresidente, quemFaz } from '../contas-a-pagar/contas.comum';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { FalhaDaIa, IaEmpresaService } from '../ia/ia-empresa.service';
import { MidiaService, type UploadedFileLike } from '../midia/midia.service';
import { TETOS } from '../mister/mister-agente.regras';
import { medirOPapel } from '../vencimentos/leitor/leitura-em-passos';
import { exigirAgenda } from './agenda.comum';
import { exigirOArquivo } from './arquivo-da-agenda';
import { BaseDaAgenda } from './base-da-agenda.service';
import { LerGuiaDto } from './dto/agenda-obrigacoes.dto';
import {
  deQualObrigacao, FORMATO_DA_LEITURA, instrucoesDaLeitura, lerALeitura, MAX_PAGINAS_DA_GUIA, MAX_TOKENS_DA_LEITURA, MODELO_DA_LEITURA_DA_GUIA, NAO_E_GUIA, NOME_DO_DOCUMENTO, paginasDemais,
  PRAZO_DA_LEITURA_MS, SEM_LEITURA, type CamposDaGuia, type GuiaDoArquivo, type LeituraDoArquivo,
} from './leitura-da-guia';
import { nomeCompleto, type Obrigacao } from './obrigacao-da-agenda';

// OS ARQUIVOS DA AGENDA — ler a guia e guardar o arquivo dela (fase O2).
//
//  • LER é uma chamada à IA da empresa, pelo `IaEmpresaService` (o teto do dia em dólar, a parada do agente e o medidor moram lá). Conta como
//    leitura de mídia, com o teto do dia conferido ANTES (V129), e é do leitor de fotos: parado, não lê. O arquivo só passa pela memória, e
//    nada é gravado, nem o que foi lido. A tela e a conversa do Mister chamam a mesma `ler`.
//  • GUARDAR vem depois, com a pessoa já tendo conferido: a foto ou o PDF vai para a mídia da empresa, como as outras fotos. Assim o exame
//    mandado por engano, e o que não é guia, nunca ficam no Regem.

export type ResultadoDaLeitura = LeituraDoArquivo | { especie: 'sem_leitura'; motivo: string };

/** O que "Enviar a guia" recebe. Só a espécie `guia` traz campos; nas outras, a pessoa preenche ou fecha. */
export type GuiaLidaNaTela = {
  ok: true;
  especie: ResultadoDaLeitura['especie'];
  titulo: string;
  texto: string;
  campos: CamposDaGuia | null;
  avisos: string[];
  /** De qual obrigação ela é. Nula: a pessoa escolhe. */
  obrigacao: { id: string; nome: string; escopo: string } | null;
};

/** O prazo total de uma promessa (V106); a que chega depois é descartada sem rejeição solta (V3). */
async function dentroDoPrazo<T>(promessa: Promise<T>, ms: number): Promise<T | null> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<null>((ok) => {
    relogio = setTimeout(() => ok(null), ms);
  });
  try {
    return await Promise.race([promessa, prazo]);
  } finally {
    clearTimeout(relogio);
    promessa.catch(() => undefined);
  }
}

const POR_FALHA: Partial<Record<FalhaDaIa['motivo'], string>> = { agente_parado: SEM_LEITURA.parada, teto_atingido: SEM_LEITURA.teto, sem_chave: SEM_LEITURA.semIa };
const semLeitura = (motivo: string): ResultadoDaLeitura => ({ especie: 'sem_leitura', motivo });

@Injectable()
export class ArquivosDaAgendaService {
  private readonly logger = new Logger(ArquivosDaAgendaService.name);
  /** O prazo total (a spec encurta). */
  prazoMs = PRAZO_DA_LEITURA_MS;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDaAgenda,
    private readonly midia: MidiaService,
    @Optional() private readonly ia?: IaEmpresaService,
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  /** Guarda a foto ou o PDF da guia, do comprovante ou do recibo. `ref` é o que as outras portas recebem. */
  async guardar(user: AuthUser, arquivo: UploadedFileLike | undefined): Promise<{ ok: true; ref: string }> {
    exigirAgenda();
    exigirPresidente(user);
    const { url } = await this.midia.uploadDocumento(quemFaz(user).tenantId, exigirOArquivo(arquivo).buffer);
    return { ok: true, ref: url };
  }

  /** `conferirTeto`: a tela confere aqui o teto de leituras do dia; a conversa do Mister já conferiu o dela, que conta esta leitura também. */
  async ler(onde: { tenantId: string; unidadeId: string | null }, bytes: Buffer, o: { conferirTeto: boolean }): Promise<ResultadoDaLeitura> {
    const mime = tipoPelosBytes(bytes);
    if (!mime) return semLeitura(SEM_LEITURA.tipo);
    // Sem IA e sem gastar: o exame para pelo título do PDF, e o PDF comprido não é guia. O que não abre aqui segue: a IA pode conseguir.
    const medido = medirOPapel(bytes, mime);
    if (medido.saude) return { especie: 'saude' };
    if (medido.paginas > MAX_PAGINAS_DA_GUIA) return semLeitura(paginasDemais(medido.paginas));
    if (!this.ia) return semLeitura(SEM_LEITURA.semIa);
    if (await this.agentes?.parado(AGENTE_DAS_FOTOS, onde)) return semLeitura(SEM_LEITURA.parada);
    if (o.conferirTeto && (await leiturasDeMidiaHoje(this.db, onde.tenantId)) >= TETOS.leiturasDeMidiaPorEmpresaNoDia) return semLeitura(SEM_LEITURA.teto);
    if (!(await this.ia.temAcesso(onde.tenantId))) return semLeitura(SEM_LEITURA.semIa);
    const source = { type: 'base64' as const, data: bytes.toString('base64') };
    const arquivo = mime === 'application/pdf'
      ? { type: 'document' as const, source: { ...source, media_type: mime } } : { type: 'image' as const, source: { ...source, media_type: mime } };
    try {
      // O `prazoMs` do pedido já é o total, com a nova tentativa dentro (ERR-525). O relógio daqui é a rede: ninguém espera além dele.
      const r = await dentroDoPrazo(
        this.ia.pedir(onde.tenantId, {
          recurso: RECURSO_DA_LEITURA_DA_GUIA, unidadeId: onde.unidadeId, modelo: MODELO_DA_LEITURA_DA_GUIA, maxTokens: MAX_TOKENS_DA_LEITURA, system: instrucoesDaLeitura(),
          messages: [{ role: 'user', content: [arquivo, { type: 'text', text: 'Leia esta guia no formato pedido.' }] }], prazoMs: this.prazoMs, formato: FORMATO_DA_LEITURA,
        }),
        this.prazoMs,
      );
      if (!r) return semLeitura(SEM_LEITURA.demorou);
      // ERR-593: a resposta cortada pelo teto de tokens não é leitura; a recusa do modelo também não.
      const lida = r.recusou || r.parou === 'max_tokens' ? null : lerALeitura(r.texto, hojeISO());
      if (!lida) this.logger.warn(`a leitura da guia não veio inteira (parou em ${r.parou ?? 'nada'})`);
      return lida ?? semLeitura(SEM_LEITURA.falhou);
    } catch (e) {
      if (e instanceof FalhaDaIa) {
        const frase = POR_FALHA[e.motivo];
        if (!frase) this.logger.warn(`a leitura da guia não saiu (IA: ${e.motivo})`);
        return semLeitura(frase ?? SEM_LEITURA.falhou);
      }
      this.logger.error(`a leitura da guia falhou: ${String((e as Error)?.message ?? e).slice(0, 200)}`, (e as Error)?.stack);
      return semLeitura(SEM_LEITURA.falhou);
    }
  }

  /** "Enviar a guia", na tela: os campos preenchidos e de qual obrigação ela é. Quem guarda é o `POST /guias`, depois de a pessoa conferir. */
  async paraATela(user: AuthUser, unidade: string | null, corpo: unknown, arquivo: UploadedFileLike | undefined): Promise<GuiaLidaNaTela> {
    exigirAgenda();
    exigirPresidente(user);
    const { obrigacaoId } = lerPelaPorta(LerGuiaDto, corpo ?? {});
    const { buffer } = exigirOArquivo(arquivo);
    return this.mostrar(user, unidade, await this.ler({ tenantId: quemFaz(user).tenantId, unidadeId: unidade }, buffer, { conferirTeto: true }), obrigacaoId ?? null);
  }

  /** O que foi lido, já com a obrigação de agora. A guia que o escritório mandou pela página do pacote foi lida uma vez, e passa por aqui cada vez que alguém a abre. */
  async mostrar(user: AuthUser, unidade: string | null, l: ResultadoDaLeitura, obrigacaoId: string | null): Promise<GuiaLidaNaTela> {
    const vazia = { ok: true as const, especie: l.especie, campos: null, avisos: [], obrigacao: null };
    if (l.especie === 'sem_leitura') return { ...vazia, titulo: 'Preencha os campos da guia', texto: l.motivo };
    if (l.especie !== 'guia') return { ...vazia, ...NAO_E_GUIA[l.especie] };
    const { obrigacoes } = await this.base.vista(user, unidade);
    const { dela, aviso } = ondeEntra(l, obrigacoes, obrigacoes.find((o) => o.id === obrigacaoId && !o.fora) ?? null);
    return {
      ok: true, especie: 'guia', campos: l.campos, avisos: aviso ? [aviso, ...l.avisos] : l.avisos,
      titulo: l.tipo ? NOME_DO_DOCUMENTO[l.tipo] : 'Guia de outro imposto ou taxa',
      texto: 'Confira cada campo com a guia antes de seguir. O que não deu para ler ficou em branco.',
      obrigacao: dela && { id: dela.id, nome: nomeCompleto(dela), escopo: dela.escopo },
    };
  }
}

/**
 * De qual obrigação é a guia. `aberta`: a pessoa mandou de dentro da gaveta dela, e é com ela que se compara, mesmo que a guia seja de outro mês (a
 * conferência diz). Só quando a guia diz ser de outro imposto, ou de outra loja, é que a obrigação muda, e a pessoa lê o porquê.
 */
export function ondeEntra(l: GuiaDoArquivo, todas: readonly Obrigacao[], aberta: Obrigacao | null): { dela: Obrigacao | null; aviso: string | null } {
  const lida = deQualObrigacao(l.tipo, l.campos, todas);
  const qual = (o: Obrigacao): string => `${nomeCompleto(o)}${o.lojaId ? `, ${o.escopo}` : ''}`;
  if (aberta) {
    if (!l.tipo) return { dela: aberta, aviso: `Não reconheci de qual imposto ou taxa é esta guia. Você abriu: ${qual(aberta)}. Confira se é a guia certa.` };
    if (l.tipo === aberta.tipo && (!lida || lida.lugar === aberta.lugar)) return { dela: aberta, aviso: null };
    return { dela: lida, aviso: `Pelo que li, esta guia é outra: ${lida ? qual(lida) : NOME_DO_DOCUMENTO[l.tipo]}. Você abriu: ${qual(aberta)}. Confira de qual obrigação ela é.` };
  }
  if (lida) return { dela: lida, aviso: null };
  if (l.tipo === 'parcelamento')
    return { dela: null, aviso: 'A agenda não tem o parcelamento do Simples. Responda "sim" à pergunta do parcelamento, e ele aparece.' };
  return {
    dela: null,
    aviso: l.tipo ? 'A agenda não tem agora uma obrigação para esta guia. Escolha de qual ela é, ou lance em Contas a pagar.'
      : 'Não reconheci de qual imposto ou taxa é esta guia. Escolha a obrigação dela. Se não estiver na lista, lance em Contas a pagar.',
  };
}

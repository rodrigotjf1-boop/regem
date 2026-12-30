import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { SO_O_PAPEL_COM_ARQUIVO } from '../pacote-contador/papel-com-arquivo.teste-spec';
import { PontoOficialConsultaService } from '../ponto-oficial/ponto-oficial-consulta.service';
import { PontoService } from '../ponto/ponto.service';
import { as, BancoDaGorjeta, WhatsappDeMentira } from '../prazos-pessoas/gorjeta/banco-da-gorjeta.teste-spec';
import { GorjetaEnvioService } from '../prazos-pessoas/gorjeta/gorjeta-envio.service';
import { GorjetaService } from '../prazos-pessoas/gorjeta/gorjeta.service';
import { PrazosPessoasAcoesService } from '../prazos-pessoas/prazos-pessoas-acoes.service';
import { PrazosPessoasFeriasService } from '../prazos-pessoas/prazos-pessoas-ferias.service';
import { PrazosPessoasLicencaService } from '../prazos-pessoas/prazos-pessoas-licenca.service';
import { PrazosPessoasPinService } from '../prazos-pessoas/prazos-pessoas-pin.service';
import { PrazosPessoasRecadoService } from '../prazos-pessoas/prazos-pessoas-recado.service';
import { PrazosPessoasSaidaService } from '../prazos-pessoas/prazos-pessoas-saida.service';
import { PrazosPessoasService } from '../prazos-pessoas/prazos-pessoas.service';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { situacoesDaSaude, type MemoriaDaSaude } from './mister-avisos-saude.leitura';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterPrazosAvisosService } from './mister-prazos-avisos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS — os prazos das pessoas e a gorjeta do mês no Mister (fase D5), com o banco de verdade: o da gorjeta, com as tabelas do Mister e
// as da saúde e segurança por cima. Os serviços são os de verdade; de mentira, só o WhatsApp (guarda o que sairia) e o relógio.

const POR_CIMA = [
  '215_whatsapp_mensagem', '342_robo_pausa_e_config', '415_ia_por_empresa', '417_mister_numero_e_entrada', '418_mister_perguntas', '424_mister_avaliacao',
  '428_mister_proposta', '433_mister_proposta_link', '439_mister_documento', '440_mister_conversa_config', '446_mister_aviso_valores',
  '472_mister_regra', '476_mister_sessao_pin', '478_mister_padrao', '484_mister_aparelho', '507_mister_pin_falado', '518_mister_documento_codigo_unico',
  '590_convocacao', '592_mister_diario', '595_mister_para_voce', '607_uniforme_da_loja', '631_pacote_do_contador', '632_saude_e_seguranca',
  '642_saude_loja_e_acidente',
];
/** O que é da empresa; o que é da pessoa sai com ela. */
const DAQUI = [
  'mister_proposta', 'mister_documento', 'mister_aviso', 'mister_mensagem', 'mister_conversa', 'mister_conversa_config', 'mister_vinculo', 'sst_ajuste', 'sst_funcao_grupo',
];

export class BancoDosPrazosNoMister extends BancoDaGorjeta {
  override async montar(): Promise<void> {
    await super.montar();
    for (const nome of POR_CIMA) await this.aplicar(nome);
    await this.aplicarTexto(SO_O_PAPEL_COM_ARQUIVO); // o papel avulso de hoje leva arquivo (644)
  }
  override async limpar(): Promise<void> {
    await this.esvaziar(DAQUI);
    await super.limpar();
  }
}

export type Botao = { id: string; titulo: string };
/** O que o Mister diria no WhatsApp de alguém. */
export interface Dita {
  /** Quem é, no teste. */
  quem: string;
  texto: string;
  botoes?: Botao[];
  link?: { titulo: string; url: string };
  /** Fora das 24 horas da Meta, vai o modelo com estes pedaços. */
  modelo?: string;
}
export const titulos = (d: { botoes?: readonly Botao[] } | undefined): string[] => (d?.botoes ?? []).map((b) => b.titulo);

/** O Mister sobre este banco. */
export class MisterDosPrazos {
  /** Desde a última volta, e desde o começo do teste. */
  readonly ditas: Dita[] = [];
  readonly todas: Dita[] = [];
  auditoria!: AuditoriaService;
  prazos!: PrazosPessoasService;
  acoesDaTela!: PrazosPessoasAcoesService;
  gorjeta!: GorjetaService;
  config!: MisterAvisosConfigService;
  fonte!: MisterPrazosAvisosService;
  avisos!: MisterAvisosService;
  /** A saúde e segurança avisa na mesma volta. */
  comASaude = false;
  private memoriaDaSaude: MemoriaDaSaude = new Map();
  /** Do telefone a quem ele é no teste, e de cada pessoa ao telefone dela. */
  private readonly quemE = new Map<string, string>();
  private readonly telefones = new Map<string, string>();
  private carimbados: string[] = [];
  /** O que a tela tem, para quem procura pelo Nest. */
  private servicos = new Map<unknown, unknown>();
  /** Os arquivos que o WhatsApp ainda guarda. */
  readonly midias = new Map<string, Buffer>();

  constructor(readonly banco: BancoDosPrazosNoMister) {}

  readonly numero: any = {
    semJanela: async () => false,
    ler: async () => ({ ligado: true, provedor: 'oficial' }),
    enviar: async (para: string, m: Omit<Dita, 'quem'>) => this.disse(para, m),
    enviarModelo: async (para: string, modelo: any, partes: string[]) => this.disse(para, { texto: partes.join(' · '), modelo: modelo.nome }),
    baixarMidia: async (id: string) => (this.midias.has(id) ? { buffer: this.midias.get(id), mime: 'application/pdf' } : null),
  };
  private disse(para: string, m: Omit<Dita, 'quem'>): void {
    const d = { quem: this.quemE.get(para) ?? para, ...m };
    this.ditas.push(d);
    this.todas.push(d);
  }
  readonly modulos: any = { ativo: async () => true, ativoNasLojas: async (_t: string, lojas: string[]) => new Set(lojas) };
  readonly moduleRef: any = {
    get: (peca: unknown) => {
      const dele = this.servicos.get(peca);
      if (!dele) throw new Error('fora do teste');
      return dele;
    },
  };

  /** Os serviços da tela e os do Mister, sobre o banco já montado. */
  montar(): void {
    const { db } = this.banco;
    this.auditoria = new AuditoriaService(db);
    const pins = new PrazosPessoasPinService(db, this.auditoria);
    const ponto = new PontoService(db, this.auditoria, {} as any, {} as any, {} as any, {} as any);
    const envio = new GorjetaEnvioService(db, this.auditoria, new WhatsappDeMentira() as any, pins);
    this.prazos = new PrazosPessoasService(db);
    this.acoesDaTela = new PrazosPessoasAcoesService(db, this.auditoria, this.prazos, pins);
    this.gorjeta = new GorjetaService(db, this.auditoria, ponto, new PontoOficialConsultaService(db), pins, envio);
    this.servicos = new Map<unknown, unknown>([
      [PrazosPessoasService, this.prazos], [GorjetaService, this.gorjeta], [PrazosPessoasAcoesService, this.acoesDaTela],
      [PrazosPessoasFeriasService, new PrazosPessoasFeriasService(db, this.auditoria, this.prazos)],
      [PrazosPessoasLicencaService, new PrazosPessoasLicencaService(db, this.auditoria, this.prazos)],
      [PrazosPessoasSaidaService, new PrazosPessoasSaidaService(db, this.auditoria)],
      [PrazosPessoasRecadoService, new PrazosPessoasRecadoService(db, this.auditoria, this.prazos, pins)],
    ]);
    this.config = new MisterAvisosConfigService(db, this.auditoria);
    this.denovo();
  }

  /** Cada teste começa sem memória nenhuma, como o processo que acabou de subir. */
  denovo(): void {
    [this.comASaude, this.memoriaDaSaude, this.carimbados] = [false, new Map(), []];
    this.ditas.length = this.todas.length = 0;
    for (const m of [this.quemE, this.telefones, this.midias]) m.clear();
    this.comABase(this.banco.db);
  }
  /** Os avisos lidos deste banco: o de verdade, ou o que falha de propósito. */
  comABase(db: any): void {
    this.fonte = new MisterPrazosAvisosService(db, this.moduleRef);
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const daqui = this;
    class SoOsDaqui extends MisterAvisosService {
      override async situacoes(so?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
        const daSaude = daqui.comASaude ? await situacoesDaSaude(daqui.banco.db, daqui.memoriaDaSaude, (col) => sql`and ${sql.raw(col)} = ${daqui.banco.T}::uuid`, agora) : [];
        return [...(await daqui.fonte.situacoes(so, agora)), ...daSaude];
      }
    }
    this.avisos = new SoOsDaqui(this.banco.db, this.config, this.numero, this.modulos);
  }

  /** Esta pessoa ligou o WhatsApp dela ao Mister. */
  async ligar(u: AuthUser, apelido: string): Promise<AuthUser> {
    const telefone = `5521900001${String(this.quemE.size).padStart(3, '0')}`;
    this.quemE.set(telefone, apelido);
    this.telefones.set(u.colaboradorId!, telefone);
    await this.banco.novo('mister_vinculo', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId, telefone, ligado_em: '2026-01-01T12:00:00Z' });
    return u;
  }
  telefoneDe(u: AuthUser): string {
    const tel = this.telefones.get(u.colaboradorId!);
    if (!tel) throw new Error('esta pessoa não ligou o WhatsApp dela no teste');
    return tel;
  }

  /**
   * Uma volta inteira naquela hora da loja, com todos dentro das 24 horas da Meta. Devolve a primeira linha de cada mensagem, por quem a recebeu,
   * na ordem em que chegou.
   */
  async volta(dia: string, hora = '12:00'): Promise<Record<string, string[]>> {
    const { q, T, T2 } = this.banco;
    const agora = new Date(as(dia, hora));
    jest.setSystemTime(agora);
    this.ditas.length = 0;
    await q(`update mister_vinculo set ultima_entrada_em = $2 where tenant_id = any($1::uuid[])`, [[T, T2], new Date(agora.getTime() - 60_000)]);
    await this.avisos.volta([T, T2], agora);
    // O banco carimba a abertura com o relógio dele: o aviso que abriu agora passa a ter a hora desta volta.
    const novos = await q(`update mister_aviso set aberto_em = $2 where tenant_id = any($1::uuid[]) and not id = any($3::uuid[]) returning id::text as id`, [[T, T2], agora, this.carimbados]);
    this.carimbados.push(...novos.map((l) => l.id as string));
    const deQuem: Record<string, string[]> = {};
    for (const { quem, texto } of this.ditas) (deQuem[quem] ??= []).push(texto.split('\n')[0]);
    return deQuem;
  }
  /** O que ficou gravado, do mais antigo ao mais novo. */
  gravados(situacao: 'aberto' | 'resolvido' | null = 'aberto'): Promise<any[]> {
    return this.banco.q(
      `select id::text as id, tipo, chave, titulo, detalhe, dados, situacao, unidade_id::text as loja from mister_aviso where tenant_id = $1 and ($2::text is null or situacao = $2) order by aberto_em, chave`,
      [this.banco.T, situacao],
    );
  }
}

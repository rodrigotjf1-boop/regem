import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { AlertaKdsService } from '../kds/alerta-kds.service';
import { AjustesDasFotosService } from './ajustes-das-fotos.service';
import { AGORA, HOJE, onde, type BancoDaFoto, type LojaDoTeste } from './banco-da-foto.teste-spec';
import type { Resposta } from './contas-das-fotos';
import { FotoCertaService } from './foto-certa.service';
import { RelogioDaPeca } from './foto.comum';
import { FotosController } from './fotos.controller';
import { FotosRotina } from './fotos.rotina';
import { FotosService } from './fotos.service';
import { LerFotosService } from './ler-fotos.service';
import { RecadosDaFotoService } from './recados-da-foto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS das fotos com Postgres (não roda sozinho: o jest pega só `.spec.ts`): os serviços de verdade em cima do banco da peça, com o DMS
// Graph e o armazenamento de mentira. Nenhuma chamada sai daqui, e tudo é inventado.

export const SIM: Resposta = 'sim';
export const NAO: Resposta = 'nao';
export const NAO_DEU: Resposta = 'nao_da_para_ver';
export const PONTOS = ['Molho à vista', 'Queijo derretido', 'Batata até a borda'];

/** O DMS Graph que devolve o que a prova gravou, na ordem, e guarda o que lhe pediram. Ele conta a foto e grava a conta do mês, como o de verdade. */
export class GraphDeMentira {
  ligada = true;
  /** O Graph que está no ar sabe conferir pontos? */
  sabe = true;
  /** Nem responde. */
  cai = false;
  franquia = { mes: '2027-07', usados: 50, total: 500 };
  /** O que cada leitura devolve: a conferência, ou o motivo de não ter lido. Sem nada gravado, tudo igual à certa. */
  respostas: (unknown | string)[] = [];
  pedidos: any[] = [];
  perguntas = 0;
  noMeio: (() => Promise<unknown>) | null = null;
  constructor(private readonly banco: BancoDaFoto) {}

  ligacaoParaFoto = async (t: string): Promise<{ id: string; segredo: string } | null> => (this.ligada ? { id: t, segredo: 'segredo' } : null);
  marcarDesligadaPeloGraph = async (): Promise<boolean> => true;
  cliente = () => ({
    chamar: async (ferramenta: string): Promise<unknown> => {
      if (ferramenta !== 'capacidades') throw new Error('só pergunta');
      this.perguntas++;
      if (this.cai) throw new Error('fora do ar');
      return { versao: '1.10.0', ferramentas: [{ nome: 'analisar_arquivo', pode: true, limites: this.sabe ? { pontosParaConferir: 5 } : {} }], franquias: { leitura: { ...this.franquia } } };
    },
  });
  analisar = async (tenantId: string, _lig: unknown, foto: any, _prazo: number, traduzir: (d: unknown) => unknown, o: any): Promise<unknown> => {
    this.pedidos.push({ mime: foto.mime, bytes: foto.buffer.toString(), mensagemId: foto.mensagemId, prefixo: o.prefixoDaChave, extras: o.extras });
    await this.noMeio?.();
    const r = this.respostas.shift() ?? { temGente: false, pontos: o.extras.conferir.pontos.map(() => SIM) };
    if (typeof r === 'string') return o.aoFalhar(r), null;
    this.franquia.usados++;
    await this.guardarFranquia(tenantId);
    const lido = traduzir({ tipoArquivo: 'imagem', resultados: [], conferencia: r, franquia: { ...this.franquia } });
    if (!lido) o.aoFalhar('fora-do-formato');
    return lido;
  };
  /** A conta do mês, como a última leitura (de quem for) a deixou. */
  async guardarFranquia(t: string = this.banco.T): Promise<void> {
    await this.banco.q('delete from graph_ligacao where tenant_id = $1', [t]);
    await this.banco.novo('graph_ligacao', {
      tenant_id: t, segredo_cifrado: 'v1:x', prefixo: 'x', franquia_mes: this.franquia.mes, franquia_usados: this.franquia.usados, franquia_total: this.franquia.total, franquia_em: AGORA.toISOString(),
    });
  }
}

/** O armazenamento: só tem o que a prova guardou. O endereço é o da nuvem. */
export class MidiaDeMentira {
  bytes = new Map<string, Buffer>();
  cai = false;
  constructor(private readonly banco: BancoDaFoto) {}
  foto(conteudo: string = randomUUID(), t: string = this.banco.T): string {
    const url = `https://midia.exemplo.com/storage/v1/object/public/regem/${t}/${randomUUID()}.jpg`;
    this.bytes.set(url, Buffer.from(conteudo));
    return url;
  }
  abrirDaEmpresa = async (t: string, ref: string, max: number): Promise<{ buffer: Buffer; mime: string } | null> => {
    if (this.cai) throw new Error('sem rede');
    const buffer = ref.includes(t) ? this.bytes.get(ref) : undefined;
    return buffer && buffer.length <= max ? { buffer, mime: 'image/jpeg' } : null;
  };
  uploadBuffer = async (t: string, buffer: Buffer): Promise<{ url: string }> => ({ url: this.foto(buffer.toString(), t) });
}

export class AsFotos {
  readonly relogio = new RelogioDaPeca();
  readonly graph: GraphDeMentira;
  readonly midia: MidiaDeMentira;
  readonly naTela: any[] = [];
  /** A porta de verdade: tudo o que a tela pede passa por ela, com a conferência do corpo. */
  porta!: FotosController;
  rotina!: FotosRotina;
  ler!: LerFotosService;

  constructor(readonly banco: BancoDaFoto) {
    this.graph = new GraphDeMentira(banco);
    this.midia = new MidiaDeMentira(banco);
  }
  ligar(): void {
    const { db, auditoria } = this.banco;
    const eventos = new EventEmitter2();
    eventos.onAny((nome, v) => this.naTela.push([nome, v]));
    const ajustes = new AjustesDasFotosService(db, auditoria);
    const fotos = new FotosService(db, this.relogio, ajustes, auditoria);
    const recados = new RecadosDaFotoService(db, this.relogio, new AlertaKdsService(db, eventos));
    this.ler = new LerFotosService(db, this.relogio, this.graph as any, this.midia as any);
    this.rotina = new FotosRotina(db, this.relogio, this.ler, recados);
    this.porta = new FotosController(fotos, new FotoCertaService(db, this.relogio, fotos, recados, this.midia as any, auditoria), ajustes);
  }
  limpar(): void {
    this.relogio.agora = () => AGORA.getTime();
    Object.assign(this.graph, { ligada: true, sabe: true, cai: false, franquia: { mes: '2027-07', usados: 50, total: 500 }, respostas: [], pedidos: [], perguntas: 0, noMeio: null });
    this.midia.bytes.clear();
    this.midia.cai = false;
    this.naTela.length = 0;
  }
  /** Passa o tempo, em minutos. */
  passam(minutos: number): void {
    const agora = this.relogio.agora() + minutos * 60_000;
    this.relogio.agora = () => agora;
  }
  volta = (): Promise<{ lidas: number; falharam: number }> => this.rotina.umaVolta(this.banco.T);

  // ─── Pela porta ─────────────────────────────────────────────────────────────

  aba = async (u: AuthUser, loja: string | null = onde(u)): Promise<any> => this.porta.aba(u, loja, {});
  gaveta = async (u: AuthUser, id: string, loja: LojaDoTeste = this.banco.centro): Promise<any> => this.porta.uma(u, onde(u), id, { lojaId: loja.id });
  /** "A foto certa": guarda a primeira, ou troca com a versão que a tela mostrou. */
  guardar = async (u: AuthUser, tarefaId: string, o: Record<string, unknown> = {}): Promise<any> =>
    this.porta.guardar(u, onde(u), { lojaId: this.banco.centro.id, id: randomUUID(), tarefaId, nome: 'Burger da Casa', tipo: 'prato', fotoRef: this.midia.foto(), pontos: PONTOS, versao: 0, ...o });

  /** A tarefa que alguém cria de novo a cada dia, como a tela faz, já fechada com a foto. */
  async feita(titulo: string, dia = HOJE, o: { loja?: LojaDoTeste; foto?: string; marcas?: unknown[]; em?: string; por?: string | null } = {}): Promise<{ id: string; def: string; foto: string }> {
    const loja = o.loja ?? this.banco.centro;
    const def = await this.banco.tarefa(loja, titulo, { origem: 'avulsa', recorrencia_tipo: 'avulsa' });
    const foto = o.foto ?? this.midia.foto();
    return { id: await this.banco.noDia(def, loja, dia, { fotos: [foto], marcas: o.marcas, em: o.em, por: o.por }), def, foto };
  }
  conferidas = (): Promise<any[]> =>
    this.banco.q(`select f.id, f.situacao, f.respostas, f.tem_gente as gente, f.motivo, f.tentativas, f.repetida_de::text as repetida, f.foto, f.dia::text as dia from foto_conferida f where f.tenant_id = $1 order by f.dia, f.tirada_em, f.id`, [
      this.banco.T,
    ]);
}

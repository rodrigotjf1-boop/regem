import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { ModuloService } from '../modulo/modulo.service';
import { baseDoApp, MODULO_VAGAS } from '../vagas/pagina-para-o-robo';
import { VagasService } from '../vagas/vagas.service';
import { frasesParaAIa, type TrechoParaAIa } from './frase-para-ia';
import { LETRAS_DO_TEXTO, linkDoLugar, LUGARES, textoDoLugar, textoPronto, type DadosDaVaga, type Lugar } from './texto-da-vaga';
import {
  asLojasDe, ehPresidente, exigirDisponivel, lerAjustes, naoAcheiAFicha, naoAcheiAVaga, proibido, UUID, type AjustesDasVagas, type Executor, type Loja,
} from './vagas-em-ordem.comum';
import {
  aConta, asDaVaga, caminhoDas, deOndeVieram, fichasDas, horariosDas, paraChamar, vagasDas, type FichaLida, type HorarioLido, type NaOrdem, type VagaViva,
} from './vagas-em-ordem.leitura';
import {
  diaEscrito, diasEntre, esperaALoja, NOME_DA_SITUACAO, podeConvidar, quandoEscrito, type AndamentoDaFicha, type CaminhoDaVaga, type ContaDaFicha, type SituacaoNaOrdem, type Trava,
} from './vagas.contas';

export interface LugarNaTela {
  codigo: Lugar;
  nome: string;
  fichas: number;
}
export interface VagaNaTela {
  id: string;
  funcao: string;
  nome: string;
  lojaId: string;
  loja: string;
  dias: string[];
  entrada: string;
  saida: string;
  quando: string;
  abertaHa: number;
  fichas: number;
  /** Têm experiência e podem no horário inteiro. */
  prontas: number;
  chamar: Array<{ id: string; nome: string; experiencia: string }>;
  pagina: { noAr: boolean; fichas: number };
  /** As fichas da conversa pelo WhatsApp da loja. */
  conversa: number;
  lugares: LugarNaTela[];
  /** Quantas pessoas do banco de talentos podem ser avisadas desta vaga agora. */
  banco: number;
  versao: number;
}
export interface FichaNaTela {
  id: string;
  vagaId: string;
  nome: string;
  vaga: string;
  loja: string;
  experiencia: string;
  horario: string;
  situacao: SituacaoNaOrdem;
  nomeDaSituacao: string;
  nota: number;
  de: number;
  andamento: AndamentoDaFicha;
  espera: boolean;
  onde: string;
  marcada: boolean;
  podeConvidar: boolean;
}
export interface HorarioNaTela {
  id: string;
  lojaId: string;
  dia: string;
  hora: string;
  escrito: string;
  quem: { id: string; nome: string } | null;
}
export interface TelaDasVagas {
  ligada: true;
  presidente: boolean;
  hoje: string;
  lojas: Array<{ id: string; nome: string; temPagina: boolean }>;
  ajustes: AjustesDasVagas;
  vagas: VagaNaTela[];
  semHorario: Array<{ lojaId: string; loja: string; funcao: string; nome: string }>;
  /** As funções da Página de vagas que dá para abrir. */
  paraAbrir: Array<{ lojaId: string; funcao: string; nome: string }>;
  fichas: FichaNaTela[];
  horarios: HorarioNaTela[];
  /** Só o presidente vê: soma as lojas. */
  caminho: CaminhoDaVaga | null;
}

/** A ficha aberta na gaveta, com a conta linha por linha. */
export interface FichaAberta extends FichaNaTela {
  porque: ContaDaFicha['porque'];
  entraNaOrdem: boolean;
  dias: number;
  diasSemResposta: number;
  entrevista: string | null;
  escreveu: Array<{ onde: string; texto: string; marcas: TrechoParaAIa[] }>;
  pediuPessoa: boolean;
  saiuDasMensagens: boolean;
  convite: FichaLida['convite'];
  /** Por que não entra na ordem: a lei na vaga da noite, ou a idade que a Página de vagas pede. */
  trava: Pick<Trava, 'titulo' | 'texto'> | null;
  /** O recado que sai se ninguém mudar o texto. */
  resposta: string;
}

export interface TextosDaVaga {
  versao: number;
  /** O da loja, ou o pronto. */
  texto: string;
  pronto: string;
  letras: number;
  /** O texto inteiro de cada lugar. Sem o link quando a Página de vagas está desligada: ele não abriria. */
  lugares: Array<{ codigo: Lugar; nome: string; texto: string; link: string | null }>;
}

const primeiro = (nome: string): string => nome.split(/\s+/)[0];
const minuscula = (t: string): string => (/^[A-ZÀ-Ú][a-zà-ú]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);

/** O recado para quem mandou a ficha, pela situação dela nesta vaga. Não promete a vaga, e diz o motivo quando a lei ou o horário não deixam. */
export function respostaPronta({ nome, entrevista }: Pick<FichaLida, 'nome' | 'entrevista'>, vaga: VagaViva, { situacao, trava }: Pick<ContaDaFicha, 'situacao' | 'trava'>, hoje: string): string {
  const oi = `Oi, ${primeiro(nome)}.`;
  // Quem tem a conversa marcada recebe o dia dela: é o recado que falta quando o lembrete não pôde sair.
  if (entrevista && entrevista.dia >= hoje) return `${oi} A nossa conversa é ${diaEscrito(entrevista.dia)}, às ${entrevista.hora}, na ${vaga.loja.nome}. Se não puder vir, responda esta mensagem.`;
  if (entrevista) return `${oi} Agradecemos a sua conversa com a gente. Respondemos até ${diaEscrito(doisDias(hoje))}.`;
  if (trava) return `${oi} ${trava.recado}`;
  if (situacao === 'fora') return `${oi} Esta vaga é de ${minuscula(quandoEscrito(vaga))}. Se o seu horário mudar, responda aqui.`;
  return `${oi} Recebemos a sua ficha. Respondemos até ${diaEscrito(doisDias(hoje))}.`;
}
export function convitePronto(empresa: string, vaga: VagaViva, mudar = false): string {
  return mudar
    ? `Oi! Aqui é da ${empresa}. Precisamos mudar o horário da nossa conversa sobre a vaga de ${minuscula(vaga.nome)}. Escolha outro, por favor.`
    : `Oi! Aqui é da ${empresa}. Recebemos a sua ficha para a vaga de ${minuscula(vaga.nome)}. Quer conversar com a gente? Escolha um horário.`;
}

/** O que a tela Pessoas › Candidatos mostra das vagas em ordem (CV4). Só lê. */
@Injectable()
export class TelaDasVagasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly modulos: ModuloService,
    private readonly paginas: VagasService,
  ) {}

  /** As lojas que quem pede vê, só as que têm as vagas ligadas. */
  async lojas(u: AuthUser, unidade: string | null, ex: Executor = this.db): Promise<Loja[]> {
    const todas = await asLojasDe(ex, u, unidade);
    const ligadas = await this.modulos.ativoNasLojas(u.tenantId, todas.map((l) => l.id), MODULO_VAGAS);
    const lojas = todas.filter((l) => ligadas.get(l.id));
    if (!lojas.length) throw proibido('As vagas não estão ligadas nesta loja.', 'VAGAS_DESLIGADAS');
    return lojas;
  }

  /** Uma vaga aberta numa loja que quem pede vê. A de outra loja ou de outra empresa é como se não existisse. */
  async vaga(u: AuthUser, unidade: string | null, id: string): Promise<VagaViva> {
    if (!UUID.test(id)) throw naoAcheiAVaga();
    const v = (await vagasDas(this.db, u.tenantId, await this.lojas(u, unidade))).vagas.find((x) => x.id === id);
    if (!v) throw naoAcheiAVaga();
    return v;
  }

  async tela(u: AuthUser, unidade: string | null, agora = new Date()): Promise<TelaDasVagas> {
    exigirDisponivel();
    const { tenantId } = u;
    const presidente = ehPresidente(u);
    const hoje = hojeISO();
    const lojas = await this.lojas(u, unidade);
    const ajustes = await lerAjustes(this.db, tenantId);
    const [{ vagas, semHorario, fechadas }, fichas, horarios, caminho] = await Promise.all([
      vagasDas(this.db, tenantId, lojas),
      fichasDas(this.db, tenantId, lojas, hoje, ajustes.diasSemResposta),
      horariosDas(this.db, tenantId, lojas, agora),
      presidente ? caminhoDas(this.db, tenantId, lojas, hoje, agora) : null,
    ]);
    const ordens = vagas.map((v) => asDaVaga(fichas, v, ajustes.peso));
    const bancos = await this.doBanco(tenantId, vagas);
    const comPagina = new Set([...vagas.map((v) => v.loja.id), ...semHorario.map((s) => s.loja.id), ...fechadas.map((f) => f.lojaId)]);
    return {
      ligada: true, presidente, hoje, ajustes,
      lojas: lojas.map((l) => ({ id: l.id, nome: l.nome, temPagina: comPagina.has(l.id) })),
      vagas: vagas.map((v, i) => vagaNaTela(v, ordens[i], bancos.get(v.id) ?? 0, hoje)),
      semHorario: semHorario.map((s) => ({ lojaId: s.loja.id, loja: s.loja.nome, funcao: s.funcao, nome: s.nome })),
      paraAbrir: fechadas,
      fichas: vagas.flatMap((v, i) => ordens[i].map((o) => fichaNaTela(o, v))),
      horarios: horarios.map(horarioNaTela),
      caminho,
    };
  }

  async ficha(u: AuthUser, unidade: string | null, id: string, vagaId: string): Promise<FichaAberta> {
    exigirDisponivel();
    const vaga = await this.vaga(u, unidade, vagaId);
    const { ficha, conta, ajustes } = await this.fichaDaVaga(u.tenantId, vaga, id);
    return fichaAberta({ ficha, conta }, vaga, ajustes.diasSemResposta, hojeISO());
  }

  /** A ficha desta vaga, com a conta de agora. A que não é da vaga não existe para quem pergunta. */
  async fichaDaVaga(tenantId: string, vaga: VagaViva, id: string, ex: Executor = this.db): Promise<NaOrdem & { ajustes: AjustesDasVagas }> {
    if (!UUID.test(id)) throw naoAcheiAFicha();
    const ajustes = await lerAjustes(ex, tenantId);
    const [ficha] = await fichasDas(ex, tenantId, [vaga.loja], hojeISO(), ajustes.diasSemResposta, id);
    if (!ficha?.funcoes.includes(vaga.funcao)) throw naoAcheiAFicha();
    return { ficha, conta: aConta(ficha, vaga, ajustes.peso), ajustes };
  }

  /** O que o texto da vaga usa do cadastro, com o nome da empresa como a Página de vagas mostra. */
  async doTexto(tenantId: string, vaga: VagaViva): Promise<DadosDaVaga> {
    const { nome } = await this.paginas.lojaPublica(tenantId, vaga.loja.id);
    return { funcao: vaga.nome, empresa: nome, loja: vaga.loja.nome, dias: vaga.dias, entrada: vaga.entrada, saida: vaga.saida, beneficios: vaga.beneficios, texto: vaga.texto };
  }

  /** O texto pronto de cada lugar, com o link que diz de onde a ficha veio. */
  async textos(u: AuthUser, unidade: string | null, vagaId: string): Promise<TextosDaVaga> {
    exigirDisponivel();
    const vaga = await this.vaga(u, unidade, vagaId);
    const dados = await this.doTexto(u.tenantId, vaga);
    const pagina = vaga.pagina && `${baseDoApp()}/v/${vaga.pagina}`;
    return {
      versao: vaga.versao, texto: vaga.texto ?? textoPronto(dados), pronto: textoPronto(dados), letras: LETRAS_DO_TEXTO,
      lugares: LUGARES.map((l) => {
        const link = pagina ? linkDoLugar(pagina, l.codigo) : null;
        return { codigo: l.codigo, nome: l.nome, texto: textoDoLugar(dados, link), link };
      }),
    };
  }


  /** Quantas pessoas do banco de talentos receberiam o aviso de cada vaga: a mesma régua da gaveta de avisar. */
  private async doBanco(tenantId: string, vagas: readonly VagaViva[]): Promise<Map<string, number>> {
    const r = new Map<string, number>();
    for (const lojaId of new Set(vagas.map((v) => v.loja.id))) {
      const { funcoes } = await this.paginas.avisoDoBanco(tenantId, lojaId);
      for (const v of vagas.filter((x) => x.loja.id === lojaId)) r.set(v.id, funcoes.find((f) => f.codigo === v.funcao)?.dentro ?? 0);
    }
    return r;
  }
}

const doisDias = (hoje: string): string => new Date(Date.parse(`${hoje}T12:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);

export function vagaNaTela(v: VagaViva, ordem: readonly NaOrdem[], banco: number, hoje: string): VagaNaTela {
  const de = deOndeVieram(ordem);
  return {
    id: v.id, funcao: v.funcao, nome: v.nome, lojaId: v.loja.id, loja: v.loja.nome, dias: [...v.dias], entrada: v.entrada, saida: v.saida, quando: quandoEscrito(v),
    abertaHa: diasEntre(v.abertaEm, hoje), fichas: ordem.length, prontas: ordem.filter((o) => o.conta.situacao === 'ver').length,
    chamar: paraChamar(ordem).map(({ ficha, conta }) => ({ id: ficha.id, nome: ficha.nome, experiencia: conta.porque[0].resposta })),
    pagina: { noAr: !!v.pagina, fichas: de.pagina }, conversa: de.conversa, lugares: LUGARES.map((l) => ({ codigo: l.codigo, nome: l.nome, fichas: de.lugares[l.codigo] })), banco, versao: v.versao,
  };
}

export const fichaNaTela = ({ ficha: f, conta }: NaOrdem, vaga: VagaViva): FichaNaTela => ({
  id: f.id, vagaId: vaga.id, nome: f.nome, vaga: vaga.nome, loja: vaga.loja.nome, experiencia: conta.porque[0].resposta, horario: conta.horario, situacao: conta.situacao,
  nomeDaSituacao: conta.trava?.nome ?? NOME_DA_SITUACAO[conta.situacao], nota: conta.nota, de: conta.de, andamento: f.andamento, espera: esperaALoja(f.andamento), onde: f.onde, marcada: f.marcada,
  podeConvidar: podeConvidar(conta.situacao) && !f.saiuDasMensagens,
});
export const fichaAberta = ({ ficha, conta }: NaOrdem, vaga: VagaViva, diasSemResposta: number, hoje: string): FichaAberta => ({
  ...fichaNaTela({ ficha, conta }, vaga), porque: conta.porque, entraNaOrdem: conta.situacao !== 'trava', dias: ficha.dias, diasSemResposta,
  entrevista: ficha.entrevista ? `${diaEscrito(ficha.entrevista.dia)}, às ${ficha.entrevista.hora}` : null,
  escreveu: ficha.escreveu.map((p) => ({ ...p, marcas: frasesParaAIa(p.texto) })), pediuPessoa: ficha.pediuPessoa, saiuDasMensagens: ficha.saiuDasMensagens, convite: ficha.convite,
  trava: conta.trava && { titulo: conta.trava.titulo, texto: conta.trava.texto },
  resposta: respostaPronta(ficha, vaga, conta, hoje),
});
export const horarioNaTela = (h: HorarioLido): HorarioNaTela => ({ id: h.id, lojaId: h.lojaId, dia: h.dia, hora: h.hora, escrito: `${diaEscrito(h.dia)}, às ${h.hora}`, quem: h.quem });

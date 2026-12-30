import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { ehDia } from '../../common/regras-escala';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { mesmoNome } from '../dados-da-loja/ditado-na-conversa';
import { deFora } from '../governo/governo.textos';
import { presidenteRecebe } from '../mister/presidente-recebe';
import { ModuloService } from '../modulo/modulo.service';
import { lerPapeisDoCaso } from '../pacote-contador/pacote-avulso.service';
import { lerLojas, type Lojas } from '../prazos-pessoas/prazos-pessoas.leitura';
import type { CasoNaTela } from './acidente-na-tela';
import { lerCasos, lerQuemPodeSer } from './acidentes.leitura';
import {
  acharPessoa, acidenteDitado, osNomes, quemNoAcidente, respostasDitadas, tarefaDitada, TEXTOS_DO_ACIDENTE_DITADO, type AcidenteDitado, type ItemPerguntado, type NoRelogioDaLoja,
  type PerguntaDaSaude, type RespostasDitadas,
} from './ditado-do-acidente';
import { diaBr, horaNaTela, minuscula, nomes, ONDE_FICA } from './frases-da-saude';
import type { LojaNaTela } from './loja-na-tela';
import { maquinaNoTexto, type Maquina } from './no-titulo';
import type { LinhaDaPessoa } from './pessoa-na-tela';
import { PALAVRAS_DO_TREINO } from './regras-da-saude';
import { SaudeAcidentesService } from './saude-acidentes.service';
import { quemVeOsAcidentes } from './saude-caso.service';
import { SaudeLojaService } from './saude-loja.service';
import {
  abriu, acidentesNaConversa, anotou, canalNaConversa, casoNaConversa, equipeNaConversa, lojaNaConversa, lojasNaConversa, maquinaNaConversa, NA_CONVERSA, nomeDaTarefa, oQueFalta, pessoaNaConversa,
  qualCaso, vouAbrir, vouAnotar, vouPassar, type TarefaSemTreino, type VouFazer,
} from './saude-na-conversa';
import { SaudeTrabalhoClinicaService, type PedidoMandado, type PedidoNaTela } from './saude-trabalho-clinica.service';
import { conflito, ehPresidente, exigirDisponivel, exigirQueGrave, oErro, oQueVe, type Visao } from './saude-trabalho.comum';
import { lerAjustes } from './saude-trabalho.leitura';
import { SaudeTrabalhoService, type ListaDaEquipe } from './saude-trabalho.service';
import { lerTarefasSemTreino } from './tarefa-da-maquina';

const TELA = ONDE_FICA.equipe.rota;
const DOS_ACIDENTES = `${TELA}?parte=acidentes`;
const doCaso = (id: string | null | undefined): string => (id ? `${DOS_ACIDENTES}&caso=${id}` : DOS_ACIDENTES);
const daLoja = (id: string | null): string => `${TELA}?parte=loja${id ? `&loja=${id}` : ''}`;

/** `rota`: a parte da tela que o link abre. `ok` falso: `dados.erro` diz por quê, e `quemPode`, de quem é. */
export interface NaConversa {
  ok: boolean;
  dados: Record<string, unknown>;
  rota: string | null;
  quemPode?: string;
}
const sim = (dados: Record<string, unknown>, rota: string | null): NaConversa => ({ ok: true, dados, rota });
const nao = (erro: string, quemPode?: string): NaConversa => ({ ok: false, dados: { erro }, rota: null, ...(quemPode ? { quemPode } : {}) });

/** O que se vai fazer, conferido: o que a mensagem mostra e o que o toque grava (`ditado`, com o que é da pessoa). */
export type Pronto<T> = VouFazer & { lojaId: string; ditado: T };
type OuErro<T> = T | { erro: string };
/** Põe o endereço do Regem na frente da rota. */
type Endereco = (rota: string) => string;

export interface AbrirDitado {
  pessoa: string;
  dia: string;
  hora: string | null;
  respostas: RespostasDitadas;
}
export interface AnotarDitado {
  caso: string;
  respostas: RespostasDitadas;
  /** O que cada resposta dizia quando a mensagem saiu: se alguém a mudou na tela no meio, o toque não passa por cima. */
  antes: RespostasDitadas;
}
export interface PassarDitado {
  tarefa: string;
  titulo: string;
  dono: string | null;
  para: { id: string; nome: string };
}
/** `caso`: de qual ficha se falou, para a foto do lugar que pode vir em seguida. */
export interface Gravado {
  texto: string;
  caso: string | null;
}
/** A mensagem à clínica que a pessoa viu, para mandar exatamente ela. */
export interface ExamePedido {
  pessoas: string[];
  dia: string;
  numero: number;
  versao: string;
}
export interface ExameNaConversa {
  pedido: ExamePedido;
  tela: PedidoNaTela;
  /** Os nomes, para a conversa dizer de quem é. */
  quem: string[];
}

const FALTA_A_LOJA = 'Falta saber de qual loja. Pergunte e mande o nome em loja.';
export const NAO_ESTA_NA_LISTA = 'Não achei essa pessoa na equipe. Confirme o nome. Quem já saiu, quem trabalha sem ser empregado e quem tem o acesso de presidente não aparece aqui.';
const NENHUM_VENCENDO = 'Nenhum exame de rotina está vencendo sem o pedido à clínica. Se a pessoa quer marcar o de alguém, pergunte de quem e mande o nome em quem.';
export const SEM_FICHA_DELA = 'Não achei ficha de acidente dessa pessoa. Se ela se machucou agora, siga por acidente_abrir.';
export const JA_HA_FICHA =
  'Já há uma ficha aberta desta pessoa nesse dia. Se é o mesmo acidente, guarde as respostas nela com acidente_anotar. Se foram dois, pergunte a hora de cada um.';
const SEM_FICHA_ABERTA = `Não há ficha de acidente aberta para completar. Se alguém se machucou agora, use acidente_abrir. A que já tem o número da comunicação só se muda na tela, em ${ONDE_FICA.equipe.texto}, em Acidentes.`;

/**
 * A SAÚDE E SEGURANÇA NA CONVERSA COM O MISTER (fase SS4). É a única porta dele para esta área: lê pelas contas da tela e grava pelos serviços dela, com a
 * pessoa que está falando, a loja dela e as mesmas recusas. Mandar ao contador, nomear e liberar um texto são só na tela, com o PIN.
 *
 * O que alguém conta de um acidente passa por aqui e não fica: nem em registro de erro, nem no que volta para a IA (`casoNaConversa`).
 */
@Injectable()
export class SaudePeloMisterService {
  private readonly log = new Logger('SaudePeloMister');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly equipe: SaudeTrabalhoService,
    private readonly loja: SaudeLojaService,
    private readonly acidentes: SaudeAcidentesService,
    private readonly clinica: SaudeTrabalhoClinicaService,
    @Optional() private readonly modulos?: ModuloService,
  ) {}

  // ─── A pergunta ──────────────────────────────────────────────────────────

  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDaSaude, agora = new Date()): Promise<NaConversa> {
    try {
      exigirDisponivel();
      switch (q.assunto) {
        case 'loja': return await this.asLojas(u, unidade, q.item, agora);
        case 'acidentes': return await this.osAcidentes(u, unidade, q.quem, agora);
        case 'maquina': return await this.asMaquinas(u, unidade, agora);
        case 'canal': return await this.oCanal(u);
        default: return await this.aEquipe(u, unidade, q.quem, agora);
      }
    } catch (e) {
      const { erro } = aRecusa(e);
      return nao(erro, codigoDe(e) === 'ACIDENTES_FECHADOS' ? 'o presidente' : undefined);
    }
  }

  private async aEquipe(u: AuthUser, unidade: string | null, quem: string, agora: Date): Promise<NaConversa> {
    if (!quem) return sim(equipeNaConversa(await this.equipe.lista(u, unidade, {}, agora)), TELA);
    const [p] = await this.asPessoas(u, unidade, [quem], agora);
    return 'erro' in p ? nao(p.erro) : sim(pessoaNaConversa(await this.equipe.gaveta(u, unidade, p.pessoa.id, agora)), `${TELA}?pessoa=${p.pessoa.id}`);
  }

  /** Cada pessoa pelo nome, entre as que quem pede vê. O presidente que falou de uma loja: primeiro nela, depois nas outras. */
  private async asPessoas(u: AuthUser, unidade: string | null, ditos: readonly string[], agora: Date): Promise<Array<OuErro<{ pessoa: LinhaDaPessoa }>>> {
    const daqui = await this.equipe.lista(u, unidade, {}, agora);
    let todas: LinhaDaPessoa[] | null = null;
    const r: Array<OuErro<{ pessoa: LinhaDaPessoa }>> = [];
    for (const dito of ditos) {
      let a = acharPessoa(dito, daqui.linhas, null, u.colaboradorId);
      if ('nenhuma' in a && unidade && daqui.presidente) {
        todas ??= (await this.equipe.lista(u, null, {}, agora)).linhas;
        a = acharPessoa(dito, todas, null, u.colaboradorId);
      }
      r.push(
        'pessoa' in a ? a
          : 'varias' in a ? { erro: TEXTOS_DO_ACIDENTE_DITADO.varias(nomes(a.varias.slice(0, 8).map((p) => `${p.nome}, da ${p.loja}`))) }
            : { erro: NAO_ESTA_NA_LISTA },
      );
    }
    return r;
  }

  /** As lojas de que se fala: a escolhida, a da pessoa, ou todas as que ela vê. */
  private async quaisLojas(v: Visao, agora: Date): Promise<{ lojas: Lojas; delas: Array<{ id: string; nome: string }> }> {
    const lojas = await lerLojas(this.db, v.tenantId, agora);
    if (!lojas.todas.length) throw conflito('A empresa ainda não tem loja cadastrada.', 'SEM_LOJA');
    return { lojas, delas: lojas.todas.filter((l) => !v.unidade || l.id === v.unidade).map((l) => ({ id: l.id!, nome: l.nome })) };
  }

  private async asLojas(u: AuthUser, unidade: string | null, item: ItemPerguntado | null, agora: Date): Promise<NaConversa> {
    const { delas } = await this.quaisLojas(oQueVe(u, unidade), agora);
    if (delas.length < 2) {
      const l = await this.loja.ver(u, unidade, {}, agora);
      return sim(lojaNaConversa(l, item), daLoja(l.loja.id));
    }
    const vistas: LojaNaTela[] = [];
    for (const x of delas.slice(0, NA_CONVERSA.lojas)) vistas.push(await this.loja.ver(u, null, { loja: x.id }, agora));
    return sim(lojasNaConversa(vistas, item, delas.length), daLoja(null));
  }

  private async asMaquinas(u: AuthUser, unidade: string | null, agora: Date): Promise<NaConversa> {
    const { lojas, delas } = await this.quaisLojas(oQueVe(u, unidade), agora);
    const quais = delas.slice(0, NA_CONVERSA.lojas);
    const tarefas = await this.tarefasSemTreino(u.tenantId, lojas, quais, agora);
    const vistas: Array<Record<string, unknown>> = [];
    for (const x of quais) vistas.push(maquinaNaConversa(await this.loja.ver(u, unidade, { loja: x.id }, agora), tarefas.filter((t) => t.loja.id === x.id)));
    return vistas.length === 1 ? sim(vistas[0], daLoja(quais[0].id)) : sim({ lojas: vistas }, daLoja(null));
  }

  private async osAcidentes(u: AuthUser, unidade: string | null, quem: string, agora: Date): Promise<NaConversa> {
    const l = await this.acidentes.lista(u, unidade, {}, agora);
    if (quem) {
      // Uma pessoa pode ter mais de um caso: o da frente é o que mais pede.
      const deQuem = l.linhas.filter((x, i) => l.linhas.findIndex((y) => y.nome === x.nome && y.sub === x.sub) === i);
      const a = acharPessoa(quem, deQuem, null, null);
      if ('varias' in a) return nao(TEXTOS_DO_ACIDENTE_DITADO.varias(nomes(a.varias.slice(0, 8).map((x) => `${x.nome}, ${minuscula(x.sub)}`))));
      if (!('pessoa' in a)) return nao(SEM_FICHA_DELA);
      const { nome, sub, id } = a.pessoa;
      const quantos = l.linhas.filter((x) => x.nome === nome && x.sub === sub).length;
      return sim({ ...casoNaConversa(await this.acidentes.ver(u, unidade, id, agora)), ...(quantos > 1 ? { outrosCasosDaPessoa: quantos - 1 } : {}) }, doCaso(id));
    }
    const abertos = l.linhas.filter((x) => x.situacao === 'comunicar' || x.situacao === 'com_contador');
    const um = abertos.length === 1 ? await this.acidentes.ver(u, unidade, abertos[0].id, agora) : null;
    return sim({ ...acidentesNaConversa(l), ...(um ? { oCasoAberto: casoNaConversa(um) } : {}) }, doCaso(um?.id));
  }

  /** O canal que a empresa cadastrou. Responde a qualquer pessoa que fala com o Mister: quem precisa dele não pode depender do acesso de ninguém. */
  private async oCanal(u: AuthUser): Promise<NaConversa> {
    const canal = (await lerAjustes(this.db, u.tenantId)).canalDenuncia;
    const presidente = ehPresidente(u);
    return sim(canalNaConversa(canal, presidente), presidente && !canal ? ONDE_FICA.ajustes.rota : null);
  }

  // ─── "Alguém se machucou", ditado ────────────────────────────────────────

  async prepararAbrir(u: AuthUser, unidade: string | null, ditado: unknown, falas: readonly string[], agora = new Date()): Promise<OuErro<Pronto<AbrirDitado>>> {
    try {
      exigirDisponivel();
      exigirQueGrave(u);
      const v = await quemVeOsAcidentes(this.db, oQueVe(u, unidade));
      const { lojas, delas } = await this.quaisLojas(v, agora);
      if (!delas.length) return { erro: 'Esta loja não está na lista de quem está falando.' };
      const semana = (id: string) => ({ de: somarDias(lojas.de(id).hoje, -7), ate: lojas.de(id).hoje });
      const gente = await lerQuemPodeSer(this.db, v, lojas, delas[0].id, semana(delas[0].id), agora);
      const conferir = (id: string) => acidenteDitado(ditado, falas, relogioDa(lojas, id, agora), gente, u.colaboradorId);
      let r = conferir(delas[0].id);
      if ('erro' in r) return r;
      // O presidente que não disse a loja: vale a do cadastro da pessoa, e a mensagem mostra qual é.
      const quem = gente.find((p) => p.id === (r as { acidente: AcidenteDitado }).acidente.pessoa.id)!;
      const loja = delas.length === 1 ? delas[0] : quem.loja && delas.find((x) => x.id === quem.loja!.id);
      if (!loja) return { erro: FALTA_A_LOJA };
      if (loja.id !== delas[0].id) r = conferir(loja.id);
      if ('erro' in r) return r;
      const a = r.acidente;
      if (quem.saiuEm && quem.saiuEm < a.dia) return { erro: `Essa pessoa saiu em ${diaBr(quem.saiuEm)}, antes desse dia. Confirme o dia com quem contou.` };
      const ja = (await lerCasos(this.db, { doCaso: lerPapeisDoCaso }, v, agora)).find(
        (x) => !x.desfeito && x.pessoa.id === a.pessoa.id && x.caso.dia === a.dia && (x.caso.hora === null || a.hora === null || x.caso.hora === a.hora),
      );
      if (ja) return { erro: JA_HA_FICHA };
      return { lojaId: loja.id, ditado: { pessoa: a.pessoa.id, dia: a.dia, hora: a.hora, respostas: a.respostas }, ...vouAbrir(a, loja.nome, lojas.de(loja.id).hoje, quem.funcao) };
    } catch (e) {
      return aRecusa(e);
    }
  }

  /** O toque: o caso primeiro, que é o que tem prazo, e então as respostas. Aberto, a pessoa nunca ouve que "não deu". */
  async abrir(u: AuthUser, lojaId: string, d: AbrirDitado, chave: string, endereco: Endereco, agora = new Date()): Promise<Gravado> {
    const r = await this.acidentes.abrir(u, lojaId, { loja: lojaId, pessoa: d.pessoa, dia: d.dia, hora: d.hora, pedido: chave }, agora);
    let { caso } = r;
    let semRespostas: string | null = null;
    // Só o que está em branco: num toque repetido, alguém pode já ter respondido na tela.
    const faltam = caso ? soOQueFalta(d.respostas, caso) : {};
    if (caso && Object.keys(faltam).length) {
      try {
        caso = (await this.acidentes.ficha(u, lojaId, caso.id, { ...faltam, versao: caso.versao }, agora)).caso ?? caso;
      } catch (e) {
        semRespostas = e instanceof HttpException ? minuscula(oMotivo(e)) : 'algo falhou no meio. Confira a ficha.';
        this.log.warn(`o caso foi aberto pelo Mister, e as respostas não entraram (${codigoDe(e) ?? oErro(e)})`);
      }
    }
    const texto = abriu({ feito: r.feito, repetido: r.repetido, caso, semRespostas, avisa: await this.avisaOPresidente(u, lojaId), aqui: endereco(doCaso(caso?.id)) });
    return { texto, caso: caso?.id ?? null };
  }

  /** O aviso do prazo sai mesmo? Nulo: quem abriu é o presidente. Sem conseguir ler, falso: não se promete o que não se sabe. */
  private async avisaOPresidente(u: AuthUser, lojaId: string): Promise<boolean | null> {
    if (ehPresidente(u)) return null;
    try {
      return await presidenteRecebe(this.db, this.modulos, u.tenantId, lojaId, 'saude_acidente');
    } catch (e) {
      this.log.warn(`não deu para saber se o presidente recebe o aviso do acidente (${oErro(e)})`);
      return false;
    }
  }

  // ─── As respostas de uma ficha que já existe ─────────────────────────────

  async prepararAnotar(u: AuthUser, unidade: string | null, ditado: unknown, falas: readonly string[], agora = new Date()): Promise<OuErro<Pronto<AnotarDitado>>> {
    try {
      exigirDisponivel();
      exigirQueGrave(u);
      const v = await quemVeOsAcidentes(this.db, oQueVe(u, unidade));
      const abertos = await lerCasos(this.db, { doCaso: lerPapeisDoCaso }, v, agora, { abertos: true });
      const quem = quemNoAcidente(ditado);
      if (!abertos.length) return { erro: SEM_FICHA_ABERTA };
      const achada = quem ? acharPessoa(quem, abertos.map((x) => x.pessoa).filter((p, i, l) => l.findIndex((o) => o.id === p.id) === i), null, u.colaboradorId) : null;
      if (achada && 'varias' in achada) return { erro: TEXTOS_DO_ACIDENTE_DITADO.varias(osNomes(achada.varias)) };
      if (achada && !('pessoa' in achada)) return { erro: `Não há ficha aberta dessa pessoa. ${SEM_FICHA_ABERTA.replace(/^[^.]+\. /, '')}` };
      const dela = achada ? abertos.filter((x) => x.pessoa.id === achada.pessoa.id) : abertos;
      if (dela.length > 1)
        return {
          erro: achada
            ? `Essa pessoa tem ${dela.length} fichas abertas, de ${nomes(dela.map((x) => diaBr(x.caso.dia)))}. Peça para ela completar na tela, em ${ONDE_FICA.equipe.texto}, em Acidentes.`
            : `Há mais de uma ficha aberta: ${nomes(dela.slice(0, 8).map((x) => `${x.pessoa.nome}, de ${diaBr(x.caso.dia)}`))}. Pergunte de quem é e mande o nome em quem.`,
        };
      const caso = await this.acidentes.ver(u, unidade, dela[0].id, agora);
      const lojas = await lerLojas(this.db, v.tenantId, agora);
      const r = respostasDitadas(ditado, falas, relogioDa(lojas, caso.loja.id, agora), caso.respostas.dia);
      return 'erro' in r ? r : oQueGuardar(caso, r.respostas);
    } catch (e) {
      return aRecusa(e);
    }
  }

  async anotar(u: AuthUser, lojaId: string, d: AnotarDitado, endereco: Endereco, agora = new Date()): Promise<Gravado> {
    const caso = await this.acidentes.ver(u, lojaId, d.caso, agora);
    const agoraEsta = (campo: string): unknown => caso.respostas[campo as keyof RespostasDitadas] ?? null;
    // A que já está como a pessoa disse não mudou por baixo: outra mensagem, ou a tela, a guardou primeiro.
    if (Object.entries(d.antes).some(([campo, v]) => agoraEsta(campo) !== v && agoraEsta(campo) !== (d.respostas[campo as keyof RespostasDitadas] ?? null)))
      throw conflito('Alguém mudou essa resposta na tela depois que eu perguntei. Nada foi gravado: confira a ficha.', 'CASO_MUDOU');
    const r = await this.acidentes.ficha(u, lojaId, d.caso, { ...d.respostas, versao: caso.versao }, agora);
    return { texto: anotou(r.feito, r.caso, endereco(doCaso(d.caso))), caso: d.caso };
  }

  // ─── A foto do lugar ─────────────────────────────────────────────────────

  /** De quem é a ficha que está recebendo a foto: "Bia, hoje". Nula: ela não está mais na lista desta pessoa. */
  async deQuemEAFicha(u: AuthUser, unidade: string | null, caso: string, agora = new Date()): Promise<string | null> {
    try {
      return qualCaso(await this.acidentes.ver(u, unidade, caso, agora));
    } catch (e) {
      if (e instanceof HttpException) return null;
      throw e;
    }
  }
  async guardarFoto(u: AuthUser, unidade: string | null, caso: string, foto: Buffer, endereco: Endereco, agora = new Date()): Promise<string> {
    const { feito } = await this.acidentes.foto(u, unidade, caso, {}, { buffer: foto }, agora);
    return `${feito} Se alguém aparece nela, tire pela tela: ${endereco(doCaso(caso))}`;
  }

  // ─── O programa de riscos ────────────────────────────────────────────────

  /** O texto pronto a quem fez o programa. Nulo: não há o que pedir. */
  async textoDoPrograma(u: AuthUser, lojaId: string, agora = new Date()): Promise<string | null> {
    return (await this.loja.ver(u, lojaId, { loja: lojaId }, agora)).dialogos?.escrever?.texto ?? null;
  }

  // ─── A tarefa da máquina ─────────────────────────────────────────────────

  /** As de hoje, no dia de cada loja, que esperam alguém com o treino. */
  private tarefasSemTreino(tenantId: string, lojas: Lojas, quais: ReadonlyArray<{ id: string; nome: string }>, agora: Date): Promise<TarefaSemTreino[]> {
    return lerTarefasSemTreino(this.db, tenantId, quais.map((l) => ({ ...l, hoje: lojas.de(l.id).hoje })), agora);
  }

  async prepararPassar(u: AuthUser, unidade: string | null, ditado: unknown, agora = new Date()): Promise<OuErro<Pronto<PassarDitado>>> {
    try {
      exigirDisponivel();
      exigirQueGrave(u);
      const { lojas, delas } = await this.quaisLojas(oQueVe(u, unidade), agora);
      return qualTarefa(ditado, await this.tarefasSemTreino(u.tenantId, lojas, delas, agora), u.colaboradorId);
    } catch (e) {
      return aRecusa(e);
    }
  }

  /** "Passar a tarefa", no botão de um aviso: a da máquina de que ele falou, para quem tem o treino e está no turno. A recusa sobe. */
  async passarPeloAviso(u: AuthUser, lojaId: string, maquina: Maquina, agora = new Date()): Promise<Pronto<PassarDitado> | { frase: string }> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { lojas, delas } = await this.quaisLojas({ ...oQueVe(u, lojaId), unidade: lojaId }, agora);
    return aTarefaDoAviso((await this.tarefasSemTreino(u.tenantId, lojas, delas, agora)).filter((t) => t.maquina === maquina));
  }

  /** Antes de o Mister mudar o dono: a tarefa ainda espera, está com a mesma pessoa e quem vai receber ainda tem o treino. Senão, recusa. */
  async conferirTarefa(u: AuthUser, lojaId: string, d: PassarDitado, agora = new Date()): Promise<TarefaSemTreino> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { lojas, delas } = await this.quaisLojas({ ...oQueVe(u, lojaId), unidade: lojaId }, agora);
    const t = (await this.tarefasSemTreino(u.tenantId, lojas, delas, agora)).find((x) => x.id === d.tarefa);
    if (!t || (t.dono?.id ?? null) !== d.dono) throw conflito('Esta tarefa mudou depois que eu mostrei. Nada foi feito: confira em Tarefas.', 'TAREFA_MUDOU');
    if (!t.treinaram.some((p) => p.id === d.para.id)) throw conflito(`${d.para.nome} não tem mais o treino em dia. Nada foi feito.`, 'SEM_TREINO');
    return t;
  }

  // ─── O exame, na clínica ─────────────────────────────────────────────────

  /** A mensagem à clínica, sem mandar. Sem nomes: os exames que a tela junta em "O que pede você". */
  async pedirExame(u: AuthUser, unidade: string | null, ditos: readonly string[], dia: string, agora = new Date()): Promise<OuErro<ExameNaConversa>> {
    try {
      exigirDisponivel();
      if (dia && !ehDia(dia)) return { erro: TEXTOS_DO_ACIDENTE_DITADO.dia };
      if (!ditos.length) {
        const q = osQueVencem(await this.equipe.lista(u, unidade, {}, agora));
        return 'erro' in q ? q : await this.pedirExameDe(u, unidade, q.ids, dia, agora, q.quem);
      }
      const achadas = await this.asPessoas(u, unidade, ditos, agora);
      const falhou = achadas.find((x): x is { erro: string } => 'erro' in x);
      if (falhou) return falhou;
      const pessoas = achadas.flatMap((x) => ('pessoa' in x ? [x.pessoa] : [])).filter((p, i, l) => l.findIndex((o) => o.id === p.id) === i);
      return await this.pedirExameDe(u, unidade, pessoas.map((p) => p.id), dia, agora, pessoas.map((p) => p.nome));
    } catch (e) {
      return aRecusa(e);
    }
  }
  /** Para as pessoas que o aviso ou a conversa já disseram. A recusa sobe. */
  async pedirExameDe(u: AuthUser, unidade: string | null, ids: readonly string[], dia: string, agora = new Date(), quem: string[] = []): Promise<OuErro<ExameNaConversa>> {
    const tela = await this.clinica.ver(u, unidade, { pessoas: ids.join(','), ...(dia ? { dia } : {}) }, agora);
    if (tela.falta) return { erro: tela.falta.texto };
    return { pedido: { pessoas: [...ids], dia: tela.dia, numero: tela.numero, versao: tela.versao }, tela, quem };
  }
  /** O "enviar 12" que a pessoa escreveu. O Regem não manda: devolve o endereço que abre o WhatsApp ou o e-mail dela com a mensagem. */
  mandarExame(u: AuthUser, unidade: string | null, p: ExamePedido, escrito: string, chave: string, agora = new Date()): Promise<PedidoMandado> {
    return this.clinica.mandar(u, unidade, { pessoas: p.pessoas, dia: p.dia, confirmacao: escrito, versao: p.versao, pedido: chave }, agora);
  }
}

// ─── O que se escolhe com o que já foi lido ──────────────────────────────────
// Sem banco: a conversa e a avaliação do Mister usam as mesmas (V74).

/** As respostas que mudam a ficha, com o que cada uma dizia antes. Se não muda nada, o que ainda falta saber. */
export function oQueGuardar(caso: CasoNaTela, ditas: RespostasDitadas): OuErro<Pronto<AnotarDitado>> {
  const [respostas, antes] = oQueMuda(ditas, caso);
  if (Object.keys(respostas).length) return { lojaId: caso.loja.id, ditado: { caso: caso.id, respostas, antes }, ...vouAnotar(caso, respostas) };
  const falta = oQueFalta(caso.respostas);
  return { erro: `Isso já está na ficha. ${falta.length ? `Ainda falta saber ${nomes(falta)}: pergunte.` : 'Ela está completa: falta mandar ao contador, na tela.'}` };
}

/** De que tarefa se fala e quem a recebe, entre as que esperam alguém com o treino. */
export function qualTarefa(ditado: unknown, todas: readonly TarefaSemTreino[], euId: string | null): OuErro<Pronto<PassarDitado>> {
  const { tarefa, paraQuem } = tarefaDitada(ditado);
  if (!todas.length) return { erro: 'Não há tarefa de máquina de hoje esperando alguém com o treino.' };
  const ditas = asTarefasDitas(tarefa, todas);
  const [t, outra] = ditas;
  if (!t || outra) {
    const quais = nomes((t ? ditas : todas).slice(0, 8).map((x) => `${nomeDaTarefa(x)}, na ${x.loja.nome}`));
    return { erro: `${t ? 'Há mais de uma tarefa assim' : 'Não achei essa tarefa. As que esperam alguém com o treino'}: ${quais}. Pergunte qual.` };
  }
  const para = paraQualDelas(t, paraQuem, euId);
  return 'erro' in para ? para : passarPara(t, para.pessoa);
}
const passarPara = (t: TarefaSemTreino, para: { id: string; nome: string }): Pronto<PassarDitado> => ({
  lojaId: t.loja.id, ditado: { tarefa: t.id, titulo: t.titulo, dono: t.dono?.id ?? null, para }, ...vouPassar(t, para),
});

/** O botão "Passar a tarefa": uma tarefa e uma pessoa no turno já são a pergunta. Com o que escolher, a frase diz o que falta, e a pessoa responde escrevendo. */
export function aTarefaDoAviso(tarefas: readonly TarefaSemTreino[]): Pronto<PassarDitado> | { frase: string } {
  const [t, outra] = tarefas;
  if (!t) return { frase: 'Nenhuma tarefa dessa máquina espera alguém agora: ela já foi feita, ou está com quem tem o treino.' };
  if (!outra && t.quem.length === 1) return passarPara(t, t.quem[0]);
  const [alguem] = t.quem.length ? t.quem : t.treinaram;
  const oQueHa = outra ? `Há ${tarefas.length} tarefas de hoje esperando alguém com o treino: ${nomes(tarefas.map(nomeDaTarefa), 8)}.` : t.porque;
  if (!alguem) return { frase: `${oQueHa} Depois do treino, anote em ${ONDE_FICA.equipe.texto}.` };
  const qual = outra ? deFora(t.titulo, 60) : PALAVRAS_DO_TREINO[t.maquina].de;
  return { frase: `${oQueHa}\n\nPara passar, escreva ${outra ? 'qual e para quem' : 'para quem'}. Por exemplo: "passa a tarefa ${qual} para ${deFora(alguem.nome, 40)}".` };
}

/** Os exames de rotina que estão vencendo, de uma loja só: cada uma tem a clínica dela. */
export function osQueVencem(l: Pick<ListaDaEquipe, 'pede' | 'linhas'>): OuErro<{ ids: string[]; quem: string[] }> {
  const grupos = l.pede.filter((p) => p.fazer === 'marcar');
  const dela = (id: string): LinhaDaPessoa | undefined => l.linhas.find((x) => x.id === id);
  const quem = (g: { pessoas: readonly string[] }): string[] => g.pessoas.map((id) => dela(id)?.nome ?? '');
  if (!grupos.length) return { erro: NENHUM_VENCENDO };
  if (grupos.length === 1) return { ids: grupos[0].pessoas, quem: quem(grupos[0]) };
  const deCada = nomes(grupos.map((g) => `${dela(g.pessoas[0])?.loja ?? 'sem loja'} (${quem(g).join(', ')})`));
  return { erro: `Cada loja tem a clínica dela, e há exames em mais de uma: ${deCada}. Pergunte por qual começar e mande os nomes em quem.` };
}

// ─── Por dentro ──────────────────────────────────────────────────────────────

const relogioDa = (lojas: Lojas, id: string, agora: Date): NoRelogioDaLoja => ({ hoje: lojas.de(id).hoje, hora: horaNaTela(agora, fusoValido(lojas.fusoDe(id))) });

type Campo = keyof RespostasDitadas;
/** As respostas que a ficha ainda não tem. O dia e a hora já foram na abertura. */
const soOQueFalta = (r: RespostasDitadas, c: CasoNaTela): RespostasDitadas =>
  Object.fromEntries((Object.entries(r) as Array<[Campo, unknown]>).filter(([campo]) => (c.respostas[campo] ?? null) === null)) as RespostasDitadas;
/** O que muda na ficha, e o que cada resposta dizia antes. */
function oQueMuda(r: RespostasDitadas, c: CasoNaTela): [RespostasDitadas, RespostasDitadas] {
  const mudam = (Object.entries(r) as Array<[Campo, unknown]>).filter(([campo, v]) => (c.respostas[campo] ?? null) !== v);
  return [Object.fromEntries(mudam) as RespostasDitadas, Object.fromEntries(mudam.map(([campo]) => [campo, c.respostas[campo] ?? null])) as RespostasDitadas];
}

/** De que tarefa se fala: pelo título ou, sem ele, pela máquina ("a do moedor"). Sem dizer, todas as que esperam. */
function asTarefasDitas(dita: string, todas: readonly TarefaSemTreino[]): readonly TarefaSemTreino[] {
  const t = dita.replace(/^(?:(?:a|as|essa|esta)\s+)?tarefas?\s+(?:d[aeo]s?\s+)?/i, '').trim();
  if (!t) return todas;
  const doTitulo = todas.filter((x) => mesmoNome(t, x.titulo));
  if (doTitulo.length) return doTitulo;
  const maquina = maquinaNoTexto(t);
  return maquina ? todas.filter((x) => x.maquina === maquina) : [];
}
/** Quem recebe a tarefa: a pessoa dita, se tem o treino; sem dizer, a única que está no turno. */
function paraQualDelas(t: TarefaSemTreino, dito: string, euId: string | null): OuErro<{ pessoa: { id: string; nome: string } }> {
  if (!dito) return t.quem.length === 1 ? { pessoa: t.quem[0] } : { erro: `${t.porque} Pergunte para quem passar.` };
  const a = acharPessoa(dito, t.treinaram, null, euId);
  if ('pessoa' in a) return a;
  return { erro: 'varias' in a ? TEXTOS_DO_ACIDENTE_DITADO.varias(osNomes(a.varias)) : `Essa pessoa não tem o treino dessa máquina. ${t.porque}` };
}

const codigoDe = (e: unknown): string | undefined => {
  const r = e instanceof HttpException ? e.getResponse() : null;
  return r && typeof r === 'object' ? (r as { code?: string }).code : undefined;
};
/** O motivo da recusa, como a tela o diz. */
function oMotivo(e: HttpException): string {
  const r = e.getResponse() as { message?: unknown } | string;
  return deFora(String((typeof r === 'string' ? r : r?.message) ?? e.message), 260);
}
/** A recusa volta com o motivo; a falha de verdade sobe. */
function aRecusa(e: unknown): { erro: string } {
  if (e instanceof HttpException) return { erro: oMotivo(e) };
  throw e;
}

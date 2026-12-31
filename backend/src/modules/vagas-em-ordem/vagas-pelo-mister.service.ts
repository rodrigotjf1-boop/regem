import { HttpException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import { aFraseDaRecusa, type LinkDaTela } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { ConvitesService, LETRAS_DO_RECADO, porQueNaoConvidar, type Convidadas } from './convites.service';
import { TelaDasVagasService, type FichaAberta } from './tela-das-vagas.service';
import { doCadastro, LETRAS_DO_TEXTO, oQueNaoPodeNaVaga } from './texto-da-vaga';
import { VagasAbertasService } from './vagas-abertas.service';
import { asFichasNaConversa, ONDE_FICAM_AS_VAGAS, oQueALeiNaoDeixa, oQueResponder, quemConvidar, separar, umaVaga, type ConviteMostrado, type PerguntaDasVagas } from './vagas-na-conversa';

/** `ok` falso: `dados.erro` diz por quê. */
export interface RespostaDasVagas {
  ok: boolean;
  dados: Record<string, unknown>;
  links: LinkDaTela[];
}
type NaoDeu = { que: 'erro'; dados: Record<string, unknown> };
export interface TextoMostrado {
  vagaId: string;
  vaga: string;
  lojaId: string;
  loja: string;
  /** A versão que a pessoa viu: a vaga que mudou no meio não recebe o texto. */
  versao: number;
  texto: string;
}

export const AS_VAGAS: LinkDaTela = { rotulo: ONDE_FICAM_AS_VAGAS, rota: '/candidatos' };
const DESLIGADA = 'As vagas em ordem ainda não estão disponíveis nesta empresa.';
const erro = (porque: string): NaoDeu => ({ que: 'erro', dados: { erro: porque } });

/**
 * AS VAGAS EM ORDEM NA CONVERSA COM O MISTER (CV5). É a única porta dele para esta área: lê e prepara pelos serviços da tela, com a pessoa que está
 * falando, a loja dela e as mesmas recusas. Convidar e trocar o texto só acontecem depois que a pessoa confirma, e a ficha muda porque foi ela que
 * chamou. Aprovar, recusar, abrir vaga e avisar o banco de talentos ficam na tela.
 */
@Injectable()
export class VagasPeloMisterService {
  constructor(
    private readonly telas: TelaDasVagasService,
    private readonly convites: ConvitesService,
    private readonly abertas: VagasAbertasService,
  ) {}

  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDasVagas, agora = new Date()): Promise<RespostaDasVagas> {
    if (!vagasEmOrdem()) return { ok: false, dados: { erro: DESLIGADA }, links: [] };
    const t = await this.telas.tela(u, unidade, agora);
    const r = oQueResponder(t, q);
    if ('dados' in r) return { ok: true, dados: r.dados, links: [AS_VAGAS] };
    const abertas: FichaAberta[] = [];
    for (const f of r.abrir) abertas.push(await this.telas.ficha(u, unidade, f.id, f.vagaId));
    return { ok: true, dados: asFichasNaConversa(t, r.nota, abertas), links: [AS_VAGAS] };
  }

  // ─── convidar ──────────────────────────────────────────────────────────

  /** As pessoas, a mensagem e os horários, para quem pediu conferir. Nada sai. */
  async prepararConvite(u: AuthUser, unidade: string | null, o: { vaga: string; quem: readonly string[]; mensagem?: string }, agora = new Date()): Promise<{ que: 'mostrar'; convite: ConviteMostrado } | NaoDeu> {
    return this.ouOMotivo(async () => {
      const t = await this.telas.tela(u, unidade, agora);
      const r = quemConvidar(t, o);
      if ('erro' in r) return erro(r.erro);
      const { vaga: v, livres } = r;
      const vaga = await this.telas.vaga(u, unidade, v.id);
      const conferidas: Array<{ id: string; motivo: string | null }> = [];
      for (const id of r.ids) {
        const { ficha, conta } = await this.telas.fichaDaVaga(u.tenantId, vaga, id);
        conferidas.push({ id, motivo: porQueNaoConvidar(ficha, conta, false, hojeISO()) });
      }
      const s = separar(t, conferidas);
      if ('erro' in s) return erro(s.erro);
      const mensagem = o.mensagem?.trim().slice(0, LETRAS_DO_RECADO) || (await this.convites.preparar(u, unidade, v.id, false, agora)).mensagem;
      return { que: 'mostrar', convite: { vagaId: v.id, vaga: v.nome, lojaId: v.lojaId, loja: v.loja, ...s, mensagem, horarios: livres.map((h) => h.escrito) } };
    });
  }

  /** Só depois do sim de quem pediu. A porta confere cada ficha de novo, e o pedido repetido não convida duas vezes. */
  convidar(u: AuthUser, unidade: string | null, vagaId: string, o: { pedido: string; candidatoIds: string[]; mensagem: string }, agora = new Date()): Promise<Convidadas> {
    return this.convites.convidar(u, unidade, vagaId, o, agora);
  }

  // ─── o texto da vaga ───────────────────────────────────────────────────

  async prepararTexto(u: AuthUser, unidade: string | null, o: { vaga: string; texto: string }, agora = new Date()): Promise<{ que: 'mostrar'; texto: TextoMostrado } | NaoDeu> {
    return this.ouOMotivo(async () => {
      const texto = o.texto.trim();
      if (!texto) return erro('Falta o texto da vaga.');
      if (texto.length > LETRAS_DO_TEXTO) return erro(`O texto da vaga tem até ${LETRAS_DO_TEXTO} letras.`);
      // A lei vem antes da vaga: o texto que ela não deixa não se usa em lugar nenhum, com vaga aberta ou não.
      const daLei = oQueNaoPodeNaVaga(texto);
      const t = await this.telas.tela(u, unidade, agora);
      const v = umaVaga(t, o.vaga);
      if ('erro' in v) return daLei.length ? { que: 'erro', dados: { ...oQueALeiNaoDeixa(daLei), aVaga: v.erro } } : erro(v.erro);
      const vaga = await this.telas.vaga(u, unidade, v.id);
      const achados = oQueNaoPodeNaVaga(texto, doCadastro(await this.telas.doTexto(u.tenantId, vaga)));
      if (achados.length) return { que: 'erro', dados: oQueALeiNaoDeixa(achados) };
      return { que: 'mostrar', texto: { vagaId: v.id, vaga: v.nome, lojaId: v.lojaId, loja: v.loja, versao: v.versao, texto } };
    });
  }

  guardarTexto(u: AuthUser, unidade: string | null, vagaId: string, o: { versao: number; texto: string }, agora = new Date()): Promise<{ versao: number }> {
    return this.abertas.guardarTexto(u, unidade, vagaId, o, agora);
  }

  // ─── por dentro ─────────────────────────────────────────────────────────

  /** A recusa das portas da tela vira a frase dela; o que não é recusa sobe. */
  private async ouOMotivo<T>(fazer: () => Promise<T | NaoDeu>): Promise<T | NaoDeu> {
    if (!vagasEmOrdem()) return erro(DESLIGADA);
    try {
      return await fazer();
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() < 500) return erro(aFraseDaRecusa(e));
      throw e;
    }
  }
}


import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { PIN } from '../conciliacao/conciliacao-pg.teste-spec';
import { as, DEZEMBRO, type CasaDoPacote, type montarPacote } from './pacote-banco.teste-spec';
import type { MesDoPresidente } from './pacote-mes.service';
import type { Aberta } from './pacote-pagina.service';
import { lerMes } from './pacote.guardado';
import { resumoDe } from './pacote.link';
import type { Cuida } from './pacote.partes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS do pacote com Postgres (não roda sozinho). Um mês que já foi ao escritório e um ponto que a loja ainda corrige: dele partem a correção,
// os meses mandados e a rotina do dia.

export type Pessoa = { id: string; email: string; whatsapp: string; endereco: string };
export type Cena = { casa: CasaDoPacote; helena: string; quem: Pessoa[] };
export const OS_DOIS: [string, Cuida][] = [['Rita Moraes', 'fiscal'], ['Paulo Siqueira', 'folha']];
export const FOLHA = ['ponto', 'equipe', 'jornada'];
/** Ninguém entrou nem saiu em dezembro: a parte da equipe vai sem arquivo. */
export const OS_ARQUIVOS_DA_FOLHA = ['horas-e-faltas.xlsx', 'jornada-nova.xlsx', 'ponto-centro.pdf'];
export const A_SAIDA = { oQue: 'Helena Castro, segunda, 21/12', antes: 'Saída às 22:00', depois: 'Saída às 23:00', efeito: '1 hora extra a mais, no horário da noite' };

export function cenasDoPacote(p: ReturnType<typeof montarPacote>) {
  const { q, mes, envio, correcao, comparacao, pagina, correio } = p;
  const naTela = async (casa: CasaDoPacote): Promise<MesDoPresidente> => (await mes.ver(casa.paulo, null, {})) as MesDoPresidente;
  const guardado = async (casa: CasaDoPacote, oMes = DEZEMBRO) => (await lerMes(p.db, casa.t, oMes))!;

  /** O primeiro envio de um mês, como a tela o faz. */
  const mandarOMes = async (casa: CasaDoPacote, oMes = DEZEMBRO): Promise<void> => {
    const { envio: previsto } = (await mes.ver(casa.paulo, null, { mes: oMes })) as MesDoPresidente;
    await envio.mandar(casa.paulo, oMes, { chave: randomUUID(), versao: previsto!.versao, pin: PIN, ...(previsto!.digite ? { confirmacao: previsto!.digite } : {}) });
  };
  /** Dezembro já foi ao escritório: a Helena bateu em dois dias, e o balcão vendeu uma vez. */
  const cena = async (quem = OS_DOIS, antes?: (c: { casa: CasaDoPacote; helena: string }) => Promise<unknown>): Promise<Cena> => {
    const casa = await p.novaEmpresa();
    const L: Pessoa[] = [];
    for (const [nome, cuida] of quem) L.push({ ...(await casa.recebe(nome, cuida)), endereco: '' });
    const tarde = await casa.por('turno', { unidade_id: casa.centro, nome: 'Tarde', hora_inicio: '16:00', hora_fim: '22:00' });
    const helena = await casa.daEquipe('Helena Castro', casa.centro, 'Atendente');
    for (const dia of ['2026-12-21', '2026-12-22']) {
      await casa.naEscala(helena, casa.centro, tarde, dia);
      await casa.bateu(helena, casa.centro, dia, [['16:00', 'entrada'], ['22:00', 'saida']]);
    }
    await casa.noBalcao(casa.centro, '2026-12-10', '12:00', 40, 'dinheiro');
    await antes?.({ casa, helena });
    await mandarOMes(casa);
    for (const x of L) x.endereco = correio.enderecoPara(x.email);
    correio.limpar();
    return { casa, helena, quem: L };
  };

  /** A loja arruma a hora de uma saída. */
  const sairAs = ({ helena }: Pick<Cena, 'helena'>, dia: string, hora: string) =>
    q(`update ponto_marcacao set marcado_em = $4 where colaborador_id = $1 and tipo = 'saida' and marcado_em between $2 and $3`, [helena, as(dia, '00:00'), as(dia, '23:59'), as(dia, hora)]);
  /** O que a rotina da manhã faz com o mês que já foi. */
  const comparar = async ({ casa }: Pick<Cena, 'casa'>, oMes = DEZEMBRO): Promise<void> => {
    expect(await comparacao.gravar(casa.t, await comparacao.comparar(casa.t, await guardado(casa, oMes)))).toBe(true);
  };
  const corrigir = ({ casa }: Pick<Cena, 'casa'>, corpo: unknown, u: AuthUser = casa.paulo) => correcao.mandar(u, DEZEMBRO, corpo);
  /** O que a tela manda: a marca do que ela mostrou e o PIN. */
  const toque = async ({ casa }: Pick<Cena, 'casa'>, x: Record<string, unknown> = {}) => ({ chave: randomUUID(), versao: (await naTela(casa)).correcao!.versao, pin: PIN, ...x });
  /** Muda uma saída, compara e manda. */
  const corrigida = async (c: Cena, dia = '2026-12-21', hora = '23:00') => {
    await sairAs(c, dia, hora);
    await comparar(c);
    return corrigir(c, await toque(c));
  };

  /** Abre o link com o código. Entre um código e outro passa um minuto, e aqui o relógio está parado. */
  const abrir = async (x: Pessoa): Promise<Aberta> => {
    await q(`update pacote_envio set codigo_pedido_em = codigo_pedido_em - interval '61 seconds' where link_hash = $1`, [resumoDe(x.endereco)]);
    await pagina.codigo(x.endereco);
    return pagina.abrir(x.endereco, { codigo: correio.codigoPara(x.whatsapp) });
  };
  /** A pessoa, com o endereço que acabou de chegar no e-mail. */
  const doEmail = (x: Pessoa): Pessoa => ({ ...x, endereco: correio.enderecoPara(x.email) });
  const daTrilha = async (casa: CasaDoPacote, acao: string): Promise<any[]> =>
    q('select detalhe, por_id is null as sozinho from pacote_evento where tenant_id = $1 and acao = $2 order by ordem', [casa.t, acao]);
  /** O que a rotina faz com o que tem dado da equipe, quando os links vencem. */
  const apagarAFolha = (casa: CasaDoPacote) => q('update pacote_arquivo set conteudo = null, apagado_em = clock_timestamp() where tenant_id = $1 and pessoal', [casa.t]);
  /** Todos os links da empresa passam do prazo. */
  const vencerOsLinks = (casa: CasaDoPacote) => q(`update pacote_envio set vence_em = clock_timestamp() - interval '1 second' where tenant_id = $1`, [casa.t]);

  return { naTela, guardado, mandarOMes, cena, sairAs, comparar, corrigir, toque, corrigida, abrir, doEmail, daTrilha, apagarAFolha, vencerOsLinks };
}

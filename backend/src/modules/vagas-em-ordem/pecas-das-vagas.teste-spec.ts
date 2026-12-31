import { CampanhaPinService } from '../campanhas-com-teto/campanha-pin.service';
import { ColaboradorService } from '../colaborador/colaborador.service';
import { ModuloService } from '../modulo/modulo.service';
import { DecisaoService } from '../vagas/decisao/decisao.service';
import { VagasAvisoService } from '../vagas/vagas-aviso.service';
import { VagasService } from '../vagas/vagas.service';
import { AjustesDasVagasService } from './ajustes-das-vagas.service';
import { AvisarOBancoService } from './avisar-o-banco.service';
import type { BancoDasVagas, Recado } from './banco-das-vagas.teste-spec';
import { ConvitesService } from './convites.service';
import { EscolhaDoHorarioService } from './escolha-do-horario.service';
import { HorariosDeEntrevistaService } from './horarios-de-entrevista.service';
import { TelaDasVagasService } from './tela-das-vagas.service';
import { VagasAbertasService } from './vagas-abertas.service';
import { VagasEmOrdemRotina } from './vagas-em-ordem.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type PecasDasVagas = ReturnType<typeof pecasDasVagas>;
export interface ComoMontar {
  /** O erro com que o próximo recado da loja cai. */
  falha?: (r: Recado) => Error | null;
  /** O número de marketing, que manda o aviso ao banco de talentos. Nulo: a loja não tem. */
  marketing?: 'cloud' | 'evolution' | null;
  falhaDoAviso?: (para: string) => Error | null;
}

/** Os serviços de verdade, com o WhatsApp de mentira. */
export function pecasDasVagas(b: BancoDasVagas, o: ComoMontar = {}) {
  const [auditoria, teto, loja] = [b.auditoria(), b.teto(), b.recados({ falha: o.falha })];
  const avisados: Array<{ para: string; params?: string[]; texto?: string }> = [];
  const avisar = async (x: (typeof avisados)[number]) => {
    const erro = o.falhaDoAviso?.(x.para);
    if (erro) throw erro;
    avisados.push(x);
    return { id: `wamid.${avisados.length}` };
  };
  const marketing = o.marketing === undefined ? 'cloud' : o.marketing;
  const numeros: any = { resolver: async () => marketing && { provedor: marketing, vinculado: true, phoneId: marketing === 'cloud' ? '1' : null, instancia: 'loja-1', numero: '5521999990000' } };
  const cloud: any = { ...loja.cloud, enviarTemplate: (_t: string, para: string, _m: string, _i: string, params: string[]) => avisar({ para, params }) };
  const whatsapp: any = { ...loja.whatsapp, enviarPorInstancia: (_t: string, _i: string, para: string, texto: string) => avisar({ para, texto }) };

  const modulos = new ModuloService(b.db, auditoria);
  const paginas = new VagasService(b.db, auditoria, modulos, new ColaboradorService(b.db, auditoria));
  const telas = new TelaDasVagasService(b.db, modulos, paginas);
  const avisos = new VagasAvisoService(b.db, paginas, numeros, cloud, whatsapp, auditoria, undefined, teto);
  const pin = new CampanhaPinService(b.db, auditoria);
  return {
    /** O que saiu pelo número da loja, e o que saiu pelo de marketing. */
    saidas: loja.saidas, avisados, teto, modulos, paginas, telas, avisos,
    convites: new ConvitesService(b.db, telas, paginas, auditoria, cloud, whatsapp),
    escolha: new EscolhaDoHorarioService(b.db, paginas, modulos, auditoria),
    horarios: new HorariosDeEntrevistaService(b.db, telas, auditoria),
    abertas: new VagasAbertasService(b.db, telas, auditoria),
    ajustes: new AjustesDasVagasService(b.db, auditoria),
    banco: new AvisarOBancoService(b.db, telas, paginas, avisos, teto, pin, auditoria),
    decisao: new DecisaoService(b.db, auditoria, cloud, whatsapp),
    rotina: new VagasEmOrdemRotina(b.db, paginas, modulos, cloud, whatsapp),
  };
}

/** O código do link que saiu num recado. */
export const codigoDoLink = (r: { link: string | null } | undefined): string => /\/h\/([^/?#]+)$/.exec(r?.link ?? '')?.[1] ?? '';
/** O código do link dentro de uma conversa pronta do `wa.me`. */
export const codigoDaConversa = (waMe: string | null): string => /\/h\/([A-Za-z0-9_-]+)$/.exec(decodeURIComponent(waMe ?? ''))?.[1] ?? '';

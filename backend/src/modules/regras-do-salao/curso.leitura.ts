import { somarDias } from '../../common/data';
import type { LojaNoSalao } from './base-do-salao.service';
import { cursoValeNoDia, faixaDasHoras, fraseDaFaixa, horaDosMinutos, horasComGente, juntar, semNinguemComOCurso, trocaQueResolve, type Faixa, type NoTurno } from './contas-do-salao';
import { cursosDe, escalaDasNoites, noitesEntre } from './noite.leitura';
import { ehCerta } from './regra-daqui';
import type { Executor } from './salao.comum';

// A HORA SEM NINGUÉM COM O CURSO, nos próximos dias. Vale enquanto há gente no turno: o horário do cardápio não diz quando a loja está aberta. Na
// noite de show a loja disse a que horas abre e fecha, e a conta é a mesma da noite. A Escala é só lida, e a troca que resolve é uma sugestão, com o
// caminho para a tela dela.

export const DIAS_CONFERIDOS = 7;

export interface HoraDescoberta {
  dia: string;
  /** "das 22:00 às 23:00". */
  horas: string;
  porque: string;
  troca: TrocaNaTela | null;
}
interface LadoDaTroca {
  nome: string;
  de: string;
  para: string;
}
export interface TrocaNaTela {
  a: LadoDaTroca;
  b: LadoDaTroca;
}

const noRelogio = (m: number): string => horaDosMinutos(((m % 1440) + 1440) % 1440);
const horas = (t: Faixa): string => `${noRelogio(t.de)} às ${noRelogio(t.ate)}`;
export const trocaNaTela = ([a, b]: readonly [NoTurno, NoTurno]): TrocaNaTela => ({
  a: { nome: a.nome, de: horas(a), para: horas(b) }, b: { nome: b.nome, de: horas(b), para: horas(a) },
});

/** Um dia, com os turnos dele e os que passam da véspera. `desde`: de hoje, só o que ainda vem. `aberta`: a casa na noite de show. Puro. */
export function descobertaDoDia(dia: string, turnos: readonly NoTurno[], temOCurso: (pessoaId: string) => boolean, desde = 0, aberta: Faixa | null = null): HoraDescoberta | null {
  const doDia = (t: NoTurno): boolean => t.de >= 0 && t.de < 1440;
  const abertos = horasComGente(turnos.filter(doDia)).map((f) => ({ de: Math.max(f.de, desde, aberta?.de ?? 0), ate: aberta ? Math.min(f.ate, aberta.ate) : f.ate })).filter((f) => f.ate > f.de);
  const buracos = abertos.flatMap((x) => semNinguemComOCurso(turnos, temOCurso, x));
  if (!buracos.length) return null;
  // Quem já está no turno não troca mais de horário.
  const troca = trocaQueResolve(turnos, temOCurso, abertos, (t) => doDia(t) && t.de > desde);
  return {
    dia, horas: juntar(buracos.map(fraseDaFaixa)),
    porque: troca ? `Trocar ${troca[0].nome} com ${troca[1].nome} resolve` : 'Quem está na escala nessa hora não tem o curso em dia',
    troca: troca ? trocaNaTela(troca) : null,
  };
}

/** Os próximos dias de cada loja que pede o curso e quer a conferência. */
export async function horasDescobertas(ex: Executor, tenantId: string, lojas: readonly LojaNoSalao[], agora: number): Promise<Map<string, HoraDescoberta[]>> {
  const conferem = lojas.filter((l) => l.config.conferirEscala && ehCerta(l.regra('salao_curso')));
  const dias = conferem.flatMap((l) => Array.from({ length: DIAS_CONFERIDOS }, (_, i) => ({ id: `${l.id}|${i}`, lojaId: l.id, dia: somarDias(l.noite, i), abre: '00:00', fecha: '00:00' })));
  const escala = await escalaDasNoites(ex, tenantId, dias);
  const cursos = await cursosDe(ex, tenantId, [...escala.values()].flat().map((t) => t.pessoaId));
  const oDia = dias.map((d) => d.dia).sort();
  const shows = dias.length ? await noitesEntre(ex, tenantId, conferem.map((l) => l.id), oDia[0], oDia[oDia.length - 1]) : [];
  const aberta = new Map(shows.map((n) => [`${n.lojaId}|${n.dia}`, faixaDasHoras(n.abre, n.fecha)]));
  return new Map(
    conferem.map((l) => {
      const [h, m] = l.relogio.hora(agora).split(':').map(Number);
      const agoraMin = (l.hoje > l.noite ? 1440 : 0) + h * 60 + m;
      return [
        l.id,
        dias.filter((d) => d.lojaId === l.id).flatMap((d) => {
          const achada = descobertaDoDia(d.dia, escala.get(d.id)!, (p) => cursoValeNoDia(cursos.get(p)?.dia, d.dia), d.dia === l.noite ? agoraMin : 0, aberta.get(`${l.id}|${d.dia}`) ?? null);
          return achada ? [achada] : [];
        }),
      ];
    }),
  );
}

import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { BaseDoSalaoService, type LojaNoSalao } from './base-do-salao.service';
import { CertificadoDoCursoService } from './certificado-do-curso.service';
import { ORDEM_DO_CURSO, situacaoDoCurso, venceOCurso, type SituacaoDoCurso } from './contas-do-salao';
import { horasDescobertas, type HoraDescoberta } from './curso.leitura';
import { lerEquipe } from './equipe-e-turnos';
import { cursosDe } from './noite.leitura';
import { ultimosRecados, type RecadoDado } from './recados.leitura';
import { avisoDoCurso, sobreOCurso } from './recados.textos';
import { ehCerta } from './regra-daqui';
import { asLojasDe, ehPresidente, exigirDisponivel, podeGravar, type Executor } from './salao.comum';

export interface PessoaNoCurso {
  id: string;
  lojaId: string;
  loja: string;
  nome: string;
  funcao: string;
  /** O primeiro turno dela na loja: "Entrou em 01/02", "Começa amanhã". Nulo: nunca esteve na escala daqui. */
  desde: string | null;
  /** `conferindo`: a DMS está conferindo a regra, e o Regem não diz que falta. */
  situacao: SituacaoDoCurso | 'conferindo';
  curso: { id: string; dia: string; vence: string; foto: string | null; porNome: string | null } | null;
  /** O último aviso sobre o curso como ele está hoje. */
  avisada: RecadoDado | null;
  /** O texto pronto do aviso, para a pessoa mudar antes de mandar. */
  aviso: string;
}
export interface LojaNoCurso {
  id: string;
  nome: string;
  onde: string | null;
  hoje: string;
  /** Nula: o lugar da loja não pede o curso. `conferindo`: a DMS está conferindo. */
  regra: { lei: string; norma: string; normaUrl: string | null } | 'conferindo' | null;
  /** O ajuste "Conferir a escala". */
  confereAEscala: boolean;
  descobertas: HoraDescoberta[];
}
export interface CursoNaTela {
  presidente: boolean;
  podeGravar: boolean;
  /** O leitor de documentos está ligado: a foto propõe o dia. */
  lerFoto: boolean;
  lojas: LojaNoCurso[];
  pessoas: PessoaNoCurso[];
}

/**
 * O CURSO QUE A LEI PEDE (fase ST4): quem da equipe tem, quem falta, quando vence e a hora da escala sem ninguém com ele. Só lê: quem guarda e desfaz
 * é o `NoiteService`, e quem avisa a pessoa, o `RecadosService`. A aula de 2 minutos nunca conta como curso (ST-14), nem o curso da cozinha, nem o
 * treino da máquina.
 */
@Injectable()
export class CursoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly certificado: CertificadoDoCursoService,
  ) {}

  async aba(u: AuthUser, unidade: string | null): Promise<CursoNaTela> {
    exigirDisponivel();
    const lojas = await this.base.lojas(this.db, u.tenantId, await asLojasDe(this.db, u, unidade));
    return { presidente: ehPresidente(u), podeGravar: podeGravar(u), lerFoto: this.certificado.ligado(), ...(await this.ler(this.db, u.tenantId, lojas)) };
  }

  /** O mesmo quadro, sem a pessoa que pergunta: o aviso do Mister lê daqui. */
  async ler(ex: Executor, tenantId: string, lojas: readonly LojaNoSalao[]): Promise<Pick<CursoNaTela, 'lojas' | 'pessoas'>> {
    const pedem = lojas.filter((l) => l.regra('salao_curso'));
    const equipe = await lerEquipe(ex, tenantId, pedem);
    const cursos = await cursosDe(ex, tenantId, [...equipe.values()].flat().map((p) => p.id));
    const recados = await ultimosRecados(ex, tenantId, pedem.map((l) => l.id), 'curso');
    const descobertas = await horasDescobertas(ex, tenantId, pedem, this.base.agora());
    const pessoas = pedem.flatMap((l, i) =>
      equipe.get(l.id)!.map((p): PessoaNoCurso & { i: number } => {
        const c = cursos.get(p.id) ?? null;
        return {
          i, id: p.id, lojaId: l.id, loja: l.nome, nome: p.nome, funcao: p.funcao, desde: p.primeiroTurno,
          situacao: ehCerta(l.regra('salao_curso')) ? situacaoDoCurso(c?.dia, l.hoje) : 'conferindo',
          curso: c ? { id: c.id, dia: c.dia, vence: venceOCurso(c.dia), foto: c.foto, porNome: c.porNome } : null,
          avisada: recados.get(l.id, sobreOCurso(c?.id ?? null), p.id), aviso: avisoDoCurso(p.nome, c?.dia ?? null, l.hoje),
        };
      }),
    );
    const ordem = (p: PessoaNoCurso): number => (p.situacao === 'conferindo' ? 9 : ORDEM_DO_CURSO[p.situacao]);
    pessoas.sort((a, b) => ordem(a) - ordem(b) || compara(a.curso?.vence ?? '', b.curso?.vence ?? '') || a.i - b.i);
    return {
      lojas: lojas.map((l): LojaNoCurso => {
        const r = l.regra('salao_curso');
        return {
          id: l.id, nome: l.nome, onde: l.onde, hoje: l.hoje, regra: ehCerta(r) ? { lei: r.lei, norma: r.norma, normaUrl: r.normaUrl } : r ? 'conferindo' : null, confereAEscala: l.config.conferirEscala,
          descobertas: descobertas.get(l.id) ?? [],
        };
      }),
      pessoas: pessoas.map(({ i: _i, ...p }) => p),
    };
  }
}

const compara = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import type { UploadedFileLike } from '../midia/midia.service';
import { mimeDoPapel } from '../vencimentos/arquivo-do-papel';
import { FRASES_DA_LEITURA, MAX_TOKENS_DA_LEITURA, PRAZO_DA_LEITURA_MS } from '../vencimentos/leitura-do-papel';
import { leitorLigado } from '../vencimentos/leitor/leitor.regras';
import { VencimentoLeituraService } from '../vencimentos/vencimento-leitura.service';
import { BaseDoSalaoService } from './base-do-salao.service';
import {
  FORMATO_DO_CERTIFICADO_DO_CURSO, instrucoesDoCertificadoDoCurso, lerOCertificadoDoCurso, naoLeuOCertificado, PERGUNTA_DO_CERTIFICADO_DO_CURSO, type CertificadoDoCurso,
} from './certificado-do-curso';
import { PRIMEIRO_DIA_DO_CURSO } from './contas-do-salao';
import { aLojaDaGravacao, conflito, exigirDisponivel, exigirQueGrave, recusar } from './salao.comum';

/**
 * LER A FOTO DO CERTIFICADO (fase ST4), pela mesma porta do leitor de documentos (`LEITOR_DE_PAPEIS=1`): a parada do agente das fotos, o teto do dia
 * e o medidor da empresa são os de lá, conferidos antes de gastar. Desligado, a pessoa escreve o dia. Só lê: quem guarda é
 * `NoiteService.anotarCurso`, com o que a pessoa conferiu.
 */
@Injectable()
export class CertificadoDoCursoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly leitura: VencimentoLeituraService,
  ) {}

  /** A tela só oferece a leitura quando ela existe. */
  ligado = (): boolean => leitorLigado();

  async ler(u: AuthUser, unidade: string | null, lojaId: string, arquivo: UploadedFileLike | undefined): Promise<CertificadoDoCurso> {
    exigirDisponivel();
    exigirQueGrave(u);
    if (!this.ligado()) throw conflito('A leitura do certificado não está ligada. Escreva o dia.', 'LEITURA_DESLIGADA');
    const loja = await aLojaDaGravacao(this.db, u, unidade, lojaId);
    const mime = mimeDoPapel(arquivo?.buffer);
    if (!arquivo?.buffer || !mime) recusar(FRASES_DA_LEITURA.tipo, 'ARQUIVO_INVALIDO');
    const { hoje } = await this.base.uma(this.db, u.tenantId, loja);
    const r = await this.leitura.chamar(
      { tenantId: u.tenantId, unidadeId: loja.id },
      {
        bytes: arquivo!.buffer, mime: mime!, system: instrucoesDoCertificadoDoCurso(), pergunta: PERGUNTA_DO_CERTIFICADO_DO_CURSO, formato: FORMATO_DO_CERTIFICADO_DO_CURSO, maxTokens: MAX_TOKENS_DA_LEITURA,
        prazoMs: PRAZO_DA_LEITURA_MS,
      },
      { conferirTeto: true },
    );
    return 'motivo' in r ? naoLeuOCertificado(r.motivo) : lerOCertificadoDoCurso(r.texto, hoje, PRIMEIRO_DIA_DO_CURSO);
  }
}

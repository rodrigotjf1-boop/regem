import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import type { UploadedFileLike } from '../midia/midia.service';
import { mimeDoPapel } from '../vencimentos/arquivo-do-papel';
import { FRASES_DA_LEITURA, MAX_TOKENS_DA_LEITURA, PRAZO_DA_LEITURA_MS } from '../vencimentos/leitura-do-papel';
import { leitorLigado } from '../vencimentos/leitor/leitor.regras';
import { VencimentoLeituraService } from '../vencimentos/vencimento-leitura.service';
import { aLojaDaGravacao, conflito, exigirDisponivel, exigirQueGrave, recusar } from './alimentos.comum';
import { FORMATO_DO_CERTIFICADO, instrucoesDoCertificado, lerOCertificado, naoLeu, PERGUNTA_DO_CERTIFICADO, type CertificadoLido } from './certificado';

/**
 * LER A FOTO DO CERTIFICADO (fase S3), pela mesma porta do leitor de documentos (`LEITOR_DE_PAPEIS=1`): a parada do agente das fotos, o teto do
 * dia e o medidor da empresa são os de lá, conferidos antes de gastar. Desligado, a pessoa digita. Só lê: quem guarda o curso é
 * `EquipeDaCozinhaService.anotarCurso`, com o que a pessoa conferiu.
 */
@Injectable()
export class CertificadoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly leitura: VencimentoLeituraService,
  ) {}

  async ler(u: AuthUser, unidade: string | null, lojaId: string, arquivo: UploadedFileLike | undefined, agora = new Date()): Promise<CertificadoLido> {
    exigirDisponivel();
    exigirQueGrave(u);
    if (!leitorLigado()) throw conflito('A leitura do certificado não está ligada. Preencha os campos.', 'LEITURA_DESLIGADA');
    const loja = await aLojaDaGravacao(this.db, u, unidade, lojaId);
    const mime = mimeDoPapel(arquivo?.buffer);
    if (!arquivo?.buffer || !mime) recusar(FRASES_DA_LEITURA.tipo, 'ARQUIVO_INVALIDO');
    const r = await this.leitura.chamar(
      { tenantId: u.tenantId, unidadeId: loja.id },
      { bytes: arquivo!.buffer, mime: mime!, system: instrucoesDoCertificado(), pergunta: PERGUNTA_DO_CERTIFICADO, formato: FORMATO_DO_CERTIFICADO, maxTokens: MAX_TOKENS_DA_LEITURA, prazoMs: PRAZO_DA_LEITURA_MS },
      { conferirTeto: true },
    );
    return 'motivo' in r ? naoLeu(r.motivo) : lerOCertificado(r.texto, dataNoFusoDaLoja(agora, loja.fuso));
  }
}

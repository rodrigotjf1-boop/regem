import { BadRequestException, ConflictException } from '@nestjs/common';
import { ehServidorLocal } from './modo';

// A SEGURANÇA DOS ALIMENTOS (fases S3 a S5; mig 637) vista de fora do módulo dela, que só sobe na nuvem: a chave que liga a peça e a marca
// dos documentos que são dela. Quem roda também no servidor da loja usa estas, e nunca o módulo (ERR-321).

/** Nasce desligada: quem liga é a DMS, com `SEGURANCA_DOS_ALIMENTOS=1` no serviço da nuvem. No servidor da loja não existe. */
export function segurancaDosAlimentosDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.SEGURANCA_DOS_ALIMENTOS ?? '').trim().toLowerCase();
  return !ehServidorLocal() && (v === '1' || v === 'true' || v === 'sim');
}

/** O manual e os procedimentos assinados são documentos controlados com esta marca no conteúdo: `{ procedimento: 'higiene', texto: '…' }`. */
const temAMarca = (conteudo: unknown): boolean => !!conteudo && typeof conteudo === 'object' && (conteudo as { procedimento?: unknown }).procedimento !== undefined;

/**
 * O procedimento só muda na tela dele, com o PIN de aprovação: mudado em Documentos, o que a equipe lê deixaria de ser o que foi assinado.
 * Com a peça desligada na nuvem, ele volta a ser um documento como os outros: a chave não prende nada.
 */
export function exigirQueMudeAqui(conteudo: unknown): void {
  if (!temAMarca(conteudo) || (!ehServidorLocal() && !segurancaDosAlimentosDisponivel())) return;
  throw new ConflictException({
    message: `Este texto é um procedimento da cozinha. ${ehServidorLocal() ? 'Abra o Regem pela internet: quem' : 'Quem'} muda é Checklist & registros › Equipe e procedimentos, com o PIN de aprovação.`,
    code: 'E_UM_PROCEDIMENTO',
  });
}
/** A marca nasce só na assinatura: um documento feito à mão não vira procedimento. */
export function exigirSemAMarca(conteudo: unknown): void {
  if (temAMarca(conteudo)) throw new BadRequestException({ message: 'Um documento não vira procedimento da cozinha por aqui.', code: 'CONTEUDO_INVALIDO' });
}

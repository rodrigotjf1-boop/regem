import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { colaborador } from '../db/schema';

// A SENHA PROVISÓRIA (decisão do dono, 20/12/2026; mig 593): toda senha que OUTRA pessoa define (o cadastro, a edição, o
// "Acesso & senha") só serve para o primeiro acesso. Ao entrar com ela, a pessoa cria a sua na própria tela de entrada; até
// lá, nenhuma sessão é aberta e a senha não libera nada (cancelamento, devolução, instalação, autorização de aplicativo).
//
// Como se sabe que é provisória: `senha_provisoria_hash` guarda o MESMO resumo de `senha_hash`. Enquanto os dois são iguais,
// a senha é a provisória; qualquer troca de `senha_hash` — por este código ou por um servidor de loja de versão anterior, que
// não conhece a coluna — acaba com ela sozinha (V160: o que se sabe do valor se grava preso ao valor). Vazio: senha própria
// (as de antes da 593 também).
//
// A senha fácil (123456) só vale como provisória de quem é de execução e entra pelo servidor da loja. Gerente, supervisão e
// quem entra pela internet recebem um código gerado pelo Regem: com a senha que todo mundo sabe, um colega entrava antes e
// criava a senha no lugar da pessoa. A conferência é na hora de definir e, de novo, na hora de usar (a pessoa pode ter sido
// promovida ou liberada para a internet depois).

export const CODIGO_SENHA_PROVISORIA = 'SENHA_PROVISORIA';
export const CODIGO_SENHA_JA_CRIADA = 'SENHA_JA_CRIADA';

type Resumos = { senhaHash?: string | null; senhaProvisoriaHash?: string | null };

/** A senha gravada é a provisória? */
export function ehProvisoria(l: Resumos | null | undefined): boolean {
  return !!l?.senhaHash && l.senhaProvisoriaHash === l.senhaHash;
}

/** O mesmo, no banco — para as colunas públicas do colaborador (os resumos nunca saem). */
export const sqlTemSenha = sql<boolean>`(${colaborador.senhaHash} is not null)`;
export const sqlSenhaProvisoria = sql<boolean>`(${colaborador.senhaHash} is not null and ${colaborador.senhaProvisoriaHash} is not distinct from ${colaborador.senhaHash})`;

// As mais usadas que não são sequência nem repetição (essas a conta abaixo pega).
const MAIS_USADAS = new Set(['senha123', 'mudar123', 'trocar123', 'regem123', 'admin123', 'password', 'qwerty', 'qwerty123', 'abc123', 'brasil123']);

/** Fácil de adivinhar: sequência (123456, 654321), repetição (000000, 123123), as mais usadas ou o próprio usuário. */
export function senhaFacil(senha: string, usuario?: string | null): boolean {
  const s = String(senha ?? '').trim().toLowerCase();
  if (!s) return true;
  if (MAIS_USADAS.has(s)) return true;
  const u = String(usuario ?? '').trim().toLowerCase();
  if (u && (s === u || s === `${u}123`)) return true;
  // O mesmo pedaço repetido do começo ao fim: 000000, 121212, 123123.
  for (let n = 1; n <= s.length / 2; n++) if (s.length % n === 0 && s.slice(0, n).repeat(s.length / n) === s) return true;
  // Cada letra ou número é o seguinte (ou o anterior) do que veio antes: 123456, 987654, abcdef.
  for (const passo of [1, -1]) {
    let seguida = true;
    for (let i = 1; i < s.length && seguida; i++) seguida = s.charCodeAt(i) - s.charCodeAt(i - 1) === passo;
    if (seguida) return true;
  }
  return s === '1234567890';
}

/** A pessoa pode receber uma senha fácil como provisória? Só execução, e só quem entra pelo servidor da loja. */
export function aceitaSenhaFacil(alvo: { nivel: string; podeNuvem?: boolean | null }): boolean {
  return alvo.nivel === 'execucao' && !alvo.podeNuvem;
}

/** Recusa (400) a senha que outra pessoa quer definir para alguém. Antes de qualquer gravação (V86). */
export function conferirSenhaDefinida(senha: string, alvo: { nivel: string; podeNuvem?: boolean | null; usuario?: string | null }) {
  if (senha.length < 6) throw new BadRequestException('A senha deve ter ao menos 6 caracteres.');
  if (!aceitaSenhaFacil(alvo) && senhaFacil(senha, alvo.usuario)) {
    throw new BadRequestException(
      'Esta senha é fácil de adivinhar. Para gerente, supervisão e quem entra pela internet, gere um código em Pessoas › Gerenciamento de ponto › Acesso & senha.',
    );
  }
}

/** Recusa (400) a senha que a própria pessoa está criando. */
export function conferirSenhaPropria(nova: string, usuario?: string | null) {
  if (nova.length < 6) throw new BadRequestException('A nova senha deve ter ao menos 6 caracteres.');
  if (senhaFacil(nova, usuario)) {
    throw new BadRequestException('Esta senha é fácil de adivinhar. Escolha outra: nada de números em sequência, repetidos ou o seu usuário.');
  }
}

/** O código de uso único que o Regem gera: 8 números, fáceis de ditar. */
export function gerarCodigoDeAcesso(): string {
  for (;;) {
    const codigo = String(randomInt(0, 100_000_000)).padStart(8, '0');
    if (!senhaFacil(codigo)) return codigo;
  }
}

/** Quem entrou com a provisória sem mandar a nova. O texto serve também ao app e à tela antiga, que não sabem criar a senha. */
export function recusaDaProvisoria(): ForbiddenException {
  return new ForbiddenException({
    code: CODIGO_SENHA_PROVISORIA,
    message: 'A sua senha é provisória. Entre no Regem pelo navegador com ela e crie a sua senha.',
  });
}

/** A provisória digitada para LIBERAR algo (a senha do gestor, a instalação). */
export function recusaDaProvisoriaParaLiberar(): ForbiddenException {
  return new ForbiddenException({
    code: CODIGO_SENHA_PROVISORIA,
    message: 'Esta senha ainda é provisória e não libera nada. Quem é dono dela precisa entrar no Regem e criar a sua.',
  });
}

import { BadRequestException } from '@nestjs/common';
import { cpfValido } from '../../common/validadores-br';

// AS REGRAS DOS DADOS PESSOAIS DO COLABORADOR (mig 576): CPF, sexo e nascimento. Funções PURAS — o serviço
// (`dados-pessoais.service.ts`) confere o pedido por aqui ANTES de abrir a transação, e a auditoria diz o que mudou sem os
// valores. Ausente (`undefined`) MANTÉM o que está gravado; `null` APAGA (V16, V122); qualquer outro valor fora da regra é
// 400 com o motivo, nada gravado (V158).

export const SEXOS = ['M', 'F'] as const;
export type Sexo = (typeof SEXOS)[number];
/** O piso do nascimento (o da regra da tabela, mig 576). O teto é o dia de hoje, pelo `hojeISO()` de quem chama (V46). */
export const NASCIMENTO_MINIMO = '1900-01-01';
/** Os campos que o PUT aceita — e a tela manda (`components/cadastros/dados-pessoais.tsx`). */
export const CAMPOS_DOS_DADOS_PESSOAIS = ['cpf', 'sexo', 'dataNascimento'] as const;

/** O que o GET devolve (e o PUT, depois de gravar): o CPF só com os dígitos. */
export type DadosPessoais = {
  cpf: string | null;
  sexo: Sexo | null;
  dataNascimento: string | null;
  /** O sinal da escala (mig 577; CLT, art. 386): a folga num domingo pelo menos 1 vez a cada 2 semanas. */
  domingoQuinzenal: boolean;
};

/** O pedido do PUT já conferido: `undefined` = não mexe; `null` = apaga. */
export type MudancaDosDadosPessoais = {
  cpf?: string | null;
  sexo?: Sexo | null;
  dataNascimento?: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O id do caminho é um uuid (senão o banco devolveria 22P02; aqui vira "não encontrado", como o de outra empresa). */
export const ehIdDeColaborador = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

const recusa = (message: string, code: string) => new BadRequestException({ message, code });

/** O CPF do pedido: com ou sem pontuação → só os 11 dígitos. Todos iguais ou o dígito verificador errado = inválido. */
export function cpfDoPedido(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'string') throw recusa('O CPF vai como texto (com ou sem a pontuação), ou null para apagar.', 'CPF_INVALIDO');
  // Só os números e a pontuação do CPF (000.000.000-00); letra ou outro sinal não é CPF.
  if (/[^0-9.\-\s]/.test(v)) throw recusa('O CPF tem só números (a pontuação 000.000.000-00 é opcional).', 'CPF_INVALIDO');
  const d = v.replace(/\D/g, '');
  if (d.length !== 11) throw recusa(`O CPF tem 11 números; vieram ${d.length}.`, 'CPF_INVALIDO');
  if (/^(\d)\1{10}$/.test(d)) throw recusa('CPF inválido: 11 números iguais não formam um CPF.', 'CPF_INVALIDO');
  if (!cpfValido(d)) throw recusa('CPF inválido: o dígito verificador não confere. Confira os números.', 'CPF_INVALIDO');
  return d;
}

/** O sexo do pedido: 'M' | 'F' (o do S-2200 do eSocial) ou null (não informado). */
export function sexoDoPedido(v: unknown): Sexo | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (v === 'M' || v === 'F') return v;
  throw recusa('O sexo é "M", "F" ou null (não informado).', 'SEXO_INVALIDO');
}

/** AAAA-MM-DD de um dia que existe (o 30/02 não). */
function diaQueExiste(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}

/** O nascimento: um dia que existe, de 01/01/1900 até hoje (`hoje` = o `hojeISO()` do servidor, no fuso da operação). */
export function nascimentoDoPedido(v: unknown, hoje: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'string' || !diaQueExiste(v))
    throw recusa('A data de nascimento vai como AAAA-MM-DD, de um dia que existe.', 'NASCIMENTO_INVALIDO');
  if (v < NASCIMENTO_MINIMO) throw recusa('A data de nascimento vai de 01/01/1900 até hoje.', 'NASCIMENTO_INVALIDO');
  if (v > hoje) throw recusa('A data de nascimento não pode ser no futuro.', 'NASCIMENTO_INVALIDO');
  return v;
}

/**
 * O corpo do PUT, conferido inteiro ANTES de qualquer gravação: só os três campos (outro → 400 com o nome), cada um pela sua
 * regra. O pipe da rota já recusa o campo de fora; aqui é a mesma régua para quem chama o serviço direto.
 */
export function mudancaDoPedido(corpo: unknown, hoje: string): MudancaDosDadosPessoais {
  if (corpo == null) return {};
  if (typeof corpo !== 'object' || Array.isArray(corpo))
    throw recusa('O corpo tem de ser um objeto com cpf, sexo e dataNascimento.', 'DADOS_PESSOAIS_INVALIDOS');
  const c = corpo as Record<string, unknown>;
  const fora = Object.keys(c).filter((k) => c[k] !== undefined && !(CAMPOS_DOS_DADOS_PESSOAIS as readonly string[]).includes(k));
  if (fora.length)
    throw recusa(
      `Campo não aceito: ${fora.join(', ')}. Os dados pessoais aceitam só cpf, sexo e dataNascimento. Nada foi gravado.`,
      'DADOS_PESSOAIS_CAMPO_NAO_ACEITO',
    );
  return {
    cpf: cpfDoPedido(c.cpf),
    sexo: sexoDoPedido(c.sexo),
    dataNascimento: nascimentoDoPedido(c.dataNascimento, hoje),
  };
}

type Gravados = { cpf: string | null; sexo: string | null; dataNascimento: string | null };

/**
 * O que mudou, para a auditoria: "CPF informado", "sexo alterado", "nascimento apagado" — NUNCA os dígitos nem os valores
 * (nem o sinal do domingo, que diria o sexo). Vazio = nada mudou (o serviço não grava a trilha).
 */
export function oQueMudou(antes: Gravados, depois: Gravados): string[] {
  const um = (nome: string, a: unknown, b: unknown): string | null => {
    if ((a ?? null) === (b ?? null)) return null;
    if (a == null) return `${nome} informado`;
    if (b == null) return `${nome} apagado`;
    return `${nome} alterado`;
  };
  return [um('CPF', antes.cpf, depois.cpf), um('sexo', antes.sexo, depois.sexo), um('nascimento', antes.dataNascimento, depois.dataNascimento)].filter(
    (x): x is string => x !== null,
  );
}

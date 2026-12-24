// SENHA POR ORIGEM (mig 275) — balcão `B-12`, delivery `D-07`, totem `T-03` (série própria desde 24/12/2026).
//
// A senha era um contador só por loja. Com a internet da loja fora, os dois lados seguem
// atendendo (o PDV local no balcão, a nuvem no delivery) e cada um incrementa o seu até
// baterem no mesmo número — duas senhas 47 no mesmo dia. Cada origem passou a numerar a
// própria sequência, e o prefixo faz parte do que o cliente lê no cupom e no painel.

// Como a senha aparece em qualquer tela. Pedido anterior à mudança (sem origem gravada)
// continua só com o número, como sempre foi.
export function rotuloSenha(senha?: number | string | null, prefixo?: string | null): string {
  if (senha == null || senha === '') return '';
  const p = (prefixo ?? '').trim();
  return p ? `${p}-${senha}` : String(senha);
}

// O que o CAMPO da senha do KDS guarda (KDS-R2-01, auditoria do KDS, rodada 2): a série (B, D…) quando veio, o hífen
// opcional e até 6 dígitos. Antes o campo tirava tudo que não era número — digitar ou colar "D-17" virava "17" e o Enter
// avançava o B-17 do balcão. "d 17" → "D17"; "D-17" → "D-17"; "17" → "17"; letra depois do número não entra.
export function senhaDoCampo(texto: string): string {
  const t = String(texto ?? '').toUpperCase().replace(/\s/g, '');
  const m = /^([A-Z])?(-?)/.exec(t);
  const letra = m?.[1] ?? '';
  const resto = t.slice((m?.[0] ?? '').length).replace(/\D/g, '').slice(0, 6);
  return letra + (letra && m?.[2] ? '-' : '') + resto;
}

/** A senha digitada traz a série (B-17, D17)? Sem ela, a busca é só pelo número. */
export function temSerie(digitado: string): boolean {
  return /^[A-Z]/.test(String(digitado ?? '').trim().toUpperCase());
}

// Busca do KDS: o operador digita "12" (só o número) ou "d12"/"D-12" (com a origem).
// As duas formas encontram o pedido, e digitar a origem separa B-12 de D-12.
export function senhaCasa(digitado: string, senha?: number | string | null, prefixo?: string | null): boolean {
  if (senha == null || senha === '') return false;
  const alvo = String(senha);
  const p = (prefixo ?? '').trim().toUpperCase();
  const busca = digitado.trim().toUpperCase().replace(/\s|-/g, '');
  if (!busca) return false;
  if (busca === alvo) return true; // só o número: casa com qualquer origem
  return !!p && busca === `${p}${alvo}`;
}

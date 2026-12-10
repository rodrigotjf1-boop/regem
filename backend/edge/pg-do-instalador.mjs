// O POSTGRES QUE O INSTALADOR LEVA PARA A LOJA (10/12/2026).
//
// O .exe leva os executáveis da pasta bundle/pgsql (fora do git, baixada à mão da EnterpriseDB — COMPILAR-INSTALADOR.md)
// e os copia por cima dos da loja (o instalador para o RegemEdgePg antes da cópia). O .zip NÃO troca esses executáveis.
//
// Por que a LINHA é fixa: o banco da loja (pgdata) foi criado pela linha 17, a mesma da nuvem (Supabase). A versão MENOR
// nova da mesma linha é só trocar os executáveis; a versão PRINCIPAL nova (18, 19…) não abre o pgdata da 17 — pede
// pg_upgrade ou dump e restauração (postgresql.org/support/versioning). Com o pacote de outra principal, o instalador de
// hoje não conectaria ao banco da loja e cairia no "último recurso" do instalar-tudo.ps1: guarda o banco antigo ao lado e
// começa um vazio. Trocar de linha é um projeto à parte (com a cópia conferida e a volta), nunca uma troca de pacote.
//
// A MÍNIMA da linha: a versão menor mais nova quando a regra foi escrita (17.12, de 12/11/2026, com as correções de
// segurança da 17.11 e da 17.12 — entre elas a do pg_restore com arquivo corrompido, que a conferência do backup usa).
// O postgresql.org recomenda rodar sempre a menor mais nova da linha.

export const LINHA_DO_PG = 17;
export const MINIMA_DO_PG = [17, 12];

const COMO_BAIXAR =
  `baixe o "PostgreSQL Binaries" ${LINHA_DO_PG}.${MINIMA_DO_PG[1]} ou mais novo da linha ${LINHA_DO_PG} (Windows x86-64, .zip) ` +
  'da EnterpriseDB e extraia o pacote INTEIRO em backend/edge/bundle/pgsql (COMPILAR-INSTALADOR.md, passo 2)';

/** "postgres (PostgreSQL) 17.10" → [17, 10]; o que não tem a versão → null. */
export function versaoDoPg(texto) {
  const m = /\(PostgreSQL\)\s+(\d+)\.(\d+)/.exec(String(texto ?? ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/**
 * Confere o Postgres do pacote do instalador. Recebe a saída do "--version" de cada executável (null = não rodou) e se as
 * pastas lib e share existem. Devolve o que passou (`ok`) e o que reprova o pacote (`erros`).
 */
export function conferirPgDoInstalador({ postgres, pgDump, pgRestore, temLib, temShare }) {
  const ok = [];
  const erros = [];
  const v = versaoDoPg(postgres);
  if (!v) {
    erros.push(`não li a versão do postgres.exe do pacote — ${COMO_BAIXAR}.`);
  } else {
    const txt = v.join('.');
    if (v[0] !== LINHA_DO_PG) {
      erros.push(
        `postgres.exe do pacote = ${txt}, de outra versão principal: a loja e a nuvem rodam a ${LINHA_DO_PG}, o banco da loja ` +
          `não abre com outra principal e o instalador começaria um banco vazio (o antigo fica guardado ao lado) — ${COMO_BAIXAR}.`,
      );
    } else if (v[1] < MINIMA_DO_PG[1]) {
      erros.push(`postgres.exe do pacote = ${txt}, abaixo da ${MINIMA_DO_PG.join('.')} (sem as correções de segurança dela) — ${COMO_BAIXAR}.`);
    } else {
      ok.push(`postgres.exe do pacote = ${txt} (linha ${LINHA_DO_PG}, a da loja e da nuvem)`);
    }
    // O backup e a conferência dele (pg_dump, pg_restore) usam a ferramenta da MESMA versão do servidor (V69).
    for (const [nome, saida] of [['pg_dump', pgDump], ['pg_restore', pgRestore]]) {
      const w = versaoDoPg(saida);
      if (!w) erros.push(`não li a versão do ${nome}.exe do pacote — ${COMO_BAIXAR}.`);
      else if (w[0] !== v[0] || w[1] !== v[1]) erros.push(`${nome}.exe do pacote = ${w.join('.')}, diferente do postgres.exe (${txt}) — ${COMO_BAIXAR}.`);
      else ok.push(`${nome}.exe = ${txt}`);
    }
  }
  // Sem lib e share o serviço do banco não sobe (o PC do escritório da loja ficou assim em 15/10/2026, em laço).
  if (!temLib) erros.push(`backend/edge/bundle/pgsql/lib ausente — ${COMO_BAIXAR}.`);
  if (!temShare) erros.push(`backend/edge/bundle/pgsql/share ausente — ${COMO_BAIXAR}.`);
  return { ok, erros };
}

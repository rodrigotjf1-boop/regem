// O QUE SÓ OS ARQUIVOS DA FOLHA LEVAM DE CADA PESSOA: o CPF, a matrícula e, de quem entrou pela admissão do Regem, o salário combinado. É uma
// leitura à parte, só para gerar os arquivos: nada daqui entra nos fatos, que a tela do gerente também usa.
import { sql } from 'drizzle-orm';
import { linhas, listaPg, texto, type Executor, type Recorte } from './comum';

export type NoCadastro = {
  cpf: string | null;
  matricula: string | null;
  /** Em centavos. O do intermitente é por hora, de dia e de noite; o dos outros, por mês. */
  salarioDoMes: number | null;
  horaDeDia: number | null;
  horaDaNoite: number | null;
};

const centavos = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export async function lerCadastro(ex: Executor, r: Pick<Recorte, 'tenantId'>, ids: readonly string[]): Promise<Map<string, NoCadastro>> {
  if (!ids.length) return new Map();
  return new Map(linhas(await ex.execute(sql`
    select c.id::text as id, c.matricula, dp.cpf, a.salario_mes_centavos as mes, a.hora_dia_centavos as dia, a.hora_noite_centavos as noite
      from colaborador c
      left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
      left join admissao a on a.colaborador_id = c.id and a.tenant_id = c.tenant_id and a.situacao <> 'encerrada'
     where c.tenant_id = ${r.tenantId}::uuid and c.id = any(${listaPg([...new Set(ids)])}::uuid[])`)).map((l) => [
    String(l.id), { cpf: texto(l.cpf), matricula: texto(l.matricula), salarioDoMes: centavos(l.mes), horaDeDia: centavos(l.dia), horaDaNoite: centavos(l.noite) },
  ]));
}

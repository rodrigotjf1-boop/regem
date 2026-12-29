import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { exigirBooleano } from '../../common/exigir';
import { diasCivisDoPeriodo, periodoDaConsulta } from '../../common/periodo';
import { chaveDoNome, GRUPOS_SUGERIDOS, idDoTipoSugerido, textoDoTipo, TIPOS_ATIVOS_MAXIMO, TIPOS_SUGERIDOS } from '../../common/tipo-de-sangria';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerRetiradas, lerUmaRetirada, resumirRetiradas, type Retirada, type SomaDaRetirada } from './sangrias.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

const EH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIAS_MAXIMO = 366;

export interface TipoNaLista {
  id: string;
  nome: string;
  contaComoGasto: boolean;
  /** Vazio quando não é gasto. */
  grupo: string;
  pedeDescricao: boolean;
  ativo: boolean;
  versao: number;
  /** Quantas sangrias já feitas são deste tipo: o que muda nele vale para elas também (SG-7). */
  usos: number;
}

type CamposDoTipo = Pick<TipoNaLista, 'nome' | 'contaComoGasto' | 'grupo' | 'pedeDescricao' | 'ativo'>;

/** Só os campos que a tela manda: um nome errado seria ignorado calado, e a pessoa acharia que gravou. */
function soEstes(dto: any, campos: readonly string[]): Record<string, unknown> {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Nada para gravar.');
  const outro = Object.keys(dto).find((k) => !campos.includes(k));
  if (outro) throw new BadRequestException(`Campo desconhecido: ${outro}.`);
  return dto;
}

@Injectable()
export class SangriasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ── O que saiu do caixa ─────────────────────────────────────────────────────────────────────────────────────────────────

  async listar(tenantId: string, unidade: string | null, verValores: boolean, inicio?: unknown, fim?: unknown) {
    const p = periodoDaConsulta(inicio, fim);
    const ate = p.fim ?? hojeISO();
    const de = p.inicio ?? `${ate.slice(0, 8)}01`;
    if (de > ate) throw new BadRequestException('O início do período é depois do fim.');
    if (diasCivisDoPeriodo(de, ate) > DIAS_MAXIMO) throw new BadRequestException('Escolha um período de até um ano.');
    const linhas = await lerRetiradas(this.db as any, { tenantId, inicio: de, fim: ate, unidade });
    const r = resumirRetiradas(linhas, verValores);
    const soma = <T extends SomaDaRetirada>(s: T) => ({ ...s, centavos: verValores ? s.centavos : null });
    return {
      periodo: { inicio: de, fim: ate },
      verValores,
      gastos: soma(r.gastos),
      guardado: soma(r.guardado),
      semTipo: soma(r.semTipo),
      grupos: r.grupos.map((g) => ({ ...soma(g), tipos: g.tipos.map(soma) })),
      linhas: linhas.map((x) => this.semValor(x, verValores)),
    };
  }

  /**
   * Diz ou muda o tipo de uma sangria já feita (SG-6). O registro do caixa não muda: a escolha fica em `sangria_correcao` e vence. Só grava
   * sobre a versão que a tela mostrou; a outra tela que mudou no meio vence, e esta recebe 409 com a linha de agora (V141).
   */
  async dizerTipo(user: AuthUser, unidade: string | null, verValores: boolean, id: string, dto: any) {
    const { tipoId, versao } = soEstes(dto, ['tipoId', 'versao']);
    const antes = EH_UUID.test(String(id ?? '')) ? await lerUmaRetirada(this.db as any, user.tenantId, id, unidade) : null;
    if (!antes?.corrigivel) throw new NotFoundException('Sangria não encontrada.');
    if (!Number.isInteger(versao) || (versao as number) < 0) throw new BadRequestException('Atualize a página para ver como está esta sangria.');
    const tipo = (await this.lerTipos(user.tenantId)).find((t) => t.id === tipoId);
    if (!tipo) throw new BadRequestException('Escolha um tipo da lista.');
    if (!tipo.ativo && tipo.id !== antes.tipoId) throw new BadRequestException(`"${tipo.nome}" saiu da lista. Escolha outro.`);
    const quem = this.pessoa(user);
    const r: any = versao === 0
      ? await this.db.execute(sql`
          insert into sangria_correcao (id, tenant_id, tipo_sangria_id, por_id)
          values (${id}::uuid, ${user.tenantId}::uuid, ${tipo.id}::uuid, ${quem}::uuid)
          on conflict (id) do nothing returning versao`)
      : await this.db.execute(sql`
          update sangria_correcao set tipo_sangria_id = ${tipo.id}::uuid, por_id = ${quem}::uuid, versao = versao + 1
           where id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid and versao = ${versao} returning versao`);
    const agora = (await lerUmaRetirada(this.db as any, user.tenantId, id, unidade)) ?? antes;
    const linha = this.semValor(agora, verValores);
    if (!(r.rows ?? r).length)
      throw new ConflictException({ message: 'O tipo desta sangria mudou em outra tela. Veja como ela ficou.', code: 'SANGRIA_MUDOU', details: { linha } });
    await this.auditar(user, 'sangria_tipo', 'lancamento_caixa', id, { de: antes.tipo, para: agora.tipo, centavos: agora.centavos });
    return linha;
  }

  // ── A lista de tipos ────────────────────────────────────────────────────────────────────────────────────────────────────

  async tipos(tenantId: string) {
    const tipos = await this.lerTipos(tenantId);
    const grupos = new Map(GRUPOS_SUGERIDOS.map((g) => [chaveDoNome(g), g]));
    for (const t of tipos) if (t.grupo && !grupos.has(chaveDoNome(t.grupo))) grupos.set(chaveDoNome(t.grupo), t.grupo);
    return { tipos, grupos: [...grupos.values()], sugeridos: TIPOS_SUGERIDOS.length, maximo: TIPOS_ATIVOS_MAXIMO };
  }

  async criarTipo(user: AuthUser, dto: any) {
    const d = soEstes(dto, ['nome', 'contaComoGasto', 'grupo', 'pedeDescricao']);
    const contaComoGasto = exigirBooleano(d.contaComoGasto, 'contaComoGasto');
    const novo: CamposDoTipo = {
      nome: textoDoTipo(d.nome, 'nome'),
      contaComoGasto,
      grupo: contaComoGasto ? textoDoTipo(d.grupo, 'grupo') : '',
      pedeDescricao: exigirBooleano(d.pedeDescricao, 'pedeDescricao'),
      ativo: true,
    };
    const id = randomUUID();
    await this.naVez(user.tenantId, async (tx, lista) => {
      this.exigirLugar(lista, novo, null);
      await tx.execute(sql`
        insert into tipo_sangria (id, tenant_id, nome, conta_como_gasto, grupo, pede_descricao, ordem)
        values (${id}::uuid, ${user.tenantId}::uuid, ${novo.nome}, ${novo.contaComoGasto}, ${novo.grupo}, ${novo.pedeDescricao},
                (select coalesce(max(ordem), 0) + 1 from tipo_sangria where tenant_id = ${user.tenantId}::uuid))`);
    });
    await this.auditar(user, 'tipo_sangria_criado', 'tipo_sangria', id, novo);
    return this.tipos(user.tenantId);
  }

  /** Muda só o que veio. "Parar de usar" é `ativo: false`: sai do caixa e continua no histórico (SG-8). */
  async mudarTipo(user: AuthUser, id: string, dto: any) {
    const d = soEstes(dto, ['nome', 'contaComoGasto', 'grupo', 'pedeDescricao', 'ativo', 'versao']);
    if (!EH_UUID.test(String(id ?? ''))) throw new NotFoundException('Tipo não encontrado.');
    const [antes, depois] = await this.naVez(user.tenantId, async (tx, lista) => {
      const t = lista.find((x) => x.id === id);
      if (!t) throw new NotFoundException('Tipo não encontrado.');
      if (d.versao !== t.versao) throw new ConflictException({ message: `"${t.nome}" mudou em outra tela. Confira antes de salvar de novo.`, code: 'TIPO_DE_SANGRIA_MUDOU' });
      const contaComoGasto = d.contaComoGasto === undefined ? t.contaComoGasto : exigirBooleano(d.contaComoGasto, 'contaComoGasto');
      const novo: CamposDoTipo = {
        nome: d.nome === undefined ? t.nome : textoDoTipo(d.nome, 'nome'),
        contaComoGasto,
        grupo: contaComoGasto ? textoDoTipo(d.grupo ?? t.grupo, 'grupo') : '',
        pedeDescricao: d.pedeDescricao === undefined ? t.pedeDescricao : exigirBooleano(d.pedeDescricao, 'pedeDescricao'),
        ativo: d.ativo === undefined ? t.ativo : exigirBooleano(d.ativo, 'ativo'),
      };
      this.exigirLugar(lista, novo, t);
      await tx.execute(sql`
        update tipo_sangria set nome = ${novo.nome}, conta_como_gasto = ${novo.contaComoGasto}, grupo = ${novo.grupo},
               pede_descricao = ${novo.pedeDescricao}, ativo = ${novo.ativo}, versao = versao + 1
         where id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid`);
      return [t, novo] as const;
    });
    const mudou = (Object.keys(depois) as (keyof CamposDoTipo)[]).filter((k) => depois[k] !== antes[k]);
    if (mudou.length)
      await this.auditar(user, 'tipo_sangria_mudado', 'tipo_sangria', id, { nome: antes.nome, usos: antes.usos, mudou: Object.fromEntries(mudou.map((k) => [k, { de: antes[k], para: depois[k] }])) });
    return this.tipos(user.tenantId);
  }

  /** "Começar com os 9 sugeridos" (SG-2). O nome que já existe fica como está. */
  async comecarComOsSugeridos(user: AuthUser) {
    const criados = await this.naVez(user.tenantId, async (tx, lista) => {
      const jaTem = new Set(lista.map((t) => chaveDoNome(t.nome)));
      const novos = TIPOS_SUGERIDOS.map((t, i) => ({ ...t, ordem: i + 1 })).filter((t) => !jaTem.has(chaveDoNome(t.nome)));
      if (lista.filter((t) => t.ativo).length + novos.length > TIPOS_ATIVOS_MAXIMO)
        throw new BadRequestException(`O caixa mostra até ${TIPOS_ATIVOS_MAXIMO} tipos. Pare de usar algum antes.`);
      for (const t of novos)
        await tx.execute(sql`
          insert into tipo_sangria (id, tenant_id, nome, conta_como_gasto, grupo, pede_descricao, ordem)
          values (${idDoTipoSugerido(user.tenantId, t.nome)}::uuid, ${user.tenantId}::uuid, ${t.nome}, ${t.contaComoGasto}, ${t.grupo}, ${t.pedeDescricao}, ${t.ordem})
          on conflict (id) do nothing`);
      return novos.map((t) => t.nome);
    });
    if (criados.length) await this.auditar(user, 'tipos_sangria_sugeridos', 'tipo_sangria', null, { criados });
    return this.tipos(user.tenantId);
  }

  // ── Por dentro ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Quem mexe na lista passa um de cada vez na empresa, e lê a lista já com a vez: dois "Feira" ao mesmo tempo dão um só. */
  private naVez<R>(tenantId: string, faz: (tx: any, lista: TipoNaLista[]) => Promise<R>): Promise<R> {
    return this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from empresa where id = ${tenantId}::uuid for no key update`);
      return faz(tx, await this.lerTipos(tenantId, tx));
    });
  }

  private exigirLugar(lista: readonly TipoNaLista[], novo: CamposDoTipo, atual: TipoNaLista | null): void {
    const igual = lista.find((t) => t.id !== atual?.id && chaveDoNome(t.nome) === chaveDoNome(novo.nome));
    if (igual)
      throw new ConflictException({ message: igual.ativo ? `Já existe o tipo "${igual.nome}".` : `"${igual.nome}" já existe e está fora de uso. Volte a usar ele.`, code: 'TIPO_DE_SANGRIA_REPETIDO' });
    if (novo.ativo && !atual?.ativo && lista.filter((t) => t.ativo).length >= TIPOS_ATIVOS_MAXIMO)
      throw new BadRequestException(`O caixa mostra até ${TIPOS_ATIVOS_MAXIMO} tipos. Pare de usar algum antes.`);
  }

  private async lerTipos(tenantId: string, ex: any = this.db): Promise<TipoNaLista[]> {
    const r: any = await ex.execute(sql`
      select t.id::text as id, t.nome, t.conta_como_gasto, t.grupo, t.pede_descricao, t.ativo, t.versao, coalesce(u.n, 0) as usos
        from tipo_sangria t
        left join (select coalesce(sc.tipo_sangria_id, l.tipo_sangria_id) as tipo, count(*)::int as n
                     from lancamento_caixa l
                     left join sangria_correcao sc on sc.id = l.id and sc.tenant_id = l.tenant_id
                    where l.tenant_id = ${tenantId}::uuid and l.categoria = 'sangria' and l.estorno_de is null
                    group by 1) u on u.tipo = t.id
       where t.tenant_id = ${tenantId}::uuid
       order by t.ativo desc, t.ordem, t.nome, t.id`);
    return ((r.rows ?? r) as any[]).map((t) => ({
      id: t.id, nome: t.nome, contaComoGasto: t.conta_como_gasto, grupo: t.grupo, pedeDescricao: t.pede_descricao, ativo: t.ativo, versao: Number(t.versao), usos: Number(t.usos),
    }));
  }

  private semValor = (x: Retirada, verValores: boolean) => ({ ...x, centavos: verValores ? x.centavos : null });

  /** A sessão de suporte não é uma pessoa da empresa: fica sem o id, e a auditoria guarda quem foi. */
  private pessoa(user: AuthUser): string | null {
    return EH_UUID.test(String(user.colaboradorId ?? '')) ? user.colaboradorId : null;
  }

  private auditar(user: AuthUser, acao: string, entidadeTipo: string, entidadeId: string | null, detalhe: unknown) {
    return this.auditoria.registrar({ tenantId: user.tenantId, atorId: user.colaboradorId, atorPerfil: user.categoria, tipo: 'financeiro', acao, detalhe, entidadeTipo, entidadeId });
  }
}

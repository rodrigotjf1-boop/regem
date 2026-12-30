import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { emailParaEnvio, telefoneParaWhatsapp } from '../compras/pedido-texto';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { diaSeguroNosAjustes, type AvisoNosAjustes } from '../prazos-pessoas/avisos-dos-prazos';
import { O_PRAZO_NAO_SE_DESLIGA } from './aviso-do-acidente';
import { AjustesDto, ClinicaDto } from './dto/saude-trabalho.dto';
import type { AjustesDaSaude } from './regras-da-saude';
import { anotar, conflito, exigirDisponivel, exigirPresidente, linhas, naoAchei, naVezDaEmpresa, quemFaz, recusa, UUID, versaoDe, type Executor } from './saude-trabalho.comum';
import { lerAjustes } from './saude-trabalho.leitura';

// OS AJUSTES da saúde e segurança: um conjunto por empresa e, por loja, a clínica dos exames. Só do presidente. O que não se desliga (o
// exame que a norma pede antes, e nada além da data e do "pode trabalhar") não tem campo.

export interface Clinica {
  nome: string;
  /** Só os algarismos, com o 55. */
  telefone: string | null;
  email: string | null;
}
export interface ClinicaNaTela {
  loja: string;
  nomeDaLoja: string;
  /** Nula: ninguém disse qual é. */
  clinica: Clinica | null;
  versao: string;
}
export interface AjustesNaTela {
  versao: string;
  valores: AjustesDaSaude;
  clinicas: ClinicaNaTela[];
  /** O aviso do prazo de comunicar um acidente. Liga e desliga no Mister: aqui só se lê. */
  prazoDoAcidente: AvisoNosAjustes;
}

/** Sem escolha da empresa, ele nasce ligado. */
async function lerPrazoDoAcidente(ex: Executor, tenantId: string): Promise<AvisoNosAjustes> {
  const [regra] = linhas(await ex.execute(sql`select ligado from mister_aviso_regra where tenant_id = ${tenantId}::uuid and tipo = 'saude_acidente'`));
  return diaSeguroNosAjustes(regra?.ligado !== false, O_PRAZO_NAO_SE_DESLIGA);
}

/** Sempre na mesma ordem: a versão é a do que a tela mostrou. */
const versaoDosAjustes = (a: AjustesDaSaude): string =>
  versaoDe([
    a.lembrar, a.avisar, a.exames, a.maquinas, a.confirma, a.guardarAnos, a.maquinaSoTreinado, a.lembrarPausa, a.gerenteVeAcidentes, a.segurarPressa, a.canalDenuncia,
  ]);
const versaoDaClinica = (c: Clinica | null): string => versaoDe(c && [c.nome, c.telefone, c.email]);

/** A clínica de cada loja que está aberta, em ordem de nome da loja. `loja`: só dela. */
export async function lerClinicas(ex: Executor, tenantId: string, loja?: string): Promise<ClinicaNaTela[]> {
  return linhas(
    await ex.execute(sql`
      select u.id::text as loja, u.nome as nome_da_loja, c.nome, c.telefone, c.email
        from unidade u left join sst_clinica c on c.unidade_id = u.id and c.tenant_id = u.tenant_id
       where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null ${loja ? sql`and u.id = ${loja}::uuid` : sql``}
       order by u.nome, u.id`),
  ).map((l) => {
    const clinica: Clinica | null = l.nome ? { nome: l.nome, telefone: l.telefone ?? null, email: l.email ?? null } : null;
    return { loja: l.loja, nomeDaLoja: String(l.nome_da_loja ?? ''), clinica, versao: versaoDaClinica(clinica) };
  });
}

@Injectable()
export class SaudeTrabalhoAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(u: AuthUser): Promise<AjustesNaTela> {
    exigirDisponivel();
    exigirPresidente(u);
    const valores = await lerAjustes(this.db, u.tenantId);
    return { versao: versaoDosAjustes(valores), valores, clinicas: await lerClinicas(this.db, u.tenantId), prazoDoAcidente: await lerPrazoDoAcidente(this.db, u.tenantId) };
  }

  /** Só o que veio muda. Já está como a pessoa pediu: nada é gravado, e a rede que repete recebe a mesma resposta. */
  async salvar(u: AuthUser, corpo: unknown): Promise<{ feito: true; repetido: boolean; ajustes: AjustesNaTela }> {
    exigirDisponivel();
    exigirPresidente(u);
    const { versao, ...veio } = lerPelaPorta(AjustesDto, corpo);
    const pedidos = Object.entries(veio).filter(([, v]) => v !== undefined) as Array<[keyof AjustesDaSaude, string | number | boolean | null]>;
    if (!pedidos.length) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');
    const gravou = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const antes = await lerAjustes(tx, u.tenantId);
      const mudou = pedidos.filter(([k, v]) => antes[k] !== v);
      if (!mudou.length) return 'ja_estava' as const;
      if (versaoDosAjustes(antes) !== versao) return 'mudou' as const;
      const a = { ...antes, ...Object.fromEntries(mudou) } as AjustesDaSaude;
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into sst_ajuste (tenant_id, lembrar, avisar, exames, maquinas, confirma, guardar_anos, maquina_so_treinado, lembrar_pausa, gerente_ve_acidentes, segurar_pressa,
                                canal_denuncia, atualizado_por, atualizado_por_nome)
        values (${u.tenantId}::uuid, ${a.lembrar}, ${a.avisar}, ${a.exames}, ${a.maquinas}, ${a.confirma}, ${a.guardarAnos}::smallint, ${a.maquinaSoTreinado}, ${a.lembrarPausa},
                ${a.gerenteVeAcidentes}, ${a.segurarPressa}, ${a.canalDenuncia}, ${quem.id}::uuid, ${quem.nome})
        on conflict (tenant_id) do update
           set lembrar = excluded.lembrar, avisar = excluded.avisar, exames = excluded.exames, maquinas = excluded.maquinas, confirma = excluded.confirma,
               guardar_anos = excluded.guardar_anos, maquina_so_treinado = excluded.maquina_so_treinado, lembrar_pausa = excluded.lembrar_pausa,
               gerente_ve_acidentes = excluded.gerente_ve_acidentes, segurar_pressa = excluded.segurar_pressa, canal_denuncia = excluded.canal_denuncia, atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome,
               atualizado_em = clock_timestamp()`);
      await anotar(this.auditoria, tx, u, 'ajustes', { de: Object.fromEntries(mudou.map(([k]) => [k, antes[k]])), para: Object.fromEntries(mudou) });
      return 'gravou' as const;
    });
    const ajustes = await this.ler(u);
    if (gravou === 'mudou') throw conflito('Os ajustes mudaram depois que você abriu. Nada foi gravado: confira de novo.', 'AJUSTES_MUDARAM', { ajustes });
    return { feito: true, repetido: gravou === 'ja_estava', ajustes };
  }

  /** A clínica que faz os exames de uma loja. A mensagem vai pelo WhatsApp ou pelo e-mail que estiver aqui. */
  async salvarClinica(u: AuthUser, loja: string, corpo: unknown): Promise<{ feito: true; repetido: boolean; clinica: ClinicaNaTela }> {
    exigirDisponivel();
    exigirPresidente(u);
    const id = String(loja ?? '').toLowerCase();
    if (!UUID.test(id)) throw naoAcheiALoja();
    const dita = lerPelaPorta(ClinicaDto, corpo);
    const nova: Clinica = { nome: dita.nome, telefone: telefoneParaWhatsapp(dita.telefone), email: emailParaEnvio(dita.email) };
    if (dita.telefone !== null && !nova.telefone) throw recusa('Confira o WhatsApp da clínica: o número com o DDD.', 'TELEFONE_INVALIDO');
    if (dita.email !== null && !nova.email) throw recusa('Confira o e-mail da clínica.', 'EMAIL_INVALIDO');
    if (!nova.telefone && !nova.email) throw recusa('Diga o WhatsApp ou o e-mail da clínica: é por ele que a mensagem vai.', 'CONTATO_FALTA');

    const gravou = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const [antes] = await lerClinicas(tx, u.tenantId, id);
      if (!antes) throw naoAcheiALoja();
      if (antes.versao === versaoDaClinica(nova)) return 'ja_estava' as const;
      if (antes.versao !== dita.versao) return 'mudou' as const;
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into sst_clinica (unidade_id, tenant_id, nome, telefone, email, atualizado_por, atualizado_por_nome)
        values (${id}::uuid, ${u.tenantId}::uuid, ${nova.nome}, ${nova.telefone}, ${nova.email}, ${quem.id}::uuid, ${quem.nome})
        on conflict (unidade_id) do update
           set nome = excluded.nome, telefone = excluded.telefone, email = excluded.email, atualizado_por = excluded.atualizado_por,
               atualizado_por_nome = excluded.atualizado_por_nome, atualizado_em = clock_timestamp()`);
      await anotar(this.auditoria, tx, u, 'clinica', { loja: antes.nomeDaLoja, clinica: nova.nome, ...oQueMudou(antes.clinica, nova) }, { unidadeId: id });
      return 'gravou' as const;
    });
    const [clinica] = await lerClinicas(this.db, u.tenantId, id);
    if (gravou === 'mudou') throw conflito('A clínica desta loja mudou depois que você abriu. Nada foi gravado: confira de novo.', 'CLINICA_MUDOU', { clinica });
    return { feito: true, repetido: gravou === 'ja_estava', clinica };
  }
}

const naoAcheiALoja = () => naoAchei('Esta loja não está mais no cadastro.', 'LOJA_NAO_ENCONTRADA');

/**
 * Para a trilha: o nome que era e qual contato mudou ("mudou o WhatsApp"). É por ele que vão os nomes da equipe, e quem confere precisa ver
 * a troca. O número e o e-mail não são escritos lá.
 */
function oQueMudou(antes: Clinica | null, nova: Clinica): { era?: string; contato?: string } {
  const de = (o: 'telefone' | 'email', nome: string): string[] => {
    const era = antes?.[o] ?? null;
    return era === nova[o] ? [] : [`${era === null ? 'pôs' : nova[o] === null ? 'tirou' : 'mudou'} ${nome}`];
  };
  const contato = [...de('telefone', 'o WhatsApp'), ...de('email', 'o e-mail')].join(' e ');
  return { ...(antes && antes.nome !== nova.nome ? { era: antes.nome } : {}), ...(contato ? { contato } : {}) };
}

import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AreaQueAvisa, AvisoPeloMister, AvisosDaEmpresa } from '../../../common/pelo-mister';
import { sugestoesDeForaLigadas } from '../../../common/sugestoes-de-fora';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { listaPg, lojasDaEmpresa, semOsDados, type Loja } from '../../compras-prontas/compras-prontas.comum';
import { porEmpresaComLimite } from '../../integracoes/ifood/ifood.poller';
import { COM_ACESSO_VIVO, lerLinhas, type Linha } from './banco';
import { doTipo, TIPOS_DE_FORA } from './catalogo';
import { PRONTAS } from './conferir.service';
import { avisoDoGrupo, avisoDoNaoDeu, botoesDoGrupo, nomeDito, VER_NO_CATALOGO, type Dita, type Onde } from './falas';
import { horaDeDizer, jaSeCuida, jaSeSabe, oQueSeSabe, type OQueSeSabe } from './o-que-o-regem-sabe';

// O QUE AS SUGESTÕES DE FORA TÊM A AVISAR — só lê, e não conhece o Mister. Cada grupo que a conferência formou é um aviso.
//
//  • A leitura é de agora: nada fica guardado de uma volta para a outra. A que se resolveu, que alguém pediu, ou que o Regem passou a saber, sai daqui, e o
//    aviso fecha calado quando a última sai.
//  • Quem usa só a tela também recebe: o aviso aparece em Mister › Para você.

const EMPRESAS_JUNTAS = 3;
/** A recusa do iFood que chegou depois do toque: dita no mesmo dia. */
const HORAS_DA_RECUSA = 12;

@Injectable()
export class ForaParaAvisarService implements AreaQueAvisa {
  readonly semWhatsapp = true;
  private readonly log = new Logger('SugestoesDeFora');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async ler(empresas: readonly string[] | null, agora: Date): Promise<{ empresas: AvisosDaEmpresa[]; naoLidas: string[] } | null> {
    if (!sugestoesDeForaLigadas()) return null;
    const todas = await lerLinhas(
      this.db,
      sql`((${PRONTAS(agora)}) or (s.situacao = 'nao_deu' and s.motivo in ('ifood_recusou_depois', 'ifood_nao_respondeu') and s.fechada_em > ${agora.toISOString()}::timestamptz - make_interval(hours => ${HORAS_DA_RECUSA}::int)))
          ${empresas ? sql`and s.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``} and ${COM_ACESSO_VIVO}`,
    );
    const fora = { empresas: [] as AvisosDaEmpresa[], naoLidas: [] as string[] };
    const quais = [...new Set(todas.map((l) => l.tenantId))].sort();
    await porEmpresaComLimite(quais.map((tenantId) => ({ tenantId })), EMPRESAS_JUNTAS, async ({ tenantId }) => {
      try {
        fora.empresas.push({ tenantId, lidaEm: agora.getTime(), avisos: await this.daEmpresa(tenantId, todas.filter((l) => l.tenantId === tenantId), agora) });
      } catch (e) {
        this.log.warn(`avisos das sugestões: não li uma empresa nesta volta (${semOsDados(e)})`);
        fora.naoLidas.push(tenantId);
      }
    });
    return fora;
  }

  async reler(tenantId: string, agora: Date): Promise<AvisosDaEmpresa | null> {
    const r = await this.ler([tenantId], agora);
    return r?.naoLidas.length ? null : (r?.empresas[0] ?? { tenantId, lidaEm: agora.getTime(), avisos: [] });
  }

  private async daEmpresa(tenantId: string, ls: readonly Linha[], agora: Date): Promise<AvisoPeloMister[]> {
    const lojas = await lojasDaEmpresa(this.db, tenantId);
    const avisos: AvisoPeloMister[] = [];
    for (const lojaId of [...new Set(ls.map((l) => l.lojaId))]) {
      const loja = lojas.find((l) => l.id === lojaId) ?? null;
      const dela = ls.filter((l) => l.lojaId === lojaId);
      const sabe = await oQueSeSabe(this.db, tenantId, lojaId, dela, agora);
      avisos.push(...daLoja(loja, dela, sabe, agora));
    }
    return avisos;
  }
}

/** Os avisos de uma loja, do grupo mais antigo ao mais novo. */
function daLoja(loja: Loja | null, ls: readonly Linha[], sabe: OQueSeSabe, agora: Date): AvisoPeloMister[] {
  const o: Onde = { loja: loja && !loja.sozinha ? loja.nome : null, fuso: loja?.fuso ?? null, agora };
  const grupos = new Map<string, Linha[]>();
  const emOrdem = [...ls].sort((a, b) => (a.agrupadaEm ?? '').localeCompare(b.agrupadaEm ?? '') || TIPOS_DE_FORA.indexOf(a.tipo) - TIPOS_DE_FORA.indexOf(b.tipo));
  for (const l of emOrdem) {
    if (jaSeSabe(l, sabe) || jaSeCuida(l, sabe)) continue;
    const marco = `${l.grupo ?? l.id}${l.situacao === 'nao_deu' ? ':nao_deu' : ''}`;
    grupos.set(marco, [...(grupos.get(marco) ?? []), l]);
  }
  return [...grupos].map(([marco, dele]): AvisoPeloMister => {
    const [{ tipo, situacao }] = dele;
    const ds: Dita[] = dele.map((linha) => ({ linha, nome: nomeDito(linha, sabe.itens.get(String(linha.conteudo.produtoId ?? ''))?.nome) })).sort((a, b) => a.linha.abertaEm.localeCompare(b.linha.abertaEm) || (a.linha.id < b.linha.id ? -1 : 1));
    const naoDeu = situacao === 'nao_deu';
    // A hora é a da loja, e é conferida aqui: o horário comercial não serve para quem abre às 18h.
    return {
      tipo: doTipo(tipo).aviso, marco, lojaId: loja?.id ?? null, ...(naoDeu ? avisoDoNaoDeu(ds, o) : avisoDoGrupo(tipo, ds, o)), podeAbrir: naoDeu || horaDeDizer(tipo, sabe, loja?.fuso ?? null, agora), aQualquerHora: true,
      fuso: loja?.fuso ?? '', botoes: naoDeu ? [VER_NO_CATALOGO] : botoesDoGrupo(tipo, ds, o),
    };
  });
}

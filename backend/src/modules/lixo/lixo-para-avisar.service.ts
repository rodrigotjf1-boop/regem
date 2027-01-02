import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { LeiturasParaAvisar } from '../../common/leituras-para-avisar';
import type { AreaQueAvisa, AvisoPeloMister, AvisosDaEmpresa, BotaoDoAviso } from '../../common/pelo-mister';
import { quantoPrepararLigado } from '../../common/quanto-preparar';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { quanto } from '../compras-prontas/quanto-pedir.textos';
import { plural } from '../cozinha/cozinha-textos';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { nome, queCabem } from '../quanto-preparar/preparo-na-conversa';
import { hojeNaLoja, linhas, listaPg, semOsDados, type Loja } from '../quanto-preparar/preparo.comum';
import { lerAjusteDoLixo } from '../sobra-do-dia/lixo-ajuste';
import { jaPassaram } from '../sobra-do-dia/palpite-do-fim-do-dia';
import { SobraDoDiaService, type SobraDaLoja } from '../sobra-do-dia/sobra-do-dia.service';
import { prontoDaSobra, prontoDoLote, respostaDaConta, type Destino } from './lixo-ditado';
import { comoEstaOLote, palpiteDe } from './lixo-na-conversa';
import { LixoVencendoService, type LoteVencendo } from './lixo-vencendo.service';
import { ONDE_FICA_O_LIXO, ROTA_DA_SOBRA, ROTA_DAS_DOACOES, ROTA_DO_LIXO } from './lixo.nomes';

// O QUE O LIXO TEM A AVISAR — só lê, e não conhece o Mister: devolve os fatos e as frases, e quem escolhe a quem e manda é ele.
//
//  • `lixo_vence`: o lote que vence logo e deve sobrar, pelo ritmo da loja, com as três saídas. Uma vez por lote, e só quando se sabe quanto sobra.
//    Some quando a cozinha já foi avisada, quando ele acaba ou quando vence.
//  • `lixo_sobrou`: perto de fechar, o que a conta diz que sobrou. Uma vez por loja e dia, e só se ninguém respondeu na tela.
//  • Nenhum valor em reais, e nenhum nome de quem anotou.

const LOTES_POR_LOJA = 3;
/** Quanto a mensagem espera depois que a tela começa a perguntar: quem está na loja responde antes. */
const ESPERA_A_TELA_MIN = 60;
/** Antes disto nem se lê: a pergunta nunca abre antes das 14h. */
const SO_DEPOIS_DAS = '15:00';
/** O maior dos ajustes, e um dia a mais pelo relógio de cada loja. */
const DIAS_LIDOS = 4;

@Injectable()
export class LixoParaAvisarService implements AreaQueAvisa {
  private readonly log = new Logger('Lixo');
  private readonly leituras = new LeiturasParaAvisar<readonly Loja[]>(
    (t, lojas, agora) => this.daEmpresa(t, lojas, agora),
    (e) => this.log.warn(`avisos do lixo: não li uma empresa nesta volta (${semOsDados(e)})`),
  );

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vencendo: LixoVencendoService,
    private readonly sobra: SobraDoDiaService,
  ) {}

  async ler(empresas: readonly string[] | null, agora: Date): Promise<{ empresas: AvisosDaEmpresa[]; naoLidas: string[] } | null> {
    if (!quantoPrepararLigado()) return null;
    return this.leituras.ler(await this.lojas(empresas, agora), !empresas, agora);
  }

  async reler(tenantId: string, agora: Date): Promise<AvisosDaEmpresa | null> {
    return this.leituras.reler(tenantId, (await this.lojas([tenantId], agora)).get(tenantId) ?? [], agora);
  }

  private async daEmpresa(tenantId: string, lojas: readonly Loja[], agora: Date): Promise<AvisoPeloMister[]> {
    const { perguntar, diasAntes, doar } = await lerAjusteDoLixo(this.db, tenantId);
    const avisos: AvisoPeloMister[] = [];
    for (const loja of lojas) {
      const { lotes } = await this.vencendo.daLoja(tenantId, loja, diasAntes, agora);
      avisos.push(...lotes.filter((l) => l.sobra !== null && !l.primeiro).slice(0, LOTES_POR_LOJA).map((l) => doLoteQueVence(loja, l, doar)));
      const { hora } = hojeNaLoja(loja, agora);
      if (!perguntar || !jaPassaram(hora, SO_DEPOIS_DAS, 0)) continue;
      const s = await this.sobra.daLoja(tenantId, loja, agora);
      const pergunta = jaPassaram(hora, s.desde, ESPERA_A_TELA_MIN) ? oQueSobrou(loja, s) : null;
      if (pergunta) avisos.push(pergunta);
    }
    return avisos;
  }

  /** As lojas vivas com um lote que vence logo ou com alguma ordem que ficou pronta há pouco: as outras não têm o que avisar. */
  private async lojas(empresas: readonly string[] | null, agora: Date): Promise<Map<string, Loja[]>> {
    const { dia } = hojeNaLoja({ fuso: null }, agora);
    const daLoja = (coluna: ReturnType<typeof sql>) => sql`(${coluna} = u.id or ${coluna} is null)`;
    const lidas = linhas(
      await this.db.execute(sql`
        select u.tenant_id::text as "tenantId", u.id::text as id, u.nome, u.timezone as fuso, (select count(*) from unidade x where x.tenant_id = u.tenant_id and x.deleted_at is null) = 1 as sozinha
          from unidade u
          join empresa e on e.id = u.tenant_id and e.deleted_at is null
         where u.deleted_at is null ${empresas ? sql`and u.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
           and (exists (select 1 from lote l where l.tenant_id = u.tenant_id and ${daLoja(sql`l.unidade_id`)} and l.deleted_at is null and l.esgotado = false
                           and l.validade between ${somarDias(dia, -1)}::date and ${somarDias(dia, DIAS_LIDOS)}::date)
             or exists (select 1 from movimento_estoque m where m.tenant_id = u.tenant_id and ${daLoja(sql`m.unidade_id`)} and m.tipo = 'entrada' and m.ref_tipo = 'producao'
                           and m.data between ${somarDias(dia, -1)}::date and ${somarDias(dia, 1)}::date))
         order by u.tenant_id, u.nome, u.id`),
    );
    const porEmpresa = new Map<string, Loja[]>();
    for (const { tenantId, id, nome: n, fuso, sozinha } of lidas) porEmpresa.set(tenantId, [...(porEmpresa.get(tenantId) ?? []), { id, nome: String(n ?? ''), fuso: fuso ?? null, sozinha: !!sozinha }]);
    return porEmpresa;
  }
}

const naLoja = (loja: Loja): string => (loja.sozinha ? '' : ` na ${nome(loja.nome)}`);

// ─── O lote que vence ────────────────────────────────────────────────────────

const QUANDO = ['hoje', 'amanhã'];
function doLoteQueVence(loja: Loja, l: LoteVencendo, doar: boolean): AvisoPeloMister {
  const n = nome(l.nome);
  return {
    tipo: 'lixo_vence', marco: `vence:${l.id}`, lojaId: loja.id, titulo: `${n} vence ${QUANDO[l.faltam] ?? `em ${l.faltam} dias`}${naLoja(loja)}`,
    detalhe: [
      comoEstaOLote(l), 'No ritmo desta loja, não dá tempo de usar tudo.',
      `"Usar primeiro" manda o recado para a tela da cozinha${l.preparado ? ', e a lista do preparo para de pedir este item até o lote acabar' : ''}. ${doar ? 'O prato do dia e a doação' : 'O prato do dia'} se ${doar ? 'resolvem' : 'resolve'} na tela.`,
    ].join(' '),
    semResposta: 'nada muda, e o lote vence nessa data', prazo: l.validade, podeAbrir: true, aQualquerHora: false, fuso: loja.fuso ?? '',
    botoes: [
      { titulo: 'Usar primeiro', faz: { acao: 'lixo_primeiro', pronto: prontoDoLote(loja.id, l, l.preparado, loja.sozinha ? null : loja.nome) } },
      { titulo: 'Prato do dia', rota: ROTA_DO_LIXO, diz: `Está em ${ONDE_FICA_O_LIXO}, em O que vai para o lixo: abra o item e escolha "Prato do dia". Nada muda de preço sozinho.` },
      ...(doar ? [{ titulo: 'Doar', rota: ROTA_DAS_DOACOES, diz: `Está em ${ONDE_FICA_O_LIXO}, em Doações. Só para banco de alimentos ou entidade, e dentro da validade.` }] : []),
    ],
  };
}

// ─── O que sobrou ────────────────────────────────────────────────────────────

/** Nulo: já responderam, ou a conta não vê sobra nenhuma. */
function oQueSobrou(loja: Loja, s: SobraDaLoja): AvisoPeloMister | null {
  if (s.respondida) return null;
  const faltam = s.itens.filter((i) => !i.resposta);
  const sobrou = faltam.filter((i) => palpiteDe(i) > 0);
  if (!sobrou.length) return null;
  const outros = faltam.length > sobrou.length;
  const { cabem, fora } = queCabem(sobrou.map((i) => `${nome(i.nome)}: ${quanto(palpiteDe(i), i.unidade)}`));
  const um = sobrou.length === 1;
  const faz = (titulo: string, fim: Destino): BotaoDoAviso => ({ titulo, faz: { acao: 'lixo_sobra', pronto: prontoDaSobra(s, !loja.sozinha, sobrou.map((i) => respostaDaConta(i, fim)), outros, true) } });
  const naTela: BotaoDoAviso = { titulo: 'Ver item por item', rota: ROTA_DA_SOBRA, diz: `Está em ${ONDE_FICA_O_LIXO}, no alto da tela.` };
  return {
    tipo: 'lixo_sobrou', marco: `sobrou:${loja.id}:${s.dia}`, lojaId: loja.id, titulo: `O que sobrou hoje${naLoja(loja)}`,
    detalhe: [
      um ? `Pela conta, sobrou ${cabem[0]}. É isso mesmo?` : `Pela conta, sobrou:\n${cabem.map((l) => `• ${l}`).join('\n')}`, fora ? `E mais ${plural(fora, 'item', 'itens')}, na tela.` : '',
      outros && !fora ? 'Dos outros, pela conta, não sobrou nada.' : '', um ? 'Se a quantidade for outra, me diga quanto foi.' : 'Se foi diferente em algum, responda na tela ou me diga.',
    ].filter(Boolean).join('\n\n'),
    semResposta: 'nada é anotado, e o estoque continua como está', podeAbrir: true, aQualquerHora: true, fuso: loja.fuso ?? '',
    // O botão grava o que a mensagem mostrou, inteiro. A lista que não coube se responde pela tela.
    botoes: fora ? [naTela] : um ? [faz('Guardei com etiqueta', 'guardado'), faz('Foi para o lixo', 'lixo'), faz('Não sobrou', 'nada')] : [faz('Guardei tudo', 'guardado'), faz('Foi tudo para o lixo', 'lixo'), naTela],
  };
}
